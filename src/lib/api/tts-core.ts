import type { SupabaseClient } from "@supabase/supabase-js";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { createAdminClient } from "@/lib/supabase/admin";
import { reportError, toClientError } from "@/lib/report-error";
import { synthesizeSinhalaSpeech } from "@/lib/gemini-tts";
import { freeCharsUsed } from "@/lib/tts-usage";
import { DEFAULT_TTS_VOICE, TTS_MAX_CHARS, TTS_VOICES, isTtsVoice, ttsCharge } from "@/lib/text-to-speech";
import { isApiError, type ApiAuth, type ApiError } from "@/lib/api/keys";
import { getCredits } from "@/lib/api/transcribe-core";

// Generated audio lives in Workers KV and expires on its own, so the link is the only handle to it.
export const API_AUDIO_TTL_SECONDS = 86_400;

export type ApiSpeech = {
  audio_url: string;
  duration_seconds: number;
  characters: number;
  voice: string;
  credits_used: number;
  credits_remaining: number;
  expires_at: string;
};

export type AudioStore = {
  put(key: string, value: Uint8Array, opts: { expirationTtl: number }): Promise<void>;
  get(key: string, type: "arrayBuffer"): Promise<ArrayBuffer | null>;
};

export function audioStore(): AudioStore | null {
  try {
    return (getCloudflareContext().env as unknown as { API_AUDIO?: AudioStore }).API_AUDIO ?? null;
  } catch {
    return null;
  }
}

export const audioKey = (id: string) => `tts:${id}`;

type Deps = {
  db: SupabaseClient;
  synthesize: typeof synthesizeSinhalaSpeech;
  freeUsed: typeof freeCharsUsed;
  store: AudioStore | null;
};

const insufficient: ApiError = {
  status: 402,
  code: "insufficient_credits",
  message: "Not enough credits for this text. Buy more at https://helavoice.lk/pricing.",
};
const unavailable: ApiError = { status: 503, code: "service_unavailable", message: "Service temporarily unavailable. Please retry." };
const billingFailed: ApiError = { status: 500, code: "billing_failed", message: "Billing failed. Please retry." };

// Callers rate-limit (api:<keyId>) first. Same price as the website: the account's free characters, then
// credits per started block. Credits are held before Gemini runs and settled once the audio is stored.
export async function speakForApi(
  args: { auth: ApiAuth; text: string; voice?: string; origin: string },
  deps: Partial<Deps> = {}
): Promise<ApiSpeech | ApiError> {
  const db = deps.db ?? createAdminClient();
  const synthesize = deps.synthesize ?? synthesizeSinhalaSpeech;
  const freeUsed = deps.freeUsed ?? freeCharsUsed;
  const store = deps.store === undefined ? audioStore() : deps.store;
  const { auth } = args;

  const text = args.text.trim();
  if (!text) return { status: 400, code: "invalid_request", message: "text is empty." };
  if (text.length > TTS_MAX_CHARS) {
    return { status: 413, code: "text_too_long", message: `Text is too long (max ${TTS_MAX_CHARS} characters). Split it into shorter parts.` };
  }
  if (args.voice !== undefined && !isTtsVoice(args.voice)) {
    return { status: 400, code: "invalid_voice", message: `Unknown voice. Use one of: ${TTS_VOICES.join(", ")}.` };
  }
  const voice = args.voice ?? DEFAULT_TTS_VOICE;

  const apiKey = process.env.GOOGLE_CLOUD_API_KEY;
  if (!apiKey || !store) return { status: 500, code: "not_configured", message: "Text to speech is not configured." };

  const balance = await getCredits(auth.userId, db);
  if (isApiError(balance)) return balance;
  let used: number;
  try {
    used = await freeUsed(auth.userId);
  } catch (err) {
    reportError(err, { route: "api/tts-core", step: "free-chars", userId: auth.userId });
    return unavailable;
  }
  const charge = ttsCharge(text.length, used);
  if (balance < charge.credits) return insufficient;

  let holdId: string | null = null;
  if (charge.credits > 0) {
    const { data, error } = await db.rpc("api_hold_credits", { p_user_id: auth.userId, p_amount: charge.credits });
    if (error) {
      reportError(error, { route: "api/tts-core", step: "hold", userId: auth.userId });
      return billingFailed;
    }
    if (!data?.[0]?.success) return insufficient;
    holdId = data[0].hold_id;
  }
  const settle = (amount: number, description: string | null) =>
    db.rpc("api_settle_hold", { p_hold_id: holdId, p_charge: amount, p_description: description, p_type: "text_to_speech" });
  const release = async () => {
    if (!holdId) return;
    const { error } = await settle(0, null);
    if (error) reportError(error, { route: "api/tts-core", step: "release", userId: auth.userId, holdId });
  };

  let result;
  try {
    result = await synthesize({ apiKey, text, voice });
  } catch (err) {
    reportError(err, { route: "api/tts-core", userId: auth.userId, voice });
    await release();
    const { message, code, status } = toClientError(err, "Could not generate audio. Please try again.");
    return { status, code, message };
  }

  // Store before charging, so a paid result always has a working link.
  const id = crypto.randomUUID();
  try {
    await store.put(audioKey(id), result.wav, { expirationTtl: API_AUDIO_TTL_SECONDS });
  } catch (err) {
    reportError(err, { route: "api/tts-core", step: "store", userId: auth.userId });
    await release();
    return unavailable;
  }

  let creditsRemaining = balance;
  if (holdId) {
    // api_settle_hold is idempotent, so one retry recovers a response lost after the commit.
    const description = `API text to speech (${text.length} chars)`;
    let { data: settled, error } = await settle(charge.credits, description);
    if (error) ({ data: settled, error } = await settle(charge.credits, description));
    if (error || !settled?.[0]?.success) {
      if (error) reportError(error, { route: "api/tts-core", step: "settle", userId: auth.userId, holdId });
      await release();
      return error ? billingFailed : insufficient;
    }
    creditsRemaining = settled[0].credits_remaining;
  }

  // Usage log doubles as the free-allowance ledger (shared with the website). Must never fail the request.
  // shortcut: read-then-insert (same as the website), so parallel first calls can each use the free
  // allowance; bounded by the per-key rate limit. Reserve free chars in an RPC if abuse shows up.
  try {
    const { error } = await db.from("tts_generations").insert({
      user_id: auth.userId,
      chars: text.length,
      free_chars: charge.free,
      credits: charge.credits,
      audio_seconds: Math.round(result.seconds * 100) / 100,
      model: result.model,
      voice,
    });
    if (error) console.error("tts_generations insert failed:", error);
  } catch (err) {
    console.error("tts_generations insert failed:", err);
  }

  return {
    audio_url: `${args.origin}/api/v1/audio/${id}.wav`,
    duration_seconds: Math.round(result.seconds * 10) / 10,
    characters: text.length,
    voice,
    credits_used: charge.credits,
    credits_remaining: creditsRemaining,
    expires_at: new Date(Date.now() + API_AUDIO_TTL_SECONDS * 1000).toISOString(),
  };
}

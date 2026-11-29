import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { isTransientProviderError, reportError, toClientError } from "@/lib/report-error";
import { transcribeAudio, type TranscribeResult } from "@/lib/transcription-provider";
import { getTranscriptionConfig } from "@/lib/app-settings";
import { MAX_RETRIES } from "@/lib/constants";
import type { ApiAuth, ApiError } from "@/lib/api/keys";
import { toBase64, type AudioInput } from "@/lib/api/audio-input";
import { creditsForSeconds, estimateSeconds, secondsFromAudioTokens } from "@/lib/api/billing";

export type ApiTranscript = {
  id: string | null;
  text: string;
  duration_seconds: number;
  credits_used: number;
  credits_remaining: number;
};

type Deps = {
  db: SupabaseClient;
  transcribe: typeof transcribeAudio;
  getConfig: typeof getTranscriptionConfig;
};

const WHOLE_FILE_TIMEOUT_MS = 300_000;

const insufficient: ApiError = {
  status: 402,
  code: "insufficient_credits",
  message: "Not enough credits for this audio. Buy more at https://helavoice.lk/pricing.",
};

const unavailable: ApiError = { status: 503, code: "service_unavailable", message: "Service temporarily unavailable. Please retry." };

export async function getCredits(userId: string, db: SupabaseClient = createAdminClient()): Promise<number | ApiError> {
  const { data, error } = await db.from("profiles").select("credits").eq("id", userId).maybeSingle();
  if (error) {
    reportError(error, { route: "api/credits", userId });
    return unavailable;
  }
  return data?.credits ?? 0;
}

// Callers rate-limit (api:<keyId>) before reading the body. Transcribe → bill by measured duration → save. Shared by the REST and MCP endpoints.
export async function transcribeForApi(
  args: { auth: ApiAuth; audio: AudioInput; conversation?: boolean; timestamps?: boolean; client: "api" | "mcp" },
  deps: Partial<Deps> = {}
): Promise<ApiTranscript | ApiError> {
  const db = deps.db ?? createAdminClient();
  const transcribe = deps.transcribe ?? transcribeAudio;
  const getConfig = deps.getConfig ?? getTranscriptionConfig;
  const { auth, audio, client } = args;
  const conversation = args.conversation === true;
  const timestamps = args.timestamps === true;

  const apiKey = process.env.GOOGLE_CLOUD_API_KEY;
  if (!apiKey) {
    return { status: 500, code: "not_configured", message: "Transcription is not configured." };
  }

  const { data: profile, error: profileError } = await db
    .from("profiles")
    .select("credits, is_blocked")
    .eq("id", auth.userId)
    .maybeSingle();
  if (profileError) {
    reportError(profileError, { route: "api/transcribe-core", step: "profiles", userId: auth.userId });
    return unavailable;
  }
  if (profile?.is_blocked) {
    return { status: 403, code: "account_suspended", message: "This account is suspended." };
  }
  // Typical bitrate (not max) so a low-bitrate multi-hour file can't make us pay Gemini for audio the balance can't cover.
  const estimated = estimateSeconds(audio.bytes);
  const reserved = creditsForSeconds(estimated);
  if (!profile || profile.credits < reserved) return insufficient;

  // Hold the estimate before calling Gemini so parallel requests can't all pass a read-only balance
  // check. A hold the request never settles (disconnect, Worker limit) is released by pg_cron.
  const billingFailed: ApiError = { status: 500, code: "billing_failed", message: "Billing failed. Please retry." };
  const { data: holdData, error: holdError } = await db.rpc("api_hold_credits", { p_user_id: auth.userId, p_amount: reserved });
  if (holdError) {
    reportError(holdError, { route: "api/transcribe-core", step: "hold", userId: auth.userId });
    return billingFailed;
  }
  if (!holdData?.[0]?.success) return insufficient;
  const holdId: string = holdData[0].hold_id;
  const settle = (charge: number, description: string | null) =>
    db.rpc("api_settle_hold", { p_hold_id: holdId, p_charge: charge, p_description: description });
  const release = async () => {
    const { error } = await settle(0, null);
    if (error) reportError(error, { route: "api/transcribe-core", step: "release", userId: auth.userId, holdId });
  };

  const { model, thinkingLevel } = await getConfig();
  const audioBase64 = toBase64(audio.bytes);

  // Retry only transient provider failures; a timeout or 4xx would just repeat a paid whole-file call.
  let result: TranscribeResult | null = null;
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      result = await transcribe({
        apiKey,
        audioBase64,
        mimeType: audio.mimeType,
        conversation,
        timestamps,
        wholeFile: true,
        timeoutMs: WHOLE_FILE_TIMEOUT_MS,
        model,
        thinkingLevel,
      });
      lastError = null;
      break;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt >= MAX_RETRIES || !isTransientProviderError(lastError)) break;
      await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
    }
  }

  if (lastError || !result || !result.text) {
    reportError(lastError ?? new Error("empty transcript"), { route: "api/transcribe-core", userId: auth.userId, client });
    await release();
    const { message, code, status } = toClientError(lastError, "Transcription failed. Please try again.");
    return { status, code, message };
  }

  // Bill what Gemini actually heard; fall back to the estimate when it reports no audio tokens.
  const measured = secondsFromAudioTokens(result.usage?.audioTokens);
  const seconds = measured !== null && Number.isFinite(measured) ? measured : estimated;
  const durationSeconds = Math.round(seconds);
  const credits = creditsForSeconds(seconds);

  // Cost tracking must never fail the request.
  try {
    const { error } = await db.from("gemini_usage").insert({
      user_id: auth.userId,
      model: result.model,
      chunk_index: null,
      total_chunks: null,
      audio_seconds: durationSeconds,
      feature: "transcription",
      client,
      prompt_tokens: result.usage?.promptTokens ?? null,
      output_tokens: result.usage?.outputTokens ?? null,
      thoughts_tokens: result.usage?.thoughtsTokens ?? null,
      total_tokens: result.usage?.totalTokens ?? null,
    });
    if (error) console.error("gemini_usage insert failed:", error);
  } catch (err) {
    console.error("gemini_usage insert failed:", err);
  }

  // An account blocked mid-request gets nothing and keeps its credits.
  const { data: latest } = await db.from("profiles").select("is_blocked").eq("id", auth.userId).maybeSingle();
  if (latest?.is_blocked) {
    await release();
    return { status: 403, code: "account_suspended", message: "This account is suspended." };
  }

  // Settle the hold to the measured length: one net 'transcription' ledger row.
  // api_settle_hold is idempotent, so one retry recovers a response lost after the commit.
  const description = `API transcription: ${durationSeconds}s audio`;
  let { data: settled, error: settleError } = await settle(credits, description);
  if (settleError) ({ data: settled, error: settleError } = await settle(credits, description));
  if (settleError || !settled?.[0]?.success) {
    if (settleError) reportError(settleError, { route: "api/transcribe-core", step: "settle", userId: auth.userId, holdId });
    // Unpaid work is never returned: the measured length can exceed the hold plus the balance.
    await release();
    if (settleError) return billingFailed;
    if (settled?.[0]?.reason === "already_settled") {
      // The stale-hold sweeper released it: the request ran past 30 minutes.
      return { status: 504, code: "request_expired", message: "This request took too long and was cancelled. You were not charged; please retry." };
    }
    return insufficient;
  }
  const creditsRemaining: number = settled[0].credits_remaining;

  const { data: saved, error: saveError } = await db
    .from("transcriptions")
    .insert({
      user_id: auth.userId,
      transcription_text: result.text,
      audio_duration_seconds: durationSeconds,
      credits_used: credits,
      is_partial: false,
      has_timestamps: timestamps,
      is_conversation: conversation,
    })
    .select("id")
    .single();
  if (saveError || !saved) console.error("Failed to save API transcription:", saveError);

  return {
    id: saved?.id ?? null,
    text: result.text,
    duration_seconds: durationSeconds,
    credits_used: credits,
    credits_remaining: creditsRemaining,
  };
}

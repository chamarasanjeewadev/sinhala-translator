import { createClientFromRequest } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/admin";
import { privateJson } from "@/lib/api-response";
import { checkRateLimit } from "@/lib/rate-limit";
import { reportError, toClientError } from "@/lib/report-error";
import { wavSeconds } from "@/lib/gemini-tts";
import { createReplicatedVoice, deleteVoice, VoiceRejectedError } from "@/lib/gemini-voices";
import { canCreateCustomVoice, getCustomVoiceId } from "@/lib/custom-voice";
import {
  CUSTOM_VOICE_CONSENT_MAX_SECONDS,
  CUSTOM_VOICE_MAX_TOTAL,
  CUSTOM_VOICE_SOURCE_SECONDS,
  OWN_VOICE_PAUSED,
} from "@/lib/text-to-speech";

// "Your own voice": the browser sends two 24 kHz mono WAV clips (reference +
// spoken consent line). We hand them to Gemini voice replication, keep only the
// returned voice_… id, and never store the recordings.

const MAX_CLIP_BYTES = 4 * 1024 * 1024; // 30 s of 24 kHz/16-bit mono is ~1.4 MB

async function authedUser(request: Request) {
  const { supabase, bearerToken } = await createClientFromRequest(request);
  const {
    data: { user },
  } = await supabase.auth.getUser(bearerToken);
  return { supabase, user };
}

/** The clip as WAV bytes, or null when it is missing, oversized or not a PCM WAV. */
async function readWav(value: FormDataEntryValue | null): Promise<{ bytes: Uint8Array; seconds: number } | null> {
  if (!(value instanceof Blob) || value.size < 1000 || value.size > MAX_CLIP_BYTES) return null;
  const bytes = new Uint8Array(await value.arrayBuffer());
  const tag = (at: number) => new TextDecoder().decode(bytes.subarray(at, at + 4));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
  return { bytes, seconds: wavSeconds(bytes) };
}

export async function POST(request: Request) {
  const { user } = await authedUser(request);
  if (!user) return privateJson({ error: "Unauthorized", code: "UNAUTHORIZED" }, { status: 401 });

  if (!(await checkRateLimit(`tts-voice:${user.id}`, "TRANSLATE_RATE_LIMITER"))) {
    return privateJson({ error: "Too many requests. Please wait a minute and try again.", code: "RATE_LIMITED" }, { status: 429 });
  }
  const apiKey = process.env.GOOGLE_CLOUD_API_KEY;
  if (!apiKey) return privateJson({ error: "Speech service not configured" }, { status: 500 });

  const admin = createAdminClient();
  try {
    const { data: profile } = await admin.from("profiles").select("is_admin, is_blocked").eq("id", user.id).single();
    if (!profile || profile.is_blocked) return privateJson({ error: "Account suspended" }, { status: 403 });
    if (OWN_VOICE_PAUSED && !profile.is_admin) {
      return privateJson({ error: "Your own voice is paused for now.", code: "VOICE_PAUSED" }, { status: 503 });
    }
    if (!(await canCreateCustomVoice(user.id, !!profile.is_admin))) {
      return privateJson({ error: "Your own voice unlocks after your first credit purchase.", code: "VOICE_NOT_ALLOWED" }, { status: 403 });
    }

    // formData() buffers the whole body, so refuse oversized uploads before reading it.
    if (Number(request.headers.get("content-length") ?? 0) > 2 * MAX_CLIP_BYTES + 64 * 1024) {
      return privateJson({ error: "The recordings are too large.", code: "BAD_RECORDING" }, { status: 413 });
    }
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return privateJson({ error: "Invalid request body" }, { status: 400 });
    }
    const source = await readWav(form.get("source"));
    const consent = await readWav(form.get("consent"));
    // Small tolerance: the browser trims/pads a few ms when it resamples.
    if (
      !source || !consent ||
      source.seconds < CUSTOM_VOICE_SOURCE_SECONDS.min - 0.5 || source.seconds > CUSTOM_VOICE_SOURCE_SECONDS.max + 1 ||
      consent.seconds < 1 || consent.seconds > CUSTOM_VOICE_CONSENT_MAX_SECONDS + 1
    ) {
      return privateJson({ error: "The recordings are not valid. Please record them again.", code: "BAD_RECORDING" }, { status: 400 });
    }

    const previousId = await getCustomVoiceId(user.id);
    if (!previousId) {
      const { count, error } = await admin.from("tts_custom_voices").select("user_id", { count: "exact", head: true });
      if (error) throw error;
      if ((count ?? 0) >= CUSTOM_VOICE_MAX_TOTAL) {
        return privateJson({ error: "Own-voice slots are full right now. Please try again later.", code: "VOICE_CAPACITY" }, { status: 503 });
      }
    }

    let voiceId: string;
    try {
      voiceId = await createReplicatedVoice({
        apiKey,
        source: source.bytes,
        consent: consent.bytes,
        displayName: `hv-${user.id.slice(0, 8)}`,
      });
    } catch (err) {
      if (err instanceof VoiceRejectedError) {
        // Google's reason plus what the browser recorded, to tell a capture problem from Google's own check.
        console.error("[text-to-speech:voice] rejected:", err.message, JSON.stringify({ wavSeconds: [source.seconds, consent.seconds], client: String(form.get("meta") ?? "").slice(0, 500) }));
        return privateJson({ error: "We couldn't verify the recording. Please try again.", code: err.code }, { status: 422 });
      }
      throw err;
    }

    // Replace: only after the new voice exists, so a failed re-record keeps the old one.
    // Compare-and-swap on the id we read, so two parallel requests (or a parallel DELETE)
    // can't overwrite a row and strand a voice at Google that nothing references.
    const row = { voice_id: voiceId, created_at: new Date().toISOString() };
    const { data: saved, error: saveError } = previousId
      ? await admin.from("tts_custom_voices").update(row).eq("user_id", user.id).eq("voice_id", previousId).select("user_id")
      : await admin.from("tts_custom_voices").insert({ user_id: user.id, ...row }).select("user_id");
    const lostRace = !saveError ? !saved?.length : saveError.code === "23505";
    if (saveError || lostRace) {
      await deleteVoice(apiKey, voiceId).catch(() => {}); // don't strand a slot we can't reference
      if (lostRace) return privateJson({ error: "Your voice changed in another tab. Please try again.", code: "VOICE_CONFLICT" }, { status: 409 });
      throw saveError;
    }
    // shortcut: a failed delete here (and auth-user deletion) leaves the old voice at Google
    // until its 1-year expiry, uncounted by the cap; add a reconcile job if slots run low.
    if (previousId) await deleteVoice(apiKey, previousId).catch((err) => reportError(err, { route: "text-to-speech:voice:replace", userId: user.id }));
    return privateJson({ ok: true });
  } catch (err) {
    reportError(err, { route: "text-to-speech:voice", userId: user.id });
    const { message, code, status } = toClientError(err, "Could not create your voice. Please try again.");
    return privateJson({ error: message, code }, { status });
  }
}

export async function DELETE(request: Request) {
  const { user } = await authedUser(request);
  if (!user) return privateJson({ error: "Unauthorized", code: "UNAUTHORIZED" }, { status: 401 });
  const apiKey = process.env.GOOGLE_CLOUD_API_KEY;
  if (!apiKey) return privateJson({ error: "Speech service not configured" }, { status: 500 });

  try {
    const voiceId = await getCustomVoiceId(user.id);
    if (voiceId) {
      await deleteVoice(apiKey, voiceId); // throws on failure: keep the row so the user can retry
      // Match the id too: if a re-record swapped in a new voice meanwhile, keep that row.
      const { error } = await createAdminClient().from("tts_custom_voices").delete().eq("user_id", user.id).eq("voice_id", voiceId);
      if (error) throw error;
    }
    return privateJson({ ok: true });
  } catch (err) {
    reportError(err, { route: "text-to-speech:voice:delete", userId: user.id });
    const { message, code, status } = toClientError(err, "Could not delete your voice. Please try again.");
    return privateJson({ error: message, code }, { status });
  }
}

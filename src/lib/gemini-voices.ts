/**
 * Gemini "voice replication" over REST (Workers-safe, same GOOGLE_CLOUD_API_KEY
 * as the TTS call): turn a reference clip + a spoken consent clip into a stored
 * voice_… id that gemini-tts.ts can speak with. Stored voices live in Google's
 * project (max 200, expire after a year without use), so we keep only the id.
 */
const BASE = "https://generativelanguage.googleapis.com/v1beta";
export const VOICE_MODEL = "gemini-3.8-flash-tts"; // the model Google's replication docs create voices with

export type VoiceRejection = "VOICE_REJECTED_MINOR" | "VOICE_REJECTED_MISMATCH" | "VOICE_REJECTED";

/** Google could not verify the recordings (a minor's voice, different speakers, wrong consent line, synthetic audio…). */
export class VoiceRejectedError extends Error {
  readonly code: VoiceRejection;
  constructor(detail: string) {
    super(`Voice rejected: ${detail}`);
    this.code = /minor/i.test(detail) ? "VOICE_REJECTED_MINOR" : /mismatch/i.test(detail) ? "VOICE_REJECTED_MISMATCH" : "VOICE_REJECTED";
  }
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function call(apiKey: string, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${BASE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    signal: AbortSignal.timeout(90000),
  });
}

export async function createReplicatedVoice(opts: {
  apiKey: string;
  source: Uint8Array;
  consent: Uint8Array;
  displayName: string;
}): Promise<string> {
  const audio = (bytes: Uint8Array) => ({ mime_type: "audio/wav", data: toBase64(bytes) });
  const res = await call(opts.apiKey, "/voices", {
    method: "POST",
    body: JSON.stringify({
      store: true,
      voice: {
        type: "replicated",
        model: VOICE_MODEL,
        display_name: opts.displayName,
        replicated: { source_audio: audio(opts.source), consent_audio: audio(opts.consent) },
      },
    }),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 600);
    if (res.status === 400) throw new VoiceRejectedError(detail);
    throw new Error(`Gemini voice create error ${res.status}: ${detail}`);
  }
  const { id } = (await res.json()) as { id?: string };
  if (!id) throw new Error("Gemini voice create returned no id");
  return id;
}

/** Deleting a voice that is already gone counts as success. */
export async function deleteVoice(apiKey: string, id: string): Promise<void> {
  const res = await call(apiKey, `/voices/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Gemini voice delete error ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
}

/** False only on a definite 404; any other failure is treated as "still there". */
export async function voiceExists(apiKey: string, id: string): Promise<boolean> {
  try {
    return (await call(apiKey, `/voices/${encodeURIComponent(id)}`)).status !== 404;
  } catch {
    return true;
  }
}

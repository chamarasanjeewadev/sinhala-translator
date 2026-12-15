// Problems users hit (failed runs, credit dead ends, sign-in errors), stored in the
// problem_events table so we can see why first sessions fail. Shared by the browser
// (which events to forward) and the server (how to clean and file them).

/** Browser events that are also written to problem_events (via POST /api/events). */
export const PROBLEM_EVENTS = new Set([
  "transcription_failed",
  "subtitles_failed",
  "subtitles_duplicate_blocked",
  "subtitles_export_failed",
  "tts_failed",
  "scan_failed",
  "upload_rejected",
  "mic_error",
  "auth_failed",
  "credits_blocked",
  "tts_gate",
  "scan_gate",
  "translator_audio_gate",
  "checkout_cancelled",
  "qr_pay_open",
]);

/** One feature vocabulary for client event names, explicit `feature` params and server route names. */
export function featureOf(name: string): string {
  if (/^transcri|^api\/(credits|transcribe)/.test(name)) return "transcription";
  if (/^(api\/)?(tts|text-to-speech)|^api\/v1\/audio/.test(name)) return "tts";
  if (/^subtitle/.test(name)) return "subtitles";
  if (/^scan/.test(name)) return "scan";
  if (/translat/.test(name)) return "translate";
  if (/^qr_pay/.test(name)) return "qr_pay"; // same feature as the server's qr_claim_refused rows
  return name.split(/[_/:]/)[0] || "other";
}

const EMAIL = /[^\s@"'<>]+@[^\s@"'<>]+\.[a-z]{2,}/gi;

/** Keep at most 12 primitive params; strings cut to 200 chars with emails masked. */
export function cleanDetail(raw: unknown): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw).slice(0, 12)) {
    const k = key.slice(0, 40);
    if (typeof value === "string") out[k] = value.replace(EMAIL, "[email]").slice(0, 200);
    else if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) out[k] = value;
  }
  return out;
}

/** Message of any thrown value, for event detail. */
export function errorText(error: unknown): string {
  // JSON.parse errors quote a snippet of the input (model output, user text): keep the name only.
  if (error instanceof SyntaxError) return "SyntaxError: invalid JSON";
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  // Supabase errors can be plain { message, code } objects.
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return String(error ?? "");
}

import type { ApiError } from "@/lib/api/keys";

export const ALLOWED_MIME_TYPES = new Set([
  "audio/mp4",
  "audio/x-m4a",
  "audio/m4a",
  "audio/aac",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "audio/flac",
  "audio/webm",
]);

// 14 MB raw ≈ 18.7 MB base64, under Gemini's ~20 MB inline request cap (same as the mobile limit).
export const MAX_AUDIO_BYTES = 14 * 1024 * 1024;
const MAX_MB = MAX_AUDIO_BYTES / (1024 * 1024);

export type AudioInput = { bytes: Uint8Array; mimeType: string };

const EXTENSION_MIME: Record<string, string> = {
  ogg: "audio/ogg",
  opus: "audio/ogg",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  flac: "audio/flac",
  webm: "audio/webm",
  aac: "audio/aac",
};

const tooLarge: ApiError = { status: 413, code: "file_too_large", message: `Audio exceeds the ${MAX_MB} MB limit` };
const empty: ApiError = { status: 400, code: "empty_audio", message: "Audio file is empty" };

const GENERIC_MIME = new Set(["", "application/octet-stream", "binary/octet-stream"]);

/** Header MIME (params stripped, lowercased) if allowed; for generic/missing MIME only, the name/path extension's MIME; else null. */
function resolveMime(contentType: string, name: string): string | null {
  const mime = contentType.split(";")[0].trim().toLowerCase();
  if (ALLOWED_MIME_TYPES.has(mime)) return mime;
  if (!GENERIC_MIME.has(mime)) return null;
  const ext = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  return (ext && EXTENSION_MIME[ext]) || null;
}

function unsupported(): ApiError {
  return { status: 400, code: "unsupported_format", message: "Unsupported audio format" };
}

export async function readUpload(file: File): Promise<AudioInput | ApiError> {
  const mimeType = resolveMime(file.type, file.name);
  if (!mimeType) return unsupported();
  if (file.size > MAX_AUDIO_BYTES) return tooLarge;
  if (file.size === 0) return empty;
  return { bytes: new Uint8Array(await file.arrayBuffer()), mimeType };
}

export async function fetchAudioUrl(url: string, fetchImpl: typeof fetch = fetch): Promise<AudioInput | ApiError> {
  const parsed = URL.canParse(url) ? new URL(url) : null;
  if (parsed?.protocol !== "https:") {
    return { status: 400, code: "invalid_url", message: "audio_url must be an https URL" };
  }

  const failed = (detail: string): ApiError => ({ status: 400, code: "url_fetch_failed", message: `Could not fetch audio_url: ${detail}` });
  let res: Response;
  try {
    res = await fetchImpl(parsed.toString(), { redirect: "follow", signal: AbortSignal.timeout(30_000) });
  } catch (err) {
    return failed(err instanceof Error && err.name === "TimeoutError" ? "timed out" : "network error");
  }
  if (!res.ok) {
    await res.body?.cancel();
    return failed(`HTTP ${res.status}`);
  }

  // Final URL after redirects (empty for synthetic Responses).
  const finalUrl = res.url ? new URL(res.url) : parsed;
  if (finalUrl.protocol !== "https:") {
    await res.body?.cancel();
    return { status: 400, code: "invalid_url", message: "audio_url redirected to a non-https URL" };
  }

  const mimeType = resolveMime(res.headers.get("content-type") ?? "", finalUrl.pathname);
  if (!mimeType) {
    await res.body?.cancel();
    return unsupported();
  }
  if (Number(res.headers.get("content-length")) > MAX_AUDIO_BYTES) {
    await res.body?.cancel();
    return tooLarge;
  }
  if (!res.body) return empty;

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_AUDIO_BYTES) {
        await reader.cancel();
        return tooLarge;
      }
      chunks.push(value);
    }
  } catch (err) {
    await reader.cancel().catch(() => {});
    return failed(err instanceof Error && err.name === "TimeoutError" ? "timed out" : "read error");
  }
  if (total === 0) return empty;

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.length;
  }
  return { bytes, mimeType };
}

export function toBase64(bytes: Uint8Array): string {
  // Chunked so String.fromCharCode's argument list stays under the call-stack limit.
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

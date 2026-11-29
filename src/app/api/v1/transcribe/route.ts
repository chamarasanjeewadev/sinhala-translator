import { privateJson } from "@/lib/api-response";
import { apiError, authenticateApiKey, isApiError, type ApiError } from "@/lib/api/keys";
import { fetchAudioUrl, MAX_AUDIO_BYTES, readUpload, type AudioInput } from "@/lib/api/audio-input";
import { transcribeForApi } from "@/lib/api/transcribe-core";
import { checkRateLimit } from "@/lib/rate-limit";

// Allowance for multipart boundaries and form fields on top of the audio itself.
const MULTIPART_OVERHEAD = 1024 * 1024;

const invalid = (message: string): ApiError => ({ status: 400, code: "invalid_request", message });

async function readCapped(body: ReadableStream<Uint8Array>, cap: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > cap) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

export async function POST(request: Request) {
  const auth = await authenticateApiKey(request);
  if (isApiError(auth)) return apiError(auth);

  // Before reading the body or fetching audio_url.
  if (!(await checkRateLimit(`api:${auth.keyId}`))) {
    return apiError({ status: 429, code: "rate_limited", message: "Too many requests. Please slow down and try again." });
  }

  // Reject oversized bodies before buffering them.
  const limit = MAX_AUDIO_BYTES + MULTIPART_OVERHEAD;
  const tooLarge: ApiError = { status: 413, code: "file_too_large", message: `Audio exceeds the ${MAX_AUDIO_BYTES / (1024 * 1024)} MB limit` };
  if (Number(request.headers.get("content-length")) > limit) return apiError(tooLarge);
  if (request.headers.get("content-length") === null && request.body) {
    // Chunked / HTTP/2 streamed body: read it with a byte cap, then parse the buffered copy.
    const capped = await readCapped(request.body, limit);
    if (!capped) return apiError(tooLarge);
    // Drop the streaming framing headers: the rebuilt body has a fixed length.
    const headers = new Headers(request.headers);
    headers.delete("transfer-encoding");
    headers.delete("content-length");
    request = new Request(request.url, { method: "POST", headers, body: capped });
  }

  let audio: AudioInput | ApiError;
  let conversation = false;
  let timestamps = false;

  if ((request.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data")) {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return apiError(invalid("Malformed multipart body."));
    }
    const file = form.get("file");
    if (!(file instanceof File)) return apiError(invalid("Send the audio as a 'file' form field, or JSON with 'audio_url'."));
    conversation = form.get("conversation") === "true";
    timestamps = form.get("timestamps") === "true";
    audio = await readUpload(file);
  } else {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError(invalid("Body must be JSON or multipart/form-data."));
    }
    const { audio_url, conversation: c, timestamps: t } = (body ?? {}) as Record<string, unknown>;
    if (typeof audio_url !== "string" || !audio_url) {
      return apiError(invalid("Send the audio as a 'file' form field, or JSON with 'audio_url'."));
    }
    conversation = c === true;
    timestamps = t === true;
    audio = await fetchAudioUrl(audio_url);
  }
  if (isApiError(audio)) return apiError(audio);

  const result = await transcribeForApi({ auth, audio, conversation, timestamps, client: "api" });
  return isApiError(result) ? apiError(result) : privateJson(result);
}

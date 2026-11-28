// generateContent usageMetadata reports 25 audio tokens/sec (1500 for 60 s); 32/s is countTokens only.
export const AUDIO_TOKENS_PER_SECOND = 25;

// bytes/sec: [max bitrate (lower-bound seconds), typical bitrate (fallback billing)]
const BYTE_RATES: Record<string, [number, number]> = {
  "audio/ogg": [8000, 2000],
  "audio/webm": [8000, 2000],
  "audio/mp3": [32000, 8000],
  "audio/mpeg": [32000, 8000],
  "audio/mp4": [32000, 8000],
  "audio/m4a": [32000, 8000],
  "audio/x-m4a": [32000, 8000],
  "audio/aac": [32000, 8000],
  "audio/wav": [64000, 32000],
  "audio/x-wav": [64000, 32000],
  "audio/flac": [96000, 32000],
};
const UNKNOWN_RATE: [number, number] = [64000, 8000];

function rates(mimeType: string): [number, number] {
  return BYTE_RATES[mimeType.split(";")[0].trim().toLowerCase()] ?? UNKNOWN_RATE;
}

export function secondsFromAudioTokens(tokens: number | undefined | null): number | null {
  return tokens ? tokens / AUDIO_TOKENS_PER_SECOND : null;
}

export function minSecondsFromBytes(bytes: number, mimeType: string): number {
  return bytes / rates(mimeType)[0];
}

export function typicalSecondsFromBytes(bytes: number, mimeType: string): number {
  return bytes / rates(mimeType)[1];
}

export function creditsForSeconds(seconds: number): number {
  return Math.max(1, Math.ceil(seconds / 60));
}

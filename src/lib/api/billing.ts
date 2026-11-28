// generateContent usageMetadata reports 25 audio tokens/sec (1500 for 60 s); 32/s is countTokens only.
export const AUDIO_TOKENS_PER_SECOND = 25;

// Typical bytes/sec per MIME: pre-flight balance check and fallback billing.
const BYTE_RATES: Record<string, number> = {
  "audio/ogg": 2000,
  "audio/webm": 2000,
  "audio/mp3": 8000,
  "audio/mpeg": 8000,
  "audio/mp4": 8000,
  "audio/m4a": 8000,
  "audio/x-m4a": 8000,
  "audio/aac": 8000,
  "audio/wav": 32000,
  "audio/x-wav": 32000,
  "audio/flac": 32000,
};
const UNKNOWN_RATE = 8000;

export function secondsFromAudioTokens(tokens: number | undefined | null): number | null {
  return tokens ? tokens / AUDIO_TOKENS_PER_SECOND : null;
}

export function typicalSecondsFromBytes(bytes: number, mimeType: string): number {
  return bytes / (BYTE_RATES[mimeType.split(";")[0].trim().toLowerCase()] ?? UNKNOWN_RATE);
}

export function creditsForSeconds(seconds: number): number {
  return Math.max(1, Math.ceil(seconds / 60));
}

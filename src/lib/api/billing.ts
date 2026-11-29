// generateContent usageMetadata reports 25 audio tokens/sec (1500 for 60 s); 32/s is countTokens only.
export const AUDIO_TOKENS_PER_SECOND = 25;

// Typical bytes/sec per container: pre-flight hold and fallback billing.
const OPUS_RATE = 2000; // ogg / webm voice notes, and the floor for anything we can't identify
const COMPRESSED_RATE = 8000; // mp3, aac, mp4/m4a
const PCM_RATE = 32000; // flac

export function secondsFromAudioTokens(tokens: number | undefined | null): number | null {
  return tokens ? tokens / AUDIO_TOKENS_PER_SECOND : null;
}

export function creditsForSeconds(seconds: number): number {
  return Math.max(1, Math.ceil(seconds / 60));
}

const ascii = (bytes: Uint8Array, at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));

/**
 * Seconds for the pre-call hold and fallback billing, from the file's own bytes (magic numbers),
 * never the caller's MIME label: a label can claim a high-bitrate format to shrink the hold.
 * A WAV uses sample rate x channels x bit depth (what a decoder plays, so what Gemini measures),
 * never the header's forgeable byteRate. Anything unrecognised gets the lowest rate.
 */
export function estimateSeconds(bytes: Uint8Array): number {
  const n = bytes.length;
  if (n >= 44 && ascii(bytes, 0) === "RIFF" && ascii(bytes, 8) === "WAVE") {
    // shortcut: assumes "fmt " is the first chunk (standard layout); others get the opus floor.
    if (ascii(bytes, 12) === "fmt ") {
      const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const channels = v.getUint16(22, true);
      const sampleRate = v.getUint32(24, true);
      const bits = v.getUint16(34, true);
      const plausible =
        channels >= 1 && channels <= 2 && sampleRate >= 8000 && sampleRate <= 96000 && [8, 16, 24, 32].includes(bits);
      if (plausible) return n / ((sampleRate * channels * bits) / 8);
    }
    return n / OPUS_RATE;
  }
  if (n >= 4 && ascii(bytes, 0) === "fLaC") return n / PCM_RATE;
  const mpegSync = n >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0; // mp3 frame or AAC ADTS
  if ((n >= 3 && ascii(bytes, 0).startsWith("ID3")) || mpegSync || (n >= 8 && ascii(bytes, 4) === "ftyp")) {
    return n / COMPRESSED_RATE;
  }
  return n / OPUS_RATE; // OggS, WebM/EBML, or unknown
}

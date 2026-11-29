import { describe, expect, it } from "vitest";
import {
  creditsForSeconds,
  estimateSeconds,
  secondsFromAudioTokens,
} from "@/lib/api/billing";

describe("api billing", () => {
  it("converts audio tokens to seconds", () => {
    expect(secondsFromAudioTokens(2500)).toBe(100);
    expect(secondsFromAudioTokens(1500)).toBe(60);
    expect(secondsFromAudioTokens(undefined)).toBeNull();
    expect(secondsFromAudioTokens(null)).toBeNull();
    expect(secondsFromAudioTokens(0)).toBeNull();
  });

  it("charges at least 1 credit, ceiling per minute", () => {
    expect(creditsForSeconds(0)).toBe(1);
    expect(creditsForSeconds(60)).toBe(1);
    expect(creditsForSeconds(61)).toBe(2);
  });

  it("estimates from the file's magic bytes, not the MIME label", () => {
    const withMagic = (magic: number[] | string, size: number, at = 0) => {
      const b = new Uint8Array(size);
      b.set(typeof magic === "string" ? [...magic].map((c) => c.charCodeAt(0)) : magic, at);
      return b;
    };
    expect(estimateSeconds(withMagic("OggS", 200_000))).toBe(100);
    expect(estimateSeconds(withMagic([0x1a, 0x45, 0xdf, 0xa3], 200_000))).toBe(100);
    expect(estimateSeconds(withMagic("ID3", 80_000))).toBe(10);
    expect(estimateSeconds(withMagic([0xff, 0xfb], 80_000))).toBe(10);
    expect(estimateSeconds(withMagic("ftyp", 80_000, 4))).toBe(10);
    expect(estimateSeconds(withMagic("fLaC", 320_000))).toBe(10);
    // Unrecognised bytes (e.g. Opus mislabelled audio/flac) get the lowest rate, so the biggest hold.
    expect(estimateSeconds(new Uint8Array(14 * 1024 * 1024))).toBeCloseTo(7340, 0);
  });

  it("estimates a WAV from its format fields, ignoring a forged byteRate", () => {
    // 44.1 kHz 16-bit stereo = 176400 B/s; 1,764,000 bytes = 10 s (typical-rate guess would say 55 s).
    const wav = (sampleRate: number, channels: number, bits: number, byteRate: number) => {
      const b = new Uint8Array(1_764_000);
      const v = new DataView(b.buffer);
      b.set([..."RIFF"].map((c) => c.charCodeAt(0)), 0);
      b.set([..."WAVEfmt "].map((c) => c.charCodeAt(0)), 8);
      v.setUint16(22, channels, true);
      v.setUint32(24, sampleRate, true);
      v.setUint32(28, byteRate, true);
      v.setUint16(34, bits, true);
      return b;
    };
    expect(estimateSeconds(wav(44_100, 2, 16, 176_400))).toBe(10);
    // Forged byteRate is ignored: 16 kHz mono 16-bit is 55.125 s whatever byteRate says.
    expect(estimateSeconds(wav(16_000, 1, 16, 1_000_000))).toBeCloseTo(55.125);
    // Implausible format fields: lowest rate (2000 B/s).
    expect(estimateSeconds(wav(1_000_000, 8, 16, 1))).toBe(882);
  });
});

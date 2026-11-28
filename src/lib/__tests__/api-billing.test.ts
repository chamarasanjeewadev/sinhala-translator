import { describe, expect, it } from "vitest";
import {
  creditsForSeconds,
  minSecondsFromBytes,
  secondsFromAudioTokens,
  typicalSecondsFromBytes,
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

  it("estimates seconds from bytes by MIME", () => {
    expect(minSecondsFromBytes(800_000, "audio/ogg")).toBe(100);
    expect(typicalSecondsFromBytes(200_000, "audio/ogg")).toBe(100);
    expect(minSecondsFromBytes(800_000, "audio/ogg; codecs=opus")).toBe(100);
    expect(typicalSecondsFromBytes(200_000, "Audio/OGG; codecs=opus")).toBe(100);
    expect(minSecondsFromBytes(640_000, "application/x-unknown")).toBe(10);
    expect(typicalSecondsFromBytes(80_000, "application/x-unknown")).toBe(10);
  });
});

import { describe, it, expect } from "vitest";
import { hasSavedSubtitles, subtitleChunkCredits } from "../subtitle-billing";

describe("subtitleChunkCredits", () => {
  it("charges 2 credits per started minute", () => {
    expect(subtitleChunkCredits(11)).toBe(2);
    expect(subtitleChunkCredits(60)).toBe(2);
    expect(subtitleChunkCredits(61)).toBe(4);
    expect(subtitleChunkCredits(120)).toBe(4);
  });

  it("bills an over-long chunk as a full 120 s chunk, like the server", () => {
    // 2026-12-05: a 120.0007 s chunk was recorded as 6 credits while the server charged 4.
    expect(subtitleChunkCredits(120.0007)).toBe(4);
  });

  it("bills a missing or invalid duration as a full chunk", () => {
    expect(subtitleChunkCredits(undefined)).toBe(4);
    expect(subtitleChunkCredits(0)).toBe(4);
    expect(subtitleChunkCredits(-5)).toBe(4);
    expect(subtitleChunkCredits(Number.NaN)).toBe(4);
    expect(subtitleChunkCredits("60")).toBe(4);
  });
});

describe("hasSavedSubtitles", () => {
  const seg = { id: "a", start: 0, end: 1, text: "x" };

  it("is false for a fresh project", () => {
    expect(hasSavedSubtitles({ segments: [], credits_used: 0 })).toBe(false);
  });

  it("is true when segments were saved", () => {
    expect(hasSavedSubtitles({ segments: [seg], credits_used: 0 })).toBe(true);
  });

  it("is true when credits were spent even if every segment was deleted", () => {
    expect(hasSavedSubtitles({ segments: [], credits_used: 6 })).toBe(true);
  });

  it("treats null segments from the DB as empty", () => {
    expect(
      hasSavedSubtitles({ segments: null as unknown as [], credits_used: 0 })
    ).toBe(false);
  });
});

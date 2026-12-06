import { describe, it, expect } from "vitest";
import { hasSavedSubtitles, subtitleChunkCredits, subtitleRun } from "../subtitle-billing";

describe("subtitleRun", () => {
  const p = "3f0c8a52-1b2c-4d3e-8f90-0123456789ab";
  const r = "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE";

  it("accepts a project and run UUID", () => {
    expect(subtitleRun(p, r)).toEqual({ projectId: p, runId: r });
  });

  it("is null for old editors that send neither", () => {
    expect(subtitleRun(undefined, undefined)).toBeNull();
  });

  it("is null when either id is missing or not a UUID", () => {
    expect(subtitleRun(p, undefined)).toBeNull();
    expect(subtitleRun(undefined, r)).toBeNull();
    expect(subtitleRun(p, "1; drop table x")).toBeNull();
    expect(subtitleRun(123, r)).toBeNull();
  });
});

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

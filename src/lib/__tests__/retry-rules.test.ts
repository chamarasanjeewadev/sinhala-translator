import { describe, expect, it } from "vitest";
import { isRetryableChunkError, isTransientProviderError } from "@/lib/report-error";

const err = (m: string) => new Error(m);

describe("provider retry rules", () => {
  it("API: retries only 429, 5xx and network errors, never timeouts", () => {
    expect(isTransientProviderError(err("[GoogleGenerativeAI Error]: [503 Service Unavailable]"))).toBe(true);
    expect(isTransientProviderError(err("fetch failed"))).toBe(true);
    expect(isTransientProviderError(err("Transcription timeout after 300000ms"))).toBe(false);
    expect(isTransientProviderError(err("Candidate was blocked due to RECITATION"))).toBe(false);
  });

  it("web chunks: retries everything except timeouts and non-429 4xx", () => {
    expect(isRetryableChunkError(err("Candidate was blocked due to RECITATION"))).toBe(true);
    expect(isRetryableChunkError(err("[GoogleGenerativeAI Error]: [429 Too Many Requests]"))).toBe(true);
    expect(isRetryableChunkError(err("Speech-to-Text API error (500): boom"))).toBe(true);
    expect(isRetryableChunkError(err("[GoogleGenerativeAI Error]: [400 Bad Request] bad audio"))).toBe(false);
    expect(isRetryableChunkError(err("Speech-to-Text API error (403): denied"))).toBe(false);
    expect(isRetryableChunkError(err("Gemini transcription error: Transcription timeout after 60000ms"))).toBe(false);
  });
});

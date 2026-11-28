import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getCredits, transcribeForApi } from "../api/transcribe-core";

vi.mock("@/lib/report-error", async (orig) => ({
  ...(await orig<typeof import("@/lib/report-error")>()),
  reportError: vi.fn(),
}));

type Deduct = { data: unknown; error: unknown };

function fakeDb(opts: { credits?: number; is_blocked?: boolean; deduct?: Deduct; saveError?: boolean } = {}) {
  const inserts: Record<string, unknown[]> = { gemini_usage: [], transcriptions: [] };
  const rpc = vi.fn(async () => opts.deduct ?? { data: [{ success: true, credits_remaining: 8 }], error: null });
  const from = vi.fn((table: string) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({ data: { credits: opts.credits ?? 10, is_blocked: opts.is_blocked ?? false }, error: null }),
      insert: (row: unknown) => {
        inserts[table].push(row);
        return {
          then: (r: (v: unknown) => void) => r({ error: null }),
          select: () => ({
            single: async () =>
              opts.saveError ? { data: null, error: { message: "boom" } } : { data: { id: "t1" }, error: null },
          }),
        };
      },
    };
    return chain;
  });
  return { db: { from, rpc } as unknown as SupabaseClient, rpc, inserts };
}

const auth = { userId: "u1", keyId: "k1" };
// 64 KB of ogg: min 8 s (8000 B/s), typical 32 s (2000 B/s)
const audio = { bytes: new Uint8Array(64_000), mimeType: "audio/ogg" };
const config = async () => ({ model: "m", thinkingLevel: null });
const ok = (audioTokens?: number) =>
  vi.fn(async () => ({
    text: "සුභ උදෑසනක්",
    model: "m",
    usage: { promptTokens: 1, outputTokens: 1, thoughtsTokens: 0, totalTokens: 2, audioTokens },
  }));

beforeEach(() => {
  process.env.GOOGLE_CLOUD_API_KEY = "test";
});
afterEach(() => {
  vi.useRealTimers();
});

describe("transcribeForApi", () => {
  it("bills measured duration from audio tokens and saves", async () => {
    const { db, rpc, inserts } = fakeDb();
    const transcribe = ok(2500); // 2500 / 25 = 100 s -> 2 credits
    const r = await transcribeForApi(
      { auth, audio, client: "api" },
      { db, transcribe, rateLimit: async () => true, getConfig: config }
    );
    expect(r).toEqual({ id: "t1", text: "සුභ උදෑසනක්", duration_seconds: 100, credits_used: 2, credits_remaining: 8 });
    expect(rpc).toHaveBeenCalledWith("deduct_n_credits", {
      p_user_id: "u1",
      p_amount: 2,
      p_description: "API transcription: 100s audio",
    });
    expect(inserts.gemini_usage[0]).toMatchObject({ user_id: "u1", feature: "transcription", client: "api", audio_seconds: 100 });
    expect(inserts.transcriptions[0]).toMatchObject({ user_id: "u1", credits_used: 2, audio_duration_seconds: 100 });
  });

  it("rounds a 61 s clip up to 2 credits", async () => {
    const { db, rpc } = fakeDb();
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe: ok(1525), rateLimit: async () => true, getConfig: config });
    expect(r).toMatchObject({ duration_seconds: 61, credits_used: 2 });
    expect(rpc).toHaveBeenCalledWith("deduct_n_credits", expect.objectContaining({ p_amount: 2 }));
  });

  it("falls back to typical bytes when there are no audio tokens", async () => {
    const { db, rpc } = fakeDb();
    const r = await transcribeForApi(
      { auth, audio, client: "mcp" },
      { db, transcribe: ok(undefined), rateLimit: async () => true, getConfig: config }
    );
    expect(r).toMatchObject({ duration_seconds: 32, credits_used: 1 });
    expect(rpc).toHaveBeenCalledWith("deduct_n_credits", expect.objectContaining({ p_amount: 1 }));
  });

  it("402s on low balance before transcribing", async () => {
    const { db } = fakeDb({ credits: 0 });
    const transcribe = ok(2500);
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe, rateLimit: async () => true, getConfig: config });
    expect(r).toMatchObject({ status: 402, code: "insufficient_credits" });
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("403s a blocked account", async () => {
    const { db } = fakeDb({ is_blocked: true });
    const transcribe = ok(2500);
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe, rateLimit: async () => true, getConfig: config });
    expect(r).toMatchObject({ status: 403, code: "account_suspended" });
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("402s with no text when deduct reports success:false", async () => {
    const { db, inserts } = fakeDb({ deduct: { data: [{ success: false, credits_remaining: 0 }], error: null } });
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe: ok(2500), rateLimit: async () => true, getConfig: config });
    expect(r).toMatchObject({ status: 402, code: "insufficient_credits" });
    expect(r).not.toHaveProperty("text");
    expect(JSON.stringify(r)).not.toContain("සුභ");
    expect(inserts.transcriptions).toHaveLength(0);
  });

  it("500s billing_failed with no text when deduct RPC errors", async () => {
    const { db } = fakeDb({ deduct: { data: null, error: { message: "db down" } } });
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe: ok(2500), rateLimit: async () => true, getConfig: config });
    expect(r).toMatchObject({ status: 500, code: "billing_failed" });
    expect(r).not.toHaveProperty("text");
  });

  it("still returns text with id null when saving fails", async () => {
    const { db } = fakeDb({ saveError: true });
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe: ok(2500), rateLimit: async () => true, getConfig: config });
    expect(r).toMatchObject({ id: null, text: "සුභ උදෑසනක්", credits_used: 2 });
  });

  it("maps provider failure through toClientError and never deducts", async () => {
    vi.useFakeTimers();
    const { db, rpc } = fakeDb();
    const transcribe = vi.fn(async () => {
      throw new Error("429 Too Many Requests");
    });
    const p = transcribeForApi({ auth, audio, client: "api" }, { db, transcribe, rateLimit: async () => true, getConfig: config });
    await vi.runAllTimersAsync();
    expect(await p).toMatchObject({ status: 503, code: "SERVICE_BUSY" });
    expect(transcribe).toHaveBeenCalledTimes(3);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("429s when rate limited", async () => {
    const { db } = fakeDb();
    const transcribe = ok(2500);
    const rateLimit = vi.fn(async () => false);
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe, rateLimit, getConfig: config });
    expect(r).toMatchObject({ status: 429, code: "rate_limited" });
    expect(rateLimit).toHaveBeenCalledWith("api:k1");
    expect(transcribe).not.toHaveBeenCalled();
  });
});

describe("getCredits", () => {
  const db = (result: { data: unknown; error: unknown }) =>
    ({
      from: () => {
        const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => result };
        return chain;
      },
    }) as unknown as SupabaseClient;

  it("returns the balance, 0 for a missing profile", async () => {
    expect(await getCredits("u1", db({ data: { credits: 4 }, error: null }))).toBe(4);
    expect(await getCredits("u1", db({ data: null, error: null }))).toBe(0);
  });

  it("returns service_unavailable on a DB error", async () => {
    expect(await getCredits("u1", db({ data: null, error: { message: "down" } }))).toMatchObject({
      status: 503,
      code: "service_unavailable",
    });
  });
});

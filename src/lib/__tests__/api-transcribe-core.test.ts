import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getCredits, transcribeForApi } from "../api/transcribe-core";

vi.mock("@/lib/report-error", async (orig) => ({
  ...(await orig<typeof import("@/lib/report-error")>()),
  reportError: vi.fn(),
}));

type Rpc = { data: unknown; error: unknown };
const settledOk = (credits_remaining: number): Rpc => ({ data: [{ success: true, credits_remaining }], error: null });

function fakeDb(
  opts: {
    credits?: number;
    is_blocked?: boolean;
    blockedLater?: boolean;
    hold?: Rpc;
    settle?: Rpc | Rpc[]; // an array is consumed one result per charge call
    saveError?: boolean;
  } = {}
) {
  const inserts: Record<string, unknown[]> = { gemini_usage: [], transcriptions: [] };
  const rpc = vi.fn(async (...[fn, args]: [string, Record<string, unknown>?]) => {
    if (fn === "api_hold_credits") return opts.hold ?? { data: [{ hold_id: "h1", success: true, credits_remaining: 9 }], error: null };
    // A release (charge 0) always succeeds; a charge uses opts.settle.
    if (args?.p_charge === 0) return settledOk(10);
    if (Array.isArray(opts.settle)) return opts.settle.shift() ?? settledOk(8);
    return opts.settle ?? settledOk(8);
  });
  let profileReads = 0;
  const from = vi.fn((table: string) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => {
        profileReads++;
        const blocked = profileReads > 1 ? (opts.blockedLater ?? false) : (opts.is_blocked ?? false);
        return { data: { credits: opts.credits ?? 10, is_blocked: blocked }, error: null };
      },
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

const hold = (amount: number) => ["api_hold_credits", { p_user_id: "u1", p_amount: amount }];
const charge = (amount: number) => ["api_settle_hold", expect.objectContaining({ p_hold_id: "h1", p_charge: amount })];
const release = ["api_settle_hold", { p_hold_id: "h1", p_charge: 0, p_description: null }];

const auth = { userId: "u1", keyId: "k1" };
// 64 KB of ogg: typical 32 s (2000 B/s) -> 1 credit reserved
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
  it("holds the estimate, settles to the measured charge, and saves", async () => {
    const { db, rpc, inserts } = fakeDb();
    const transcribe = ok(2500); // 2500 / 25 = 100 s -> 2 credits
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe, getConfig: config });
    expect(r).toEqual({ id: "t1", text: "සුභ උදෑසනක්", duration_seconds: 100, credits_used: 2, credits_remaining: 8 });
    expect(rpc.mock.calls).toEqual([hold(1), charge(2)]);
    expect(rpc.mock.calls[1][1]).toMatchObject({ p_description: "API transcription: 100s audio" });
    expect(inserts.gemini_usage[0]).toMatchObject({ user_id: "u1", feature: "transcription", client: "api", audio_seconds: 100 });
    expect(inserts.transcriptions[0]).toMatchObject({ user_id: "u1", credits_used: 2, audio_duration_seconds: 100 });
  });

  it("rounds a 61 s clip up to 2 credits", async () => {
    const { db } = fakeDb();
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe: ok(1525), getConfig: config });
    expect(r).toMatchObject({ duration_seconds: 61, credits_used: 2 });
  });

  it("falls back to the estimate when there are no audio tokens", async () => {
    const { db, rpc } = fakeDb();
    const r = await transcribeForApi({ auth, audio, client: "mcp" }, { db, transcribe: ok(undefined), getConfig: config });
    expect(r).toMatchObject({ duration_seconds: 32, credits_used: 1, credits_remaining: 8 });
    expect(rpc.mock.calls).toEqual([hold(1), charge(1)]);
  });

  it("settles a larger hold down to the measured charge", async () => {
    const { db, rpc } = fakeDb();
    const longer = { bytes: new Uint8Array(256_000), mimeType: "audio/ogg" }; // 128 s est -> 3 reserved
    const r = await transcribeForApi({ auth, audio: longer, client: "api" }, { db, transcribe: ok(1500), getConfig: config });
    expect(r).toMatchObject({ duration_seconds: 60, credits_used: 1, credits_remaining: 8 });
    expect(rpc.mock.calls).toEqual([hold(3), charge(1)]);
  });

  it("402s on low balance before transcribing", async () => {
    const { db, rpc } = fakeDb({ credits: 0 });
    const transcribe = ok(2500);
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe, getConfig: config });
    expect(r).toMatchObject({ status: 402, code: "insufficient_credits" });
    expect(transcribe).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("402s without calling Gemini when the hold fails (parallel requests)", async () => {
    const { db } = fakeDb({ hold: { data: [{ hold_id: null, success: false, credits_remaining: 0 }], error: null } });
    const transcribe = ok(2500);
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe, getConfig: config });
    expect(r).toMatchObject({ status: 402, code: "insufficient_credits" });
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("500s billing_failed without calling Gemini when the hold RPC errors", async () => {
    const { db } = fakeDb({ hold: { data: null, error: { message: "db down" } } });
    const transcribe = ok(2500);
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe, getConfig: config });
    expect(r).toMatchObject({ status: 500, code: "billing_failed" });
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("403s a blocked account", async () => {
    const { db } = fakeDb({ is_blocked: true });
    const transcribe = ok(2500);
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe, getConfig: config });
    expect(r).toMatchObject({ status: 403, code: "account_suspended" });
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("403s and releases the hold when the account is blocked mid-request", async () => {
    const { db, rpc, inserts } = fakeDb({ blockedLater: true });
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe: ok(2500), getConfig: config });
    expect(r).toMatchObject({ status: 403, code: "account_suspended" });
    expect(JSON.stringify(r)).not.toContain("සුභ");
    expect(rpc.mock.calls).toEqual([hold(1), release]);
    expect(inserts.transcriptions).toHaveLength(0);
  });

  it("402s with no text and releases the hold when the measured charge can't be paid", async () => {
    const { db, rpc, inserts } = fakeDb({ settle: { data: [{ success: false, credits_remaining: 0 }], error: null } });
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe: ok(2500), getConfig: config });
    expect(r).toMatchObject({ status: 402, code: "insufficient_credits" });
    expect(JSON.stringify(r)).not.toContain("සුභ");
    expect(rpc.mock.calls).toEqual([hold(1), charge(2), release]);
    expect(inserts.transcriptions).toHaveLength(0);
  });

  it("retries a failed settle once, then 500s billing_failed with no text", async () => {
    const { db, rpc } = fakeDb({ settle: { data: null, error: { message: "db down" } } });
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe: ok(2500), getConfig: config });
    expect(r).toMatchObject({ status: 500, code: "billing_failed" });
    expect(r).not.toHaveProperty("text");
    expect(rpc.mock.calls).toEqual([hold(1), charge(2), charge(2), release]);
  });

  it("returns the transcript when a retried settle finds its first attempt committed", async () => {
    const { db, rpc } = fakeDb({ settle: [{ data: null, error: { message: "socket hang up" } }, settledOk(7)] });
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe: ok(2500), getConfig: config });
    expect(r).toMatchObject({ text: "සුභ උදෑසනක්", credits_used: 2, credits_remaining: 7 });
    expect(rpc.mock.calls).toEqual([hold(1), charge(2), charge(2)]);
  });

  it("504s request_expired when the sweeper already released the hold", async () => {
    const { db } = fakeDb({ settle: { data: [{ success: false, credits_remaining: 10, reason: "already_settled" }], error: null } });
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe: ok(2500), getConfig: config });
    expect(r).toMatchObject({ status: 504, code: "request_expired" });
    expect(r).not.toHaveProperty("text");
  });

  it("still returns text with id null when saving fails", async () => {
    const { db } = fakeDb({ saveError: true });
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe: ok(2500), getConfig: config });
    expect(r).toMatchObject({ id: null, text: "සුභ උදෑසනක්", credits_used: 2 });
  });

  it("retries a transient provider failure, then releases the hold", async () => {
    vi.useFakeTimers();
    const { db, rpc } = fakeDb();
    const transcribe = vi.fn(async () => {
      throw new Error("429 Too Many Requests");
    });
    const p = transcribeForApi({ auth, audio, client: "api" }, { db, transcribe, getConfig: config });
    await vi.runAllTimersAsync();
    expect(await p).toMatchObject({ status: 503, code: "SERVICE_BUSY" });
    expect(transcribe).toHaveBeenCalledTimes(3);
    expect(rpc.mock.calls).toEqual([hold(1), release]);
  });

  it("does not retry a timeout", async () => {
    const { db } = fakeDb();
    const transcribe = vi.fn(async () => {
      throw new Error("Gemini transcription error: Transcription timeout after 300000ms");
    });
    const r = await transcribeForApi({ auth, audio, client: "api" }, { db, transcribe, getConfig: config });
    expect(r).toMatchObject({ status: 500, code: "GENERATION_FAILED" });
    expect(transcribe).toHaveBeenCalledTimes(1);
  });

  it("402s a 14 MB low-bitrate OGG on a small balance without transcribing", async () => {
    // 14 MiB / 2000 B/s ≈ 7340 s → 123 credits; 50 would pass a max-bitrate (8000 B/s, 31 credits) check.
    const { db, rpc } = fakeDb({ credits: 50 });
    const transcribe = ok(2500);
    const big = { bytes: new Uint8Array(14 * 1024 * 1024), mimeType: "audio/ogg" };
    const r = await transcribeForApi({ auth, audio: big, client: "api" }, { db, transcribe, getConfig: config });
    expect(r).toMatchObject({ status: 402, code: "insufficient_credits" });
    expect(transcribe).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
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

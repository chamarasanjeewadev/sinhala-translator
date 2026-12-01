import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { speakForApi, type AudioStore } from "../api/tts-core";

vi.mock("@/lib/report-error", async (orig) => ({
  ...(await orig<typeof import("@/lib/report-error")>()),
  reportError: vi.fn(),
}));

type Rpc = { data: unknown; error: unknown };

function fakeDb(opts: { credits?: number; hold?: Rpc; settle?: Rpc[] } = {}) {
  const inserts: unknown[] = [];
  const rpc = vi.fn(async (...[fn, args]: [string, Record<string, unknown>?]) => {
    if (fn === "api_hold_credits") return opts.hold ?? { data: [{ hold_id: "h1", success: true, credits_remaining: 0 }], error: null };
    if (args?.p_charge === 0) return { data: [{ success: true, credits_remaining: opts.credits ?? 5 }], error: null };
    return opts.settle?.shift() ?? { data: [{ success: true, credits_remaining: 3 }], error: null };
  });
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: { credits: opts.credits ?? 5 }, error: null }),
    insert: async (row: unknown) => {
      inserts.push(row);
      return { error: null };
    },
  };
  return { db: { from: vi.fn(() => chain), rpc } as unknown as SupabaseClient, rpc, inserts };
}

const wav = new Uint8Array([82, 73, 70, 70]);
const synthOk = () => vi.fn(async () => ({ wav, seconds: 3.24, model: "tts-model" }));
const memStore = () => {
  const put = vi.fn(async () => {});
  return { put, get: vi.fn(async () => null) } as AudioStore & { put: typeof put };
};
const auth = { userId: "u1", keyId: "k1" };
const origin = "https://helavoice.lk";
const settleCall = (charge: number) =>
  ["api_settle_hold", expect.objectContaining({ p_hold_id: "h1", p_charge: charge, p_type: "text_to_speech" })];

describe("speakForApi", () => {
  beforeEach(() => vi.stubEnv("GOOGLE_CLOUD_API_KEY", "test-key"));
  afterEach(() => vi.unstubAllEnvs());

  it("free characters: no hold, stores audio, logs usage, returns a link", async () => {
    const { db, rpc, inserts } = fakeDb({ credits: 5 });
    const store = memStore();
    const synthesize = synthOk();
    const res = await speakForApi(
      { auth, text: "  ආයුබෝවන්  ", origin },
      { db, store, synthesize, freeUsed: async () => 0 }
    );
    expect(rpc).not.toHaveBeenCalled();
    expect(synthesize).toHaveBeenCalledWith({ apiKey: "test-key", text: "ආයුබෝවන්", voice: "Kore" });
    expect(store.put).toHaveBeenCalledWith(expect.stringMatching(/^tts:[0-9a-f-]{36}$/), wav, { expirationTtl: 86_400 });
    expect(res).toMatchObject({ duration_seconds: 3.2, characters: 8, voice: "Kore", credits_used: 0, credits_remaining: 5 });
    expect((res as { audio_url: string }).audio_url).toMatch(/^https:\/\/helavoice\.lk\/api\/v1\/audio\/[0-9a-f-]{36}\.wav$/);
    expect(inserts).toEqual([
      { user_id: "u1", chars: 8, free_chars: 8, credits: 0, audio_seconds: 3.24, model: "tts-model", voice: "Kore" },
    ]);
  });

  it("paid characters: holds, then settles as text_to_speech", async () => {
    const { db, rpc } = fakeDb({ credits: 5 });
    const res = await speakForApi(
      { auth, text: "අ".repeat(800), voice: "Puck", origin },
      { db, store: memStore(), synthesize: synthOk(), freeUsed: async () => 700 }
    );
    expect(rpc).toHaveBeenNthCalledWith(1, "api_hold_credits", { p_user_id: "u1", p_amount: 2 });
    expect(rpc).toHaveBeenNthCalledWith(2, ...settleCall(2));
    expect(res).toMatchObject({ credits_used: 2, credits_remaining: 3, voice: "Puck" });
  });

  it("releases the hold when Gemini fails", async () => {
    const { db, rpc } = fakeDb();
    const store = memStore();
    const res = await speakForApi(
      { auth, text: "අ".repeat(10), origin },
      { db, store, synthesize: vi.fn(async () => { throw new Error("boom"); }), freeUsed: async () => 700 }
    );
    expect(res).toMatchObject({ status: expect.any(Number), message: expect.any(String) });
    expect(rpc).toHaveBeenLastCalledWith(...settleCall(0));
    expect(store.put).not.toHaveBeenCalled();
  });

  it("releases the hold and returns no link when settling fails", async () => {
    const err = { data: null, error: { message: "db down" } };
    const { db, rpc } = fakeDb({ settle: [err, err] });
    const res = await speakForApi(
      { auth, text: "අ", origin },
      { db, store: memStore(), synthesize: synthOk(), freeUsed: async () => 700 }
    );
    expect(res).toMatchObject({ status: 500, code: "billing_failed" });
    expect(rpc).toHaveBeenLastCalledWith(...settleCall(0));
  });

  it("402 before calling Gemini when the balance is too low", async () => {
    const { db } = fakeDb({ credits: 0 });
    const synthesize = synthOk();
    const res = await speakForApi({ auth, text: "අ", origin }, { db, store: memStore(), synthesize, freeUsed: async () => 700 });
    expect(res).toMatchObject({ status: 402, code: "insufficient_credits" });
    expect(synthesize).not.toHaveBeenCalled();
  });

  it.each([
    [{ text: "   " }, 400, "invalid_request"],
    [{ text: "අ".repeat(1401) }, 413, "text_too_long"],
    [{ text: "ok", voice: "Nobody" }, 400, "invalid_voice"],
  ])("rejects %j before any work", async (input, status, code) => {
    const { db, rpc } = fakeDb();
    const synthesize = synthOk();
    const res = await speakForApi({ auth, origin, ...input }, { db, store: memStore(), synthesize, freeUsed: async () => 0 });
    expect(res).toMatchObject({ status, code });
    expect(rpc).not.toHaveBeenCalled();
    expect(synthesize).not.toHaveBeenCalled();
  });

  it("not_configured without the KV binding", async () => {
    const { db } = fakeDb();
    const res = await speakForApi({ auth, text: "ok", origin }, { db, store: null, synthesize: synthOk(), freeUsed: async () => 0 });
    expect(res).toMatchObject({ status: 500, code: "not_configured" });
  });
});

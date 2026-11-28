import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { authenticateApiKey, generateApiKey, hashApiKey, isApiError } from "../api/keys";

type Row = Record<string, unknown> | null;

// Minimal fake of db.from(table).select().eq().is?().maybeSingle() and .update().eq().
function fakeDb(tables: { api_keys?: Row; profiles?: Row }) {
  const from = vi.fn((table: "api_keys" | "profiles") => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      is: () => chain,
      maybeSingle: async () => ({ data: tables[table] ?? null, error: null }),
      update: () => ({ eq: async () => ({ error: null }) }),
    };
    return chain;
  });
  return { db: { from } as unknown as SupabaseClient, from };
}

const req = (auth?: string) =>
  new Request("https://helavoice.lk/api/v1/x", auth ? { headers: { Authorization: auth } } : {});

describe("generateApiKey / hashApiKey", () => {
  it("makes distinct hv_live_ keys with matching prefix and hash", async () => {
    const a = await generateApiKey();
    const b = await generateApiKey();
    expect(a.key).toMatch(/^hv_live_[A-Za-z0-9]{32}$/);
    expect(a.key).not.toBe(b.key);
    expect(a.prefix).toBe(a.key.slice(0, 12));
    expect(a.hash).toBe(await hashApiKey(a.key));
  });

  it("hashes with SHA-256 lowercase hex", async () => {
    expect(await hashApiKey("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
  });
});

describe("authenticateApiKey", () => {
  const key = "hv_live_" + "a".repeat(32);

  it("rejects a missing header", async () => {
    const { db } = fakeDb({});
    expect(await authenticateApiKey(req(), db)).toMatchObject({ status: 401, code: "missing_api_key" });
  });

  it("rejects a non-hv_live_ token without a DB lookup", async () => {
    const { db, from } = fakeDb({});
    expect(await authenticateApiKey(req("Bearer eyJhbGciOi"), db)).toMatchObject({
      status: 401,
      code: "invalid_api_key",
    });
    expect(from).not.toHaveBeenCalled();
  });

  it("rejects an unknown key", async () => {
    const { db } = fakeDb({ api_keys: null });
    expect(await authenticateApiKey(req(`Bearer ${key}`), db)).toMatchObject({
      status: 401,
      code: "invalid_api_key",
    });
  });

  it("rejects a revoked key", async () => {
    const { db } = fakeDb({
      api_keys: { id: "k1", user_id: "u1", revoked_at: "2026-11-01T00:00:00Z" },
      profiles: { is_blocked: false },
    });
    expect(await authenticateApiKey(req(`Bearer ${key}`), db)).toMatchObject({
      status: 401,
      code: "invalid_api_key",
    });
  });

  it("rejects a blocked account", async () => {
    const { db } = fakeDb({
      api_keys: { id: "k1", user_id: "u1", revoked_at: null },
      profiles: { is_blocked: true },
    });
    expect(await authenticateApiKey(req(`Bearer ${key}`), db)).toMatchObject({
      status: 403,
      code: "account_suspended",
    });
  });

  it("returns userId and keyId for a valid key", async () => {
    const { db } = fakeDb({
      api_keys: { id: "k1", user_id: "u1", revoked_at: null },
      profiles: { is_blocked: false },
    });
    const auth = await authenticateApiKey(req(`Bearer ${key}`), db);
    expect(isApiError(auth)).toBe(false);
    expect(auth).toEqual({ userId: "u1", keyId: "k1" });
  });
});

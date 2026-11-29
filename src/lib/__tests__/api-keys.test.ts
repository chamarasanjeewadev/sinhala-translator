import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { authenticateApiKey, generateApiKey, hashApiKey, isApiError } from "../api/keys";

vi.mock("@/lib/report-error", () => ({ reportError: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn(async () => true) }));
import { reportError } from "@/lib/report-error";
import { checkRateLimit } from "@/lib/rate-limit";

type Row = Record<string, unknown> | null;
type DbError = { message: string } | null;

// Minimal fake of db.from(table).select().eq().is?().maybeSingle() and .update().eq().
// Records every eq/is filter per table so tests can assert the lookup is scoped.
function fakeDb(
  tables: { api_keys?: Row; profiles?: Row },
  errors: { api_keys?: DbError; profiles?: DbError } = {}
) {
  const filters: Record<string, unknown[][]> = { api_keys: [], profiles: [] };
  const updates: Record<string, number> = {};
  const from = vi.fn((table: "api_keys" | "profiles") => {
    const chain = {
      select: () => chain,
      eq: (...args: unknown[]) => (filters[table].push(["eq", ...args]), chain),
      is: (...args: unknown[]) => (filters[table].push(["is", ...args]), chain),
      maybeSingle: async () => ({ data: tables[table] ?? null, error: errors[table] ?? null }),
      update: () => ((updates[table] = (updates[table] ?? 0) + 1), { eq: async () => ({ error: null }) }),
    };
    return chain;
  });
  return { db: { from } as unknown as SupabaseClient, from, filters, updates };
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

  it("rejects an unknown key, looking it up by hash among unrevoked keys", async () => {
    const { db, filters } = fakeDb({ api_keys: null });
    expect(await authenticateApiKey(req(`Bearer ${key}`), db)).toMatchObject({
      status: 401,
      code: "invalid_api_key",
    });
    expect(filters.api_keys).toContainEqual(["eq", "key_hash", await hashApiKey(key)]);
    expect(filters.api_keys).toContainEqual(["is", "revoked_at", null]);
  });

  it("rejects a key whose profile is missing", async () => {
    const { db } = fakeDb({ api_keys: { id: "k1", user_id: "u1", revoked_at: null }, profiles: null });
    expect(await authenticateApiKey(req(`Bearer ${key}`), db)).toMatchObject({
      status: 401,
      code: "invalid_api_key",
    });
  });

  it("returns 503 and reports when the key lookup fails", async () => {
    vi.mocked(reportError).mockClear();
    const { db } = fakeDb({}, { api_keys: { message: "connection refused" } });
    expect(await authenticateApiKey(req(`Bearer ${key}`), db)).toMatchObject({
      status: 503,
      code: "auth_unavailable",
    });
    expect(reportError).toHaveBeenCalledOnce();
  });

  it("returns 503 and reports when the profile lookup fails", async () => {
    vi.mocked(reportError).mockClear();
    const { db } = fakeDb(
      { api_keys: { id: "k1", user_id: "u1", revoked_at: null } },
      { profiles: { message: "timeout" } }
    );
    expect(await authenticateApiKey(req(`Bearer ${key}`), db)).toMatchObject({
      status: 503,
      code: "auth_unavailable",
    });
    expect(reportError).toHaveBeenCalledOnce();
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
    const { db, filters } = fakeDb({
      api_keys: { id: "k1", user_id: "u1", revoked_at: null },
      profiles: { is_blocked: false },
    });
    const auth = await authenticateApiKey(req(`Bearer ${key}`), db);
    expect(isApiError(auth)).toBe(false);
    expect(auth).toEqual({ userId: "u1", keyId: "k1" });
    expect(filters.profiles).toContainEqual(["eq", "id", "u1"]);
  });
});

describe("authenticateApiKey limits", () => {
  const key = "hv_live_" + "a".repeat(32);
  const valid = { api_keys: { id: "k1", user_id: "u1", revoked_at: null, last_used_at: null }, profiles: { is_blocked: false } };

  it("429s an IP over its limit before touching the database", async () => {
    vi.mocked(checkRateLimit).mockResolvedValueOnce(false);
    const { db, from } = fakeDb(valid);
    const r = new Request("https://helavoice.lk/api/v1/x", {
      headers: { Authorization: `Bearer ${key}`, "cf-connecting-ip": "203.0.113.9" },
    });
    expect(await authenticateApiKey(r, db)).toMatchObject({ status: 429, code: "rate_limited" });
    expect(checkRateLimit).toHaveBeenCalledWith("api-ip:203.0.113.9", "API_IP_RATE_LIMITER");
    expect(from).not.toHaveBeenCalled();
  });

  it("writes last_used_at at most once a minute", async () => {
    const stale = fakeDb(valid);
    expect(await authenticateApiKey(req(`Bearer ${key}`), stale.db)).toEqual({ userId: "u1", keyId: "k1" });
    expect(stale.updates.api_keys).toBe(1);
    const fresh = fakeDb({ ...valid, api_keys: { ...valid.api_keys, last_used_at: new Date().toISOString() } });
    expect(await authenticateApiKey(req(`Bearer ${key}`), fresh.db)).toEqual({ userId: "u1", keyId: "k1" });
    expect(fresh.updates.api_keys).toBeUndefined();
  });
});

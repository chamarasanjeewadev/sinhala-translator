import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthRetryableFetchError, createClient, type SupabaseClient } from "@supabase/supabase-js";

vi.mock("@/lib/report-error", () => ({ reportError: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn(async () => true) }));
vi.mock("@/lib/api/keys", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/keys")>()),
  authenticateApiKey: vi.fn(async () => ({ userId: "key-user", keyId: "k1" })),
}));

const SUPABASE_URL = "https://ref.supabase.co";
vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);

const { authenticateMcp, protectedResourceMetadata, redirectHost, resourceMetadataUrl } = await import("@/lib/api/oauth");
const { authenticateApiKey } = await import("@/lib/api/keys");
const { checkRateLimit } = await import("@/lib/rate-limit");
const prm = await import("@/app/.well-known/oauth-protected-resource/[[...path]]/route");

const ISS = `${SUPABASE_URL}/auth/v1`;
const SUB = "929811be-e9c3-4be5-ad2c-bad635acb0f6";

// Real ES256 signing, verified by supabase-js getClaims against a JWKS served by a fake fetch.
let keys: CryptoKeyPair;
let otherKeys: CryptoKeyPair;
let jwk: JsonWebKey;
const b64url = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString("base64url");
async function sign(payload: Record<string, unknown>, key = keys.privateKey) {
  const head = b64url(new TextEncoder().encode(JSON.stringify({ alg: "ES256", typ: "JWT", kid: "test-kid" })));
  const body = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(sig)}`;
}
const now = () => Math.floor(Date.now() / 1000);
const claims = (over: Record<string, unknown> = {}) => ({
  iss: ISS,
  aud: "authenticated",
  role: "authenticated",
  sub: SUB,
  client_id: "client-123",
  exp: now() + 3600,
  iat: now(),
  ...over,
});

beforeAll(async () => {
  keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  otherKeys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  jwk = { ...(await crypto.subtle.exportKey("jwk", keys.publicKey)), kid: "test-kid", alg: "ES256", use: "sig" } as JsonWebKey;
});

let jwksFails = false;
let profile: { is_blocked: boolean } | null = { is_blocked: false };
function db(): SupabaseClient {
  const fetchFake = async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("/auth/v1/.well-known/jwks.json")) {
      if (jwksFails) throw new TypeError("network down");
      return Response.json({ keys: [jwk] });
    }
    return new Response("unexpected " + url, { status: 500 });
  };
  // A unique storage key per client, so the JWKS cache from one test never leaks into the next.
  const client = createClient(SUPABASE_URL, "anon", {
    global: { fetch: fetchFake as typeof fetch },
    auth: { persistSession: false, autoRefreshToken: false, storageKey: `t-${Math.random()}` },
  });
  const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: profile, error: null }) };
  return Object.assign(client, { from: vi.fn(() => chain) }) as unknown as SupabaseClient;
}
const req = (token?: string, ip?: string) =>
  new Request("https://helavoice.lk/api/mcp", {
    method: "POST",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(ip ? { "cf-connecting-ip": ip } : {}) },
  });

beforeEach(() => {
  jwksFails = false;
  profile = { is_blocked: false };
  vi.mocked(authenticateApiKey).mockClear();
  vi.mocked(checkRateLimit).mockReset().mockResolvedValue(true);
});

describe("authenticateMcp", () => {
  it("accepts a valid OAuth access token and buckets it per user", async () => {
    expect(await authenticateMcp(req(await sign(claims())), db())).toEqual({ userId: SUB, keyId: `user:${SUB}` });
    expect(authenticateApiKey).not.toHaveBeenCalled();
  });

  it("accepts aud as an array", async () => {
    expect(await authenticateMcp(req(await sign(claims({ aud: ["authenticated"] }))), db())).toMatchObject({ userId: SUB });
  });

  it("leaves hv_live_ keys and missing headers to the API key path", async () => {
    const d = db();
    expect(await authenticateMcp(req("hv_live_" + "a".repeat(32)), d)).toEqual({ userId: "key-user", keyId: "k1" });
    await authenticateMcp(req(), d);
    expect(authenticateApiKey).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a website session token (no client_id)", { client_id: undefined }],
    ["an empty client_id", { client_id: "" }],
    ["another issuer", { iss: "https://evil.supabase.co/auth/v1" }],
    ["another audience", { aud: "https://other.example" }],
    ["the anon role", { role: "anon" }],
    ["a missing sub", { sub: undefined }],
    ["an expired token", { exp: now() - 10 }],
  ])("rejects %s", async (_label, over) => {
    expect(await authenticateMcp(req(await sign(claims(over))), db())).toMatchObject({ status: 401, code: "invalid_token" });
  });

  it("rejects a token signed with another key, and a tampered payload", async () => {
    expect(await authenticateMcp(req(await sign(claims(), otherKeys.privateKey)), db())).toMatchObject({
      status: 401,
      code: "invalid_token",
    });
    const [h, , s] = (await sign(claims())).split(".");
    const forged = b64url(new TextEncoder().encode(JSON.stringify(claims({ sub: "someone-else" }))));
    expect(await authenticateMcp(req(`${h}.${forged}.${s}`), db())).toMatchObject({ status: 401, code: "invalid_token" });
  });

  it("rejects garbage that only looks like a JWT", async () => {
    expect(await authenticateMcp(req("a.b.c"), db())).toMatchObject({ status: 401, code: "invalid_token" });
  });

  it("refuses suspended and unknown accounts", async () => {
    profile = { is_blocked: true };
    expect(await authenticateMcp(req(await sign(claims())), db())).toMatchObject({ status: 403, code: "account_suspended" });
    profile = null;
    expect(await authenticateMcp(req(await sign(claims())), db())).toMatchObject({ status: 401, code: "invalid_token" });
  });

  it("503s when the JWKS can't be fetched, so clients retry instead of re-authorizing", async () => {
    jwksFails = true;
    const res = await authenticateMcp(req(await sign(claims())), db());
    // supabase-js surfaces the network failure as a retryable fetch error.
    expect(res).toMatchObject({ status: 503, code: "auth_unavailable" });
    expect(new AuthRetryableFetchError("x", 0).name).toBe("AuthRetryableFetchError");
  });

  it("applies the per-IP limit before verifying", async () => {
    vi.mocked(checkRateLimit).mockResolvedValue(false);
    expect(await authenticateMcp(req(await sign(claims()), "1.2.3.4"), db())).toMatchObject({ status: 429 });
    expect(checkRateLimit).toHaveBeenCalledWith("api-ip:1.2.3.4", "API_IP_RATE_LIMITER");
  });
});

describe("redirectHost", () => {
  it.each([
    ["https://chatgpt.com/connector/oauth/abc", "chatgpt.com"],
    ["https://claude.ai/api/mcp/auth_callback", "claude.ai"],
    ["https://evil.example/cb", null],
    ["https://chatgpt.com.evil.io/cb", null],
    ["https://evil.example/@chatgpt.com", null],
    ["https://chatgpt.com@evil.example/cb", null],
    ["http://localhost:6274/oauth/callback", "localhost:6274"],
    ["http://127.0.0.1:33418/", "127.0.0.1:33418"],
    ["http://[::1]:8080/cb", "[::1]:8080"],
    ["http://evil.example/cb", null],
    ["javascript:alert(1)", null],
    ["cursor://anysphere.cursor-mcp/oauth/callback", null],
    ["not a url", null],
  ])("%s → %s", (uri, host) => {
    expect(redirectHost(uri)).toBe(host);
  });
});

describe("protected resource metadata", () => {
  it("names /api/mcp and our Supabase issuer", () => {
    expect(protectedResourceMetadata("https://helavoice.lk")).toMatchObject({
      resource: "https://helavoice.lk/api/mcp",
      authorization_servers: [ISS],
    });
    expect(resourceMetadataUrl("https://helavoice.lk")).toBe(
      "https://helavoice.lk/.well-known/oauth-protected-resource/api/mcp"
    );
  });

  it("is served at the root and /api/mcp forms only, with CORS", async () => {
    const get = (path?: string[]) =>
      prm.GET(new Request("https://helavoice.lk/.well-known/oauth-protected-resource"), { params: Promise.resolve({ path }) });
    const root = await get();
    expect(root.status).toBe(200);
    expect(root.headers.get("access-control-allow-origin")).toBe("*");
    expect(await root.json()).toMatchObject({ resource: "https://helavoice.lk/api/mcp" });
    expect((await get(["api", "mcp"])).status).toBe(200);
    expect((await get(["api", "v1"])).status).toBe(404);
  });
});

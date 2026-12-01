import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://ref.supabase.co");
vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");

const auth = { getUser: vi.fn(), getSession: vi.fn() };
vi.mock("@supabase/ssr", () => ({ createServerClient: vi.fn(() => ({ auth })) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ cookieClient: true, auth: { exchangeCodeForSession: async () => ({ data: { user: null }, error: null }) } })),
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

const { isOAuthAccessToken } = await import("@/lib/supabase/oauth-token");
const { createClientFromRequest } = await import("@/lib/supabase/request");
const { updateSession } = await import("@/lib/supabase/middleware");
const { isAuthorizationId } = await import("@/lib/api/oauth");
const callback = await import("@/app/auth/callback/route");

const jwt = (payload: unknown) =>
  `e30.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.sig`;
const website = jwt({ sub: "u1", role: "authenticated" });
const oauth = jwt({ sub: "u1", role: "authenticated", client_id: "c1" });

describe("isOAuthAccessToken", () => {
  it("is true only for tokens carrying client_id, and fails closed on junk", () => {
    expect(isOAuthAccessToken(oauth)).toBe(true);
    expect(isOAuthAccessToken(website)).toBe(false);
    for (const bad of ["", "abc", "a.b.c", "a.!!.c", jwt(null), jwt("str")]) expect(isOAuthAccessToken(bad)).toBe(true);
  });
});

describe("createClientFromRequest", () => {
  const req = (token?: string) => new Request("https://helavoice.lk/api/x", { headers: token ? { authorization: `Bearer ${token}` } : {} });

  it("uses the bearer token for website/mobile tokens", async () => {
    const r = await createClientFromRequest(req(website));
    expect(r.bearerToken).toBe(website);
  });

  it("ignores an OAuth-issued token, so the route sees no user", async () => {
    const r = await createClientFromRequest(req(oauth));
    expect(r.bearerToken).toBeUndefined();
    expect(r.supabase).toHaveProperty("cookieClient", true);
  });
});

describe("updateSession", () => {
  beforeEach(() => {
    auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: "u1" } } });
    auth.getSession.mockReset();
  });

  it("401s API calls made with a session built from an OAuth token", async () => {
    auth.getSession.mockResolvedValue({ data: { session: { access_token: oauth } } });
    const res = await updateSession(new NextRequest("https://helavoice.lk/api/account/delete", { method: "POST" }));
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("treats the visitor as signed out on pages, so /dashboard redirects to login", async () => {
    auth.getSession.mockResolvedValue({ data: { session: { access_token: oauth } } });
    const res = await updateSession(new NextRequest("https://helavoice.lk/dashboard"));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });

  it("lets a normal website session through", async () => {
    auth.getSession.mockResolvedValue({ data: { session: { access_token: website } } });
    const res = await updateSession(new NextRequest("https://helavoice.lk/api/credits"));
    expect(res.status).toBe(200);
  });
});

describe("isAuthorizationId", () => {
  it.each([
    ["1f6c2a7e-9b1d-4c1e-8a55-2f1d9c0e7a11", true],
    ["abcDEF12_-xyz", true],
    ["../../rest/v1/rpc/x?raw=1", false],
    ["a/b", false],
    ["short", false],
    ["", false],
    ["a".repeat(129), false],
  ])("%s → %s", (id, ok) => {
    expect(isAuthorizationId(id)).toBe(ok);
  });
});

describe("auth callback next", () => {
  it.each([
    ["/oauth/consent?authorization_id=abc12345", "/oauth/consent?authorization_id=abc12345"],
    ["@evil.com", "/dashboard"],
    ["//evil.com", "/dashboard"],
    ["https://evil.com", "/dashboard"],
    ["", "/dashboard"],
  ])("next=%s lands on %s, on our own host", async (next, landing) => {
    const url = `https://helavoice.lk/auth/callback?code=x&next=${encodeURIComponent(next)}`;
    const res = await callback.GET(new Request(url));
    expect(res.headers.get("location")).toBe(`https://helavoice.lk${landing}`);
  });
});

import { isAuthRetryableFetchError, type SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { reportError } from "@/lib/report-error";
import { checkRateLimit } from "@/lib/rate-limit";
import { accountGate, authenticateApiKey, type ApiAuth, type ApiError } from "@/lib/api/keys";

// OAuth for MCP clients that can't send an API key header (ChatGPT). Supabase Auth's OAuth 2.1 server is the
// authorization server; /api/mcp is the protected resource. hv_live_ API keys keep working unchanged.

const INVALID_TOKEN: ApiError = { status: 401, code: "invalid_token", message: "Invalid or expired access token." };

export const authIssuer = () => `${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1`;
export const resourceMetadataUrl = (origin: string) => `${origin}/.well-known/oauth-protected-resource/api/mcp`;

/** RFC 9728 protected resource metadata for the MCP endpoint. */
export function protectedResourceMetadata(origin: string) {
  return {
    resource: `${origin}/api/mcp`,
    authorization_servers: [authIssuer()],
    bearer_methods_supported: ["header"],
    resource_name: "HelaVoice",
    resource_documentation: `${origin}/developers#mcp`,
  };
}

/** Supabase authorization ids go straight into a request path, so only plain id characters are allowed. */
export const isAuthorizationId = (id: string) => /^[A-Za-z0-9_-]{8,128}$/.test(id);

// Dynamic registration lets anyone register an app, and an OAuth token is a full Supabase login, so the consent
// page only sends codes to ChatGPT, Claude, or a loopback address (local tools such as MCP Inspector, Codex).
// shortcut: add a host here when we support another hosted app.
const APP_HOSTS = new Set(["chatgpt.com", "claude.ai", "claude.com"]);

/** Host the consent page will send the user back to, or null if we refuse that redirect URI. */
export function redirectHost(uri: string): string | null {
  try {
    const u = new URL(uri);
    if (u.protocol === "https:" && APP_HOSTS.has(u.host)) return u.host;
    if (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) return u.host;
  } catch {
    // not a URL
  }
  return null;
}

/** MCP auth: an hv_live_ API key, or an access token issued by our Supabase OAuth server (a JWT). */
export async function authenticateMcp(request: Request, client?: SupabaseClient): Promise<ApiAuth | ApiError> {
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!token || token.startsWith("hv_live_") || token.split(".").length !== 3) return authenticateApiKey(request, client);
  const db = client ?? createAdminClient();

  const ip = request.headers.get("cf-connecting-ip");
  if (ip && !(await checkRateLimit(`api-ip:${ip}`, "API_IP_RATE_LIMITER"))) {
    return { status: 429, code: "rate_limited", message: "Too many requests. Please slow down and try again." };
  }

  // Checks the signature against the project's JWKS (ES256) and exp.
  let c;
  try {
    const { data, error } = await db.auth.getClaims(token);
    if (error && isAuthRetryableFetchError(error)) {
      reportError(error, { route: "mcp-oauth-auth", step: "getClaims" });
      return { status: 503, code: "auth_unavailable", message: "Authentication is temporarily unavailable. Please retry." };
    }
    c = data?.claims;
  } catch {
    // getClaims throws a plain Error for an expired token instead of returning it.
    return INVALID_TOKEN;
  }
  if (!c) return INVALID_TOKEN;
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  // client_id is only present on tokens from the OAuth flow, so a website session token is refused here.
  if (
    c.iss !== authIssuer() ||
    !aud.includes("authenticated") ||
    c.role !== "authenticated" ||
    typeof c.client_id !== "string" ||
    !c.client_id ||
    typeof c.sub !== "string" ||
    !c.sub
  ) {
    return INVALID_TOKEN;
  }

  const denied = await accountGate(db, c.sub, { route: "mcp-oauth-auth", clientId: c.client_id });
  if (denied) return denied.code === "invalid_api_key" ? INVALID_TOKEN : denied;

  // Rate-limit bucket per user: the route limits on `api:${keyId}`.
  return { userId: c.sub, keyId: `user:${c.sub}` };
}

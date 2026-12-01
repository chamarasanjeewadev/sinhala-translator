import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { privateJson } from "@/lib/api-response";
import { reportError } from "@/lib/report-error";
import { checkRateLimit } from "@/lib/rate-limit";

/** keyId is the api_keys id, or `user:<id>` for OAuth callers; routes rate-limit on `api:${keyId}`. */
export type ApiAuth = { userId: string; keyId: string };
export type ApiError = { status: number; code: string; message: string };

const KEY_PREFIX = "hv_live_";
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

export function isApiError(x: unknown): x is ApiError {
  return typeof x === "object" && x !== null && "code" in x && "status" in x;
}

export function apiError(e: ApiError): Response {
  return privateJson({ error: { code: e.code, message: e.message } }, { status: e.status });
}

export async function hashApiKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function randomChars(n: number): string {
  let out = "";
  const buf = new Uint8Array(64);
  while (out.length < n) {
    crypto.getRandomValues(buf);
    for (const b of buf) {
      // Rejection sampling: 248 = 4 * 62, so bytes >= 248 would bias the modulo.
      if (b < 248 && out.length < n) out += ALPHABET[b % 62];
    }
  }
  return out;
}

export async function generateApiKey(): Promise<{ key: string; prefix: string; hash: string }> {
  const key = KEY_PREFIX + randomChars(32);
  return { key, prefix: key.slice(0, 12), hash: await hashApiKey(key) };
}

const INVALID: ApiError = { status: 401, code: "invalid_api_key", message: "Invalid or revoked API key." };
const UNAVAILABLE: ApiError = {
  status: 503,
  code: "auth_unavailable",
  message: "Authentication is temporarily unavailable. Please retry.",
};

/** Null when the account may use the API; otherwise the error to return (unknown, suspended, or DB down). */
export async function accountGate(
  db: SupabaseClient,
  userId: string,
  context: { route: string } & Record<string, unknown>
): Promise<ApiError | null> {
  const { data: profile, error } = await db.from("profiles").select("is_blocked").eq("id", userId).maybeSingle();
  if (error) {
    reportError(error, { ...context, step: "profiles" });
    return UNAVAILABLE;
  }
  if (!profile) return INVALID;
  if (profile.is_blocked) return { status: 403, code: "account_suspended", message: "This account is suspended." };
  return null;
}

export async function authenticateApiKey(
  request: Request,
  db: SupabaseClient = createAdminClient()
): Promise<ApiAuth | ApiError> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!token) {
    return { status: 401, code: "missing_api_key", message: "Send your API key as 'Authorization: Bearer hv_live_...'." };
  }
  if (!token.startsWith(KEY_PREFIX)) return INVALID;

  // Per-IP limit before any DB work, so floods of made-up keys can't hammer Supabase.
  const ip = request.headers.get("cf-connecting-ip");
  if (ip && !(await checkRateLimit(`api-ip:${ip}`, "API_IP_RATE_LIMITER"))) {
    return { status: 429, code: "rate_limited", message: "Too many requests. Please slow down and try again." };
  }

  const { data: key, error: keyError } = await db
    .from("api_keys")
    .select("id, user_id, revoked_at, last_used_at")
    .eq("key_hash", await hashApiKey(token))
    .is("revoked_at", null)
    .maybeSingle();
  if (keyError) {
    reportError(keyError, { route: "api-key-auth", step: "api_keys" });
    return UNAVAILABLE;
  }
  if (!key || key.revoked_at) return INVALID;

  const denied = await accountGate(db, key.user_id, { route: "api-key-auth", keyId: key.id });
  if (denied) return denied;

  // At most one write a minute per key. Awaited because Workers may drop un-awaited work;
  // a failure must never fail auth.
  const lastUsed = key.last_used_at ? Date.parse(key.last_used_at) : 0;
  if (!(Date.now() - lastUsed < 60_000)) {
    try {
      await db.from("api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", key.id);
    } catch {
      // ignore
    }
  }

  return { userId: key.user_id, keyId: key.id };
}

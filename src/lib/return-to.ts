import { localePath, parsePathname } from "@/lib/i18n/utils";
import type { Locale } from "@/lib/i18n/config";

// Any fixed origin works: we only check that the value stays on whatever origin it is resolved against.
const BASE = "https://same-origin.invalid";
// Never send a visitor back to a page that would bounce them straight into login again.
const NEVER = /^\/(login|signup|auth|api)(\/|$)/;

/**
 * Where to send a visitor after login: a same-origin path with its locale prefix and query, used as-is.
 * Returns null for anything else (other hosts, `//evil.com`, `/\evil.com`, `javascript:`, auth pages).
 */
export function safeNext(raw: string | null | undefined): string | null {
  if (!raw || raw.length > 2000 || raw[0] !== "/") return null;
  let u: URL;
  try {
    u = new URL(raw, BASE);
  } catch {
    return null;
  }
  if (u.origin !== BASE) return null;
  // Dot segments collapse during parsing ("/..//evil.com" -> "//evil.com"), which a browser reads as another host.
  if (u.pathname.startsWith("//") || u.pathname.includes("\\")) return null;
  if (NEVER.test(parsePathname(u.pathname).rest)) return null;
  return u.pathname + u.search;
}

/** Login or signup URL for a locale that carries where to come back to. */
export function authHref(base: "/login" | "/signup", locale: Locale, next: string | null): string {
  const path = localePath(base, locale);
  return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}

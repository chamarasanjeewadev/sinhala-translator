import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { defaultLocale, type Locale, locales } from "@/lib/i18n/config";
import { localePath, parsePathname } from "@/lib/i18n/utils";
import { safeNext } from "@/lib/return-to";
import { recordProblem } from "@/lib/report-error";
import { clientPlatform } from "@/lib/client-platform";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  // `next` is a full same-site path with its locale prefix (from the login page); safeNext rejects anything else.
  const requestedNext = safeNext(searchParams.get("next"));

  const cookieStore = await cookies();
  const localeCookie = cookieStore.get("NEXT_LOCALE")?.value;
  const cookieLocale: Locale =
    localeCookie && locales.includes(localeCookie as Locale)
      ? (localeCookie as Locale)
      : defaultLocale;
  // The path itself says which language the visitor was in; the cookie only exists if they ever toggled it.
  const locale: Locale = requestedNext ? parsePathname(requestedNext).locale : cookieLocale;
  const next = requestedNext ?? localePath("/dashboard", locale);

  const providerError = searchParams.get("error_code") ?? searchParams.get("error");
  let failCode = providerError ?? "no_code";
  if (code) {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    failCode = error?.code ?? error?.name ?? failCode;
    if (!error) {
      const res = noStoreRedirect(`${origin}${next}`);
      const user = data.user;
      const provider = user?.app_metadata?.provider ?? "email";
      // New account = created just now (Google) or email confirmed just now.
      // Read once by <SignupTracker> to fire the GA4 sign_up event.
      if (user && (isRecent(user.created_at) || (provider === "email" && isRecent(user.email_confirmed_at)))) {
        res.cookies.set("hv_signup", provider, { path: "/", maxAge: 900, sameSite: "lax" });
      }
      return res;
    }
  }

  // A bare hit (no code, no provider error) is a bot or a stale link, not a failed sign-in.
  if (code || providerError) await recordProblem({
    source: "server",
    event: "auth_failed",
    feature: "auth",
    client: clientPlatform(request.headers.get("user-agent")),
    path: "/auth/callback",
    detail: { stage: "callback", code: failCode },
  });
  // Keep the way back, so a retry on the login page still returns to the tool.
  const retry = requestedNext ? `&next=${encodeURIComponent(requestedNext)}` : "";
  return noStoreRedirect(
    `${origin}${localePath("/login", locale)}?error=auth_failed${retry}`
  );
}

function isRecent(iso: string | undefined): boolean {
  return !!iso && Date.now() - Date.parse(iso) < 10 * 60 * 1000;
}

// The callback response carries session Set-Cookie headers — it must never
// be cached by any intermediary.
function noStoreRedirect(url: string): NextResponse {
  const res = NextResponse.redirect(url);
  res.headers.set("Cache-Control", "private, no-store, max-age=0");
  return res;
}

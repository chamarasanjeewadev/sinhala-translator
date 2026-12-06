import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { PROTECTED_ROUTES, AUTH_ROUTES } from "../constants";
import { defaultLocale, type Locale } from "../i18n/config";
import { localePath } from "../i18n/utils";
import { isOAuthAccessToken } from "./oauth-token";
import { safeNext } from "../return-to";

export async function updateSession(
  request: NextRequest,
  locale?: Locale,
  existingResponse?: NextResponse
) {
  let supabaseResponse = existingResponse ?? NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          if (!existingResponse) {
            supabaseResponse = NextResponse.next({ request });
          }
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  let {
    data: { user },
  } = await supabase.auth.getUser();

  const currentLocale = locale ?? defaultLocale;
  const pathname = request.nextUrl.pathname;

  // A session built from an OAuth-issued token (e.g. ChatGPT's) is only valid on /api/mcp, never on the website.
  if (user) {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session && isOAuthAccessToken(session.access_token)) {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
      }
      user = null;
    }
  }

  // Strip locale prefix for route matching
  let strippedPath = pathname;
  if (currentLocale !== defaultLocale) {
    if (pathname === `/${currentLocale}`) {
      strippedPath = "/";
    } else if (pathname.startsWith(`/${currentLocale}/`)) {
      strippedPath = pathname.slice(`/${currentLocale}`.length);
    }
  }

  // Redirect unauthenticated users away from protected routes
  if (
    !user &&
    PROTECTED_ROUTES.some((route) => strippedPath.startsWith(route))
  ) {
    const url = request.nextUrl.clone();
    url.pathname = localePath("/login", currentLocale);
    // Carry the page they wanted (incl. its query) so login can bring them back; other params stay off /login.
    url.search = "";
    url.searchParams.set("next", pathname + request.nextUrl.search);
    return NextResponse.redirect(url);
  }

  // Redirect authenticated users away from auth routes: back to where they were going, else the dashboard
  if (user && AUTH_ROUTES.some((route) => strippedPath.startsWith(route))) {
    const next = safeNext(request.nextUrl.searchParams.get("next"));
    const target = next ? new URL(next, request.nextUrl.origin) : null;
    if (target?.origin === request.nextUrl.origin) return NextResponse.redirect(target);
    const url = request.nextUrl.clone();
    url.pathname = localePath("/dashboard", currentLocale);
    return NextResponse.redirect(url);
  }

  // Personalized responses must never be cached by the edge, proxies, or the
  // browser cache — a cached response could be served to a different user.
  const isApi = pathname.startsWith("/api/");
  const isProtected = PROTECTED_ROUTES.some((route) =>
    strippedPath.startsWith(route)
  );
  if (isApi || isProtected || user) {
    supabaseResponse.headers.set(
      "Cache-Control",
      "private, no-store, max-age=0"
    );
    supabaseResponse.headers.set("Vary", "Cookie, Authorization");
  }

  return supabaseResponse;
}

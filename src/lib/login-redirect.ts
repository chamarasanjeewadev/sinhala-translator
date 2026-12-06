import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { defaultLocale, locales, type Locale } from "@/lib/i18n/config";
import { localePath } from "@/lib/i18n/utils";
import { authHref } from "@/lib/return-to";

/** Server-side fallback when middleware let a signed-out visitor through: login in their language, then back to `path` (locale-less). */
export async function redirectToLogin(path: string): Promise<never> {
  const header = (await headers()).get("x-locale");
  const locale: Locale = locales.includes(header as Locale) ? (header as Locale) : defaultLocale;
  return redirect(authHref("/login", locale, localePath(path, locale)));
}

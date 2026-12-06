import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { locales, type Locale } from "@/lib/i18n/config";
import { localePath } from "@/lib/i18n/utils";
import { getDictionary } from "@/lib/i18n/get-dictionary";
import { FeatureBoardView } from "@/components/feature-requests/feature-board";

type Props = { params: Promise<{ locale: string }> };

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!locales.includes(locale as Locale)) return {};
  const t = (await getDictionary(locale as Locale)).featureRequests;
  // Signed-in users' suggestions, not content for search engines.
  return { title: t.metaTitle, description: t.metaDescription, robots: { index: false, follow: true } };
}

export default async function FeatureRequestsPage({ params }: Props) {
  const { locale } = await params;
  if (!locales.includes(locale as Locale)) notFound();
  const t = (await getDictionary(locale as Locale)).featureRequests;
  const lp = (path: string) => localePath(path, locale as Locale);

  return (
    <div className="bg-transparent text-ink">
      <section className="mx-auto max-w-2xl px-4 pb-24 pt-16 sm:px-6">
        <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">{t.title}</h1>
        <p className="mb-10 mt-3 text-base leading-relaxed text-ink/65">{t.subtitle}</p>
        <FeatureBoardView labels={t} loginHref={lp("/login")} signupHref={lp("/signup")} />
      </section>
    </div>
  );
}

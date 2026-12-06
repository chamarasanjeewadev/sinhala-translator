import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ArrowRight, AudioWaveform } from "lucide-react";
import { getDictionary } from "@/lib/i18n/get-dictionary";
import { locales, type Locale } from "@/lib/i18n/config";
import { localePath, generateAlternates, t as fill } from "@/lib/i18n/utils";
import { TtsTool } from "@/components/tts-tool/tts-tool";
import { RelatedTools } from "@/components/related-tools";
import { ogImages } from "@/lib/og-image";
import { CUSTOM_VOICE_SOURCE_SECONDS, OWN_VOICE_PAUSED, TTS_CHARS_PER_CREDIT, TTS_MAX_CHARS } from "@/lib/text-to-speech";

const PATH = "/sinhala-voice-clone";
const VARS = { min: CUSTOM_VOICE_SOURCE_SECONDS.min, max: CUSTOM_VOICE_SOURCE_SECONDS.max, chars: TTS_CHARS_PER_CREDIT, maxChars: TTS_MAX_CHARS.toLocaleString("en-US") };

type Props = {
  params: Promise<{ locale: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!locales.includes(locale as Locale)) return {};
  const d = (await getDictionary(locale as Locale)).voiceClone;
  return {
    alternates: generateAlternates(locale as Locale, PATH),
    openGraph: {
      images: ogImages,
      url: locale === "en" ? `https://helavoice.lk${PATH}` : `https://helavoice.lk/${locale}${PATH}`,
    },
    title: d.metaTitle,
    description: d.metaDescription,
    keywords: [
      "sinhala voice clone",
      "voice clone sinhala",
      "sinhala ai voice",
      "clone my voice",
      "own voice text to speech",
      "සිංහල වොයිස් ක්ලෝන්",
    ],
  };
}

export default async function SinhalaVoiceClonePage({ params }: Props) {
  const { locale } = await params;
  if (!locales.includes(locale as Locale)) notFound();

  const dict = await getDictionary(locale as Locale);
  const v = dict.voiceClone;
  const lp = (path: string) => localePath(path, locale as Locale);
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://helavoice.lk";
  const faq = v.faqItems.map((item: { q: string; a: string }) => ({ q: item.q, a: fill(item.a, VARS) }));

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "HelaVoice Sinhala Voice Clone",
    url: `${siteUrl}${lp(PATH)}`,
    description: v.metaDescription,
    applicationCategory: "MultimediaApplication",
    operatingSystem: "Web",
    inLanguage: ["en", "si"],
    featureList: ["Sinhala text to speech in your own voice", "Short voice recording", "WAV download"],
  };

  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faq.map((item: { q: string; a: string }) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  };

  return (
    <div className="bg-transparent text-ink">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }} />

      <section className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 pt-16 pb-10 text-center">
        <span className="inline-flex items-center gap-2 rounded-full border border-leaf/20 bg-mint/70 px-4 py-1.5 text-xs font-semibold text-leaf">
          <AudioWaveform className="h-3.5 w-3.5" />
          {v.heroBadge}
        </span>
        <h1 className="mt-6 font-display text-4xl sm:text-5xl font-bold tracking-tight">{v.heroTitle}</h1>
        <p className="mx-auto mt-4 max-w-2xl text-base sm:text-lg text-ink/65 leading-relaxed">{v.heroSubtitle}</p>
        {OWN_VOICE_PAUSED && (
          <p role="status" className="mx-auto mt-6 max-w-2xl rounded-2xl border border-leaf/25 bg-mint/60 px-5 py-3 text-sm leading-relaxed text-ink/80">
            {v.pausedNotice}{" "}
            <Link href={lp("/feature-requests")} className="font-semibold underline underline-offset-2">{v.pausedLink}</Link>
          </p>
        )}
      </section>

      {!OWN_VOICE_PAUSED && (
      <section className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 pb-12">
        <h2 className="sr-only">{v.stepsTitle}</h2>
        <ol className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {v.steps.map((step: { title: string; body: string }, i: number) => (
            <li key={step.title} className="rounded-2xl bg-white/60 border border-ink/10 p-5">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink text-xs font-bold text-white" aria-hidden>
                {i + 1}
              </span>
              <h3 className="mt-3 text-sm font-semibold">{step.title}</h3>
              <p className="mt-1 text-sm text-ink/65 leading-relaxed">{fill(step.body, VARS)}</p>
            </li>
          ))}
        </ol>
      </section>
      )}

      <section className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 pb-6">
        <h2 className="text-center font-display text-2xl sm:text-3xl font-bold">{v.toolTitle}</h2>
        <p className="mt-2 mb-6 text-center text-sm text-ink/65">{v.toolSubtitle}</p>
        <TtsTool
          labels={dict.textToSpeech.ui}
          myVoice={dict.textToSpeech.myVoice}
          voiceStyles={dict.textToSpeech.voiceStyles}
          signupHref={lp("/signup")}
          loginHref={lp("/login")}
          pricingHref={lp("/pricing")}
          voteHref={lp("/feature-requests")}
        />
      </section>

      <section className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 pt-16">
        <h2 className="text-center font-display text-2xl sm:text-3xl font-bold mb-6">{v.usesTitle}</h2>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {v.uses.map((use: string) => (
            <li key={use} className="rounded-2xl bg-white/60 border border-ink/10 px-5 py-4 text-sm font-medium">
              {use}
            </li>
          ))}
        </ul>
      </section>

      <section className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 py-20">
        <p className="text-center text-xs font-semibold uppercase tracking-[0.2em] text-leaf/90 mb-3">{v.faqEyebrow}</p>
        <h2 className="text-center font-display text-3xl sm:text-4xl font-bold mb-12">{v.faqTitle}</h2>
        <div className="flex flex-col gap-3">
          {faq.map((item: { q: string; a: string }) => (
            <details key={item.q} className="group rounded-2xl bg-white/60 border border-ink/10 p-5 open:border-leaf/30 transition-colors">
              <summary className="cursor-pointer text-sm font-semibold list-none flex items-center justify-between gap-4">
                {item.q}
                <span className="text-ink/55 group-open:rotate-45 transition-transform text-xl leading-none shrink-0" aria-hidden>+</span>
              </summary>
              <p className="text-sm text-ink/65 leading-relaxed mt-3">{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      <RelatedTools locale={locale as Locale} copy={dict.relatedTools} labels={dict.navbar} current="voiceClone" />

      <section className="px-4 sm:px-6 lg:px-8 pb-24">
        <div className="relative mx-auto max-w-4xl overflow-hidden rounded-3xl border border-white/80 bg-gradient-pastel px-6 py-16 text-center">
          <h2 className="relative font-display text-3xl sm:text-4xl font-bold mb-3">{v.ctaTitle}</h2>
          <p className="relative text-ink/65 mb-8 max-w-xl mx-auto">{v.ctaSubtitle}</p>
          <Link
            href={lp("/sinhala-text-to-speech")}
            className="hero-primary-button relative inline-flex items-center gap-2 rounded-2xl px-7 py-3.5 text-sm font-bold text-white"
          >
            {v.ctaButton}
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </section>
    </div>
  );
}

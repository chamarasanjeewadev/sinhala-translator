import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { locales, type Locale } from "@/lib/i18n/config";
import { generateAlternates } from "@/lib/i18n/utils";
import { getDictionary } from "@/lib/i18n/get-dictionary";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { whatsappLink } from "@/lib/contact";

type Props = { params: Promise<{ locale: string }> };
type Item = { title: string; desc: string };

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!locales.includes(locale as Locale)) return {};
  const c = (await getDictionary(locale as Locale)).consultancy;
  return {
    title: `${c.metaTitle} | HelaVoice`,
    description: c.metaDescription,
    alternates: generateAlternates(locale as Locale, "/consultancy"),
  };
}

export default async function ConsultancyPage({ params }: Props) {
  const { locale } = await params;
  if (!locales.includes(locale as Locale)) notFound();
  const c = (await getDictionary(locale as Locale)).consultancy;
  const chat = whatsappLink(c.prefill);

  return (
    <div className="bg-paper">
      <section className="mx-auto max-w-4xl px-6 pb-12 pt-16 md:pt-24">
        <p className="mb-3 text-sm font-semibold text-violet-ink">{c.eyebrow}</p>
        <h1 className="mb-5 font-display text-4xl font-bold leading-tight text-ink md:text-5xl [text-wrap:balance]">{c.title}</h1>
        <p className="mb-8 max-w-2xl text-lg leading-relaxed text-muted-ink">{c.lead}</p>
        <a
          href={chat}
          target="_blank"
          rel="noopener"
          className="inline-flex items-center gap-3 rounded-full bg-[#25d366] px-6 py-3 font-semibold text-white transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          <WhatsAppIcon className="h-5 w-5" />
          {c.ctaButton}
        </a>
      </section>

      <section className="mx-auto max-w-4xl px-6 py-12">
        <h2 className="mb-6 font-display text-2xl font-bold text-ink md:text-3xl">{c.servicesTitle}</h2>
        <ul className="grid gap-4 sm:grid-cols-2">
          {(c.services as Item[]).map((s) => (
            <li key={s.title} className="rounded-2xl bg-paper-2 p-5">
              <h3 className="mb-1 text-lg font-semibold text-ink">{s.title}</h3>
              <p className="leading-relaxed text-muted-ink">{s.desc}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="mx-auto max-w-4xl px-6 py-12">
        <h2 className="mb-6 font-display text-2xl font-bold text-ink md:text-3xl">{c.stepsTitle}</h2>
        <ol className="grid gap-6 sm:grid-cols-2">
          {(c.steps as Item[]).map((s, i) => (
            <li key={s.title} className="flex gap-4">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-violet font-semibold text-on-violet" aria-hidden>{i + 1}</span>
              <span>
                <h3 className="font-semibold text-ink">{s.title}</h3>
                <p className="leading-relaxed text-muted-ink">{s.desc}</p>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section className="bg-night text-on-night">
        <div className="mx-auto max-w-4xl px-6 py-16">
          <h2 className="mb-3 font-display text-3xl font-bold">{c.ctaTitle}</h2>
          <p className="mb-8 max-w-2xl text-lg leading-relaxed text-on-night-muted">{c.ctaBody}</p>
          <a
            href={chat}
            target="_blank"
            rel="noopener"
            className="inline-flex items-center gap-3 rounded-full bg-[#25d366] px-6 py-3 font-semibold text-white transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-night"
          >
            <WhatsAppIcon className="h-5 w-5" />
            {c.ctaButton}
          </a>
        </div>
      </section>
    </div>
  );
}

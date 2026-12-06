"use client";

import { useSearchParams } from "next/navigation";
import { trackBeginCheckout, trackEvent } from "@/lib/analytics";
import { useEffect, useRef, useState } from "react";
import { CREDIT_PACKAGES } from "@/lib/constants";
import { WHATSAPP_NUMBER_DISPLAY, whatsappLink } from "@/lib/contact";
import { useDictionary } from "@/lib/i18n/dictionary-context";
import { useLocale } from "@/lib/i18n/locale-context";
import { localePath, t } from "@/lib/i18n/utils";
import { createClient } from "@/lib/supabase/client";
import { PAYHERE_ENABLED } from "@/lib/payhere-mode";
import { QR_IMAGES, QR_PAY_ENABLED } from "@/lib/qr-pay";
import { isChristmasSeason } from "@/lib/festive";
import type { CreditPackage } from "@/lib/types";
import { QrPayDialog } from "./qr-pay-dialog";
import { toast } from "sonner";
import { Check, ArrowRight } from "lucide-react";
import Link from "next/link";
import { ToolCostTable } from "@/components/tool-cost-table";
import { CHUNK_MINUTES } from "@/components/tool-catalog";
import type { User } from "@supabase/supabase-js";

export const BTN_PRIMARY =
  "inline-flex h-11 w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-ink px-3 text-sm font-semibold text-white transition-[background-color,transform] hover:bg-ink-2 active:translate-y-px disabled:opacity-60";
export const BTN_SECONDARY =
  "inline-flex h-11 w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-ink/15 bg-white px-3 text-sm font-semibold text-ink transition-[border-color,transform] hover:border-ink/35 active:translate-y-px disabled:opacity-60";
export const lkrPrice = (lkr: number) => `Rs ${lkr.toLocaleString("en-US")}`;

export function PricingContent({
  freeTier,
  freeCredits,
  maxMb,
}: {
  freeTier: boolean;
  freeCredits: number;
  /** Upload cap from app settings, so the page never repeats a stale figure. */
  maxMb: number;
}) {
  const searchParams = useSearchParams();
  const dict = useDictionary();
  const locale = useLocale();
  const d = dict.pricing;
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [authLoaded, setAuthLoaded] = useState(false);
  const autoTriggered = useRef(false);
  // $ → Stripe, Rs → bank QR and/or PayHere. Only offered when one of them is on.
  const [currency, setCurrency] = useState<"usd" | "lkr">("usd");
  const [qrPkg, setQrPkg] = useState<CreditPackage | null>(null);
  // Set after mount: the server's date could differ from the visitor's and break hydration.
  const [festive, setFestive] = useState(false);
  useEffect(() => {
    if (QR_PAY_ENABLED) setFestive(isChristmasSeason(new Date()));
  }, []);
  useEffect(() => {
    if (!PAYHERE_ENABLED && !QR_PAY_ENABLED) return;
    let saved: string | null = null;
    try {
      saved = localStorage.getItem("hv_currency");
    } catch {}
    const inLk = locale === "si" || Intl.DateTimeFormat().resolvedOptions().timeZone === "Asia/Colombo";
    setCurrency(saved === "usd" || saved === "lkr" ? saved : inLk ? "lkr" : "usd");
  }, [locale]);
  const chooseCurrency = (c: "usd" | "lkr") => {
    setCurrency(c);
    try {
      localStorage.setItem("hv_currency", c); // survives signup, so ?buy= picks the same checkout
    } catch {}
  };
  // Also survives signup: a signed-out buyer who chose card over the QR gets the card checkout back.
  const setCardChoice = (card: boolean) => {
    try {
      if (card) localStorage.setItem("hv_pay", "card");
      else localStorage.removeItem("hv_pay");
    } catch {}
  };

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => {
      setUser(data.user);
      setAuthLoaded(true);
    });
  }, []);

  const stripeErrors = dict.stripeErrors as Record<string, string> | undefined;

  const stripeErrorText = (errorKey?: string, errorCode?: string, fallback?: string) => {
    const message = (errorKey && stripeErrors?.[errorKey]) || fallback;
    if (!message) return null;
    const codeNote =
      errorCode && stripeErrors?.errorCode
        ? ` (${stripeErrors.errorCode.replace("{code}", errorCode)})`
        : "";
    return `${message}${codeNote}`;
  };

  // Auto-trigger checkout when returning from auth with ?buy=<packageId>
  useEffect(() => {
    const buy = searchParams.get("buy");
    if (buy && authLoaded && user && !autoTriggered.current) {
      autoTriggered.current = true;
      startCheckout(buy);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoaded, user]);

  // After a failed or cancelled card checkout, point the buyer at rupee payment.
  const [cardFailed, setCardFailed] = useState(false);
  useEffect(() => {
    if (cardFailed) document.getElementById("pay-lkr")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [cardFailed]);

  useEffect(() => {
    if (searchParams.get("payment") !== "cancelled") return;
    setCardFailed(true);
    const sessionId = searchParams.get("session_id");
    if (!sessionId) {
      trackEvent("checkout_cancelled", { reason: "unknown" });
      toast.info(d.paymentCancelled);
      return;
    }
    // Ask Stripe why the payment didn't complete — a declined card deserves
    // a clear reason, not just "cancelled".
    let stale = false;
    fetch(`/api/stripe/session-status?session_id=${encodeURIComponent(sessionId)}`)
      .then(
        (res) =>
          res.json() as Promise<{ errorKey?: string; errorCode?: string; message?: string }>
      )
      .then((data) => {
        if (stale) return;
        // reason = Stripe decline key (e.g. do_not_honor) or "abandoned"
        trackEvent("checkout_cancelled", {
          reason: data.errorKey ?? "abandoned",
          error_code: data.errorCode,
        });
        const message = stripeErrorText(data.errorKey, data.errorCode, data.message);
        if (data.errorKey && message) {
          toast.error(message, { duration: 12000 });
        } else {
          toast.info(d.paymentCancelled);
        }
      })
      .catch(() => {
        if (!stale) toast.info(d.paymentCancelled);
      });
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, d.paymentCancelled]);

  const handleBuy = async (packageId: string) => {
    if (!user) {
      window.location.href = localePath("/signup", locale) + `?package=${packageId}`;
      return;
    }
    setLoadingId(packageId);
    trackBeginCheckout(packageId);
    try {
      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packageId, locale }),
      });
      const data: { url?: string; error?: string; errorKey?: string; errorCode?: string } =
        await res.json();
      if (data.url) {
        window.location.href = data.url;
      } else {
        toast.error(
          stripeErrorText(data.errorKey, data.errorCode, data.error) || d.checkoutError,
          { duration: 12000 }
        );
      }
    } catch {
      toast.error(d.genericError);
    } finally {
      setLoadingId(null);
    }
  };

  const openQr = (pkg: CreditPackage) => {
    if (!user) {
      chooseCurrency("lkr"); // so the buyer comes back from signup in rupees, whatever their timezone
      setCardChoice(false);
      return handleBuy(pkg.id); // signup first, then ?buy= reopens this
    }
    trackEvent("qr_pay_open", { package_id: pkg.id });
    setQrPkg(pkg);
  };
  const qrFor = (pkg?: CreditPackage) => QR_PAY_ENABLED && !!pkg?.priceLkr && !!QR_IMAGES[pkg.id];

  const startCheckout = (packageId: string) => {
    const pkg = CREDIT_PACKAGES.find((p) => p.id === packageId);
    if (currency === "lkr" && user && pkg?.priceLkr) {
      let card = false;
      try {
        card = localStorage.getItem("hv_pay") === "card";
      } catch {}
      setCardChoice(false);
      if (qrFor(pkg) && !(card && PAYHERE_ENABLED)) return openQr(pkg!);
      if (PAYHERE_ENABLED) return handlePayhere(packageId);
    }
    return handleBuy(packageId);
  };

  // PayHere checks the Referer, so post a real form from this page instead of redirecting.
  const handlePayhere = async (packageId: string) => {
    setLoadingId(packageId);
    trackEvent("payhere_checkout", { package_id: packageId });
    try {
      const res = await fetch("/api/payhere/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packageId, locale }),
      });
      const data: { action?: string; fields?: Record<string, string>; error?: string } = await res.json();
      if (!data.action || !data.fields) {
        toast.error(data.error || d.checkoutError, { duration: 12000 });
        setLoadingId(null);
        return;
      }
      const form = document.createElement("form");
      form.method = "POST";
      form.action = data.action;
      for (const [name, value] of Object.entries(data.fields)) {
        const input = document.createElement("input");
        input.type = "hidden";
        input.name = name;
        input.value = value;
        form.appendChild(input);
      }
      document.body.appendChild(form);
      form.submit(); // keep the spinner: the page is navigating away
    } catch {
      toast.error(d.genericError);
      setLoadingId(null);
    }
  };

  const l = dict.landing;
  const fill = (s: string, vars: Record<string, string | number>) => t(s, vars);
  const faq = [
    { q: d.faqCreditsQ, a: fill(d.faqCreditsA, { chunkMin: CHUNK_MINUTES }) },
    { q: d.faqExpireQ, a: d.faqExpireA },
    freeTier ? { q: d.faqCardQ, a: fill(d.faqCardA, { count: freeCredits }) } : { q: d.faqSubQ, a: d.faqSubA },
  ];
  const facts = [l.creditsNeverExpire, l.allTools, fill(l.upToMb, { mb: maxMb }), l.allAudioFormats];

  return (
    <div className="text-ink">
      <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
        {/* ── Header ──────────────────────────────────────────────────── */}
        <div className="mb-10 max-w-2xl">
          <h1 className="hv-enter font-display text-[clamp(2.2rem,4.6vw,3.5rem)] font-bold leading-[1.05] tracking-[-0.02em]">
            {d.h1}
          </h1>
          <p className="hv-enter mt-4 text-lg leading-relaxed text-ink/70" style={{ ["--d" as string]: ".06s" }}>
            {currency === "lkr" ? d.leadLkr : d.lead}
          </p>
          {(PAYHERE_ENABLED || QR_PAY_ENABLED) && (
            <div role="group" aria-label={d.currencyLabel} className="hv-enter mt-6 inline-flex rounded-lg border border-ink/15 bg-white p-1 text-sm font-semibold">
              {(["lkr", "usd"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={currency === c}
                  onClick={() => chooseCurrency(c)}
                  className={`rounded-md px-4 py-2 transition-colors ${currency === c ? "bg-ink text-white" : "text-ink/70 hover:text-ink"}`}
                >
                  {c === "lkr" ? d.currencyLkr : d.currencyUsd}
                </button>
              ))}
            </div>
          )}
        </div>

        {festive && (
          <p className="hv-enter mb-4 rounded-xl border border-ember/20 bg-[linear-gradient(90deg,color-mix(in_oklab,var(--color-ember)_8%,white),var(--color-mint))] px-4 py-3 text-center text-[15px] font-semibold">
            {d.christmasBand}
          </p>
        )}

        {/* ── Packs ───────────────────────────────────────────────────── */}
        <div className="hv-enter grid gap-4 sm:grid-cols-2 lg:grid-cols-3" style={{ ["--d" as string]: ".12s" }}>
          {freeTier && (
            <div className="flex flex-col rounded-2xl border border-ink/10 bg-paper p-6">
              <p className="text-sm font-semibold text-ink/65">{l.freeCardTitle}</p>
              <p className="mt-3 font-display text-4xl font-bold">{freeCredits}</p>
              <p className="text-sm text-ink/65">{l.credits}</p>
              <p className="mt-4 text-sm font-semibold">{currency === "lkr" ? "Rs 0" : "$0"}</p>
              <p className="text-sm text-ink/60">{l.freeCardNote}</p>
              <span className="min-h-6 flex-1" />
              <Link href={localePath("/signup", locale)} className={BTN_SECONDARY}>
                {l.startFree}
              </Link>
            </div>
          )}

          {CREDIT_PACKAGES.map((pkg) => {
            const isLoading = loadingId === pkg.id;
            const lkr = currency === "lkr" && !!pkg.priceLkr;
            const qr = lkr && qrFor(pkg);
            return (
              <div
                key={pkg.id}
                role="group"
                aria-label={pkg.name}
                className={`flex flex-col rounded-2xl bg-white p-6 ${pkg.popular ? "border-2 border-ink" : "border border-ink/10"}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-ink/65">{pkg.name}</p>
                  {pkg.popular && (
                    <span className="rounded-md bg-ink px-2 py-1 text-[11px] font-semibold leading-none text-white">{d.mostPopular}</span>
                  )}
                </div>
                <p className="mt-3 font-display text-4xl font-bold">{pkg.credits}</p>
                <p className="text-sm text-ink/65">{l.credits}</p>
                <p className="mt-4 text-sm font-semibold">
                  {lkr ? lkrPrice(pkg.priceLkr!) : pkg.priceDisplay}{" "}
                  <span className="font-normal text-ink/55">· {d.oneTime}</span>
                </p>
                <p className="text-sm text-ink/60">
                  {lkr
                    ? fill(d.perCreditPriceLkr, { price: (pkg.priceLkr! / pkg.credits).toFixed(2) })
                    : fill(l.perCreditPrice, { price: (pkg.price / 100 / pkg.credits).toFixed(2) })}
                </p>
                <span className="min-h-6 flex-1" />
                {qr ? (
                  <>
                    <button
                      type="button"
                      onClick={() => openQr(pkg)}
                      disabled={!authLoaded}
                      aria-label={fill(d.qrTitle, { price: lkrPrice(pkg.priceLkr!) })}
                      className={pkg.popular ? BTN_PRIMARY : BTN_SECONDARY}
                    >
                      {d.qrScanPay}
                      {festive && <span aria-hidden="true">🎄</span>}
                    </button>
                    {PAYHERE_ENABLED && (
                      <button
                        type="button"
                        onClick={() => {
                          if (user) return handlePayhere(pkg.id);
                          setCardChoice(true);
                          handleBuy(pkg.id);
                        }}
                        disabled={isLoading || !authLoaded}
                        className="mt-2 self-center rounded px-2 py-1 text-sm font-medium text-ink/65 underline underline-offset-4 hover:text-ink disabled:opacity-60"
                      >
                        {isLoading ? d.redirecting : d.qrOrCard}
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => startCheckout(pkg.id)}
                    disabled={isLoading || !authLoaded}
                    className={pkg.popular ? BTN_PRIMARY : BTN_SECONDARY}
                  >
                    {isLoading ? d.redirecting : fill(l.buyPack, { count: pkg.credits })}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <ul className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink/65">
          {[...facts, ...(currency === "usd" ? [d.promo] : [])].map((x: string) => (
            <li key={x} className="flex items-center gap-2">
              <Check className="h-4 w-4 text-leaf" />
              {x.charAt(0).toUpperCase() + x.slice(1)}
            </li>
          ))}
        </ul>

        {/* ── Pay in rupees (manual bank transfer via WhatsApp) ─────────── */}
        <div
          id="pay-lkr"
          className={`mt-8 flex flex-col gap-4 rounded-2xl p-6 sm:flex-row sm:items-center sm:justify-between ${cardFailed ? "border-2 border-ink bg-mint" : "border border-ink/10 bg-paper"}`}
        >
          <div className="max-w-2xl">
            <p className="font-semibold">{d.lkrTitle}</p>
            <p className="mt-1 text-sm leading-relaxed text-ink/70">{d.lkrBody}</p>
          </div>
          <a
            // The buyer types their email: putting it in the URL would leak it to analytics.
            href={whatsappLink(d.lkrPrefill)}
            target="_blank"
            rel="noopener"
            onClick={() => trackEvent("lkr_payment_click", { card_failed: cardFailed })}
            className="inline-flex h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-ink px-5 text-sm font-semibold text-white transition-[background-color,transform] hover:bg-ink-2 active:translate-y-px"
          >
            {d.lkrButton}
          </a>
        </div>

        {qrPkg && (
          <QrPayDialog
            key={qrPkg.id}
            pkg={qrPkg}
            open
            onOpenChange={(o) => !o && setQrPkg(null)}
            onDone={(status) => trackEvent("qr_pay_claim", { package_id: qrPkg.id, status })}
            festive={festive}
          />
        )}

        {/* ── Which tools are free and which use credits ───────────────── */}
        <section id="tools" className="mt-20 scroll-mt-20">
          <h2 className="font-display text-[clamp(1.6rem,3vw,2.25rem)] font-bold leading-[1.1] tracking-tight">{d.toolsTitle}</h2>
          <p className="mb-8 mt-3 max-w-2xl text-lg text-ink/70">{d.toolsLead}</p>
          <ToolCostTable
            locale={locale}
            nav={dict.navbar}
            translateNote={l.toolsTranslateNote}
            siEnLabel={l.toolsSiEn}
          />
        </section>

        {/* ── Questions ───────────────────────────────────────────────── */}
        <section className="mt-20 grid gap-10 lg:grid-cols-[1fr_2fr]">
          <h2 className="font-display text-[clamp(1.6rem,3vw,2.25rem)] font-bold leading-[1.1] tracking-tight">{d.faqTitle}</h2>
          <dl className="divide-y divide-ink/10 border-y border-ink/10">
            {faq.map(({ q, a }) => (
              <div key={q} className="py-5">
                <dt className="font-semibold">{q}</dt>
                <dd className="mt-1.5 text-[15px] leading-relaxed text-ink/70">{a}</dd>
              </div>
            ))}
          </dl>
        </section>

        {/* ── Contact + start ─────────────────────────────────────────── */}
        <div className="mt-16 flex flex-col gap-6 rounded-2xl bg-ink p-8 text-white sm:p-10 lg:flex-row lg:items-center lg:justify-between">
          <p className="max-w-xl text-white/75">
            {d.contactLead}{" "}
            <a href="mailto:hi@helavoice.lk" className="font-semibold text-white underline underline-offset-4">
              hi@helavoice.lk
            </a>{" "}
            {d.contactOr}{" "}
            <a href={whatsappLink()} target="_blank" rel="noopener" className="whitespace-nowrap font-semibold text-white underline underline-offset-4">
              {WHATSAPP_NUMBER_DISPLAY}
            </a>
          </p>
          <Link
            href={localePath("/signup", locale)}
            className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-lg bg-white px-6 text-[15px] font-semibold text-ink transition-[background-color,transform] hover:bg-mint active:translate-y-px"
          >
            {freeTier ? fill(d.startFreeCount, { count: freeCredits }) : d.startPaid}
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </div>
  );
}

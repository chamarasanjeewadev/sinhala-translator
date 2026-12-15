"use client";

import { useEffect, useState } from "react";
import { LocaleLink } from "@/components/locale-link";
import { PricingBuyButton } from "@/components/pricing-buy-button";
import { QrPayDialog } from "@/components/qr-pay-dialog";
import { trackEvent } from "@/lib/analytics";
import { isChristmasSeason } from "@/lib/festive";
import { useDictionary } from "@/lib/i18n/dictionary-context";
import { useLocale } from "@/lib/i18n/locale-context";
import { t } from "@/lib/i18n/utils";
import { QR_PAY_ENABLED, lkrPrice, packFor, prefersRupees } from "@/lib/qr-pay";
import type { CreditPackage } from "@/lib/types";

/** The smallest pack that covers `need` credits, priced the way this visitor pays (rupee QR or USD card). */
export function usePaywallPack(need = 1) {
  const locale = useLocale();
  const [rupees, setRupees] = useState(false); // set after mount: the server can't know the visitor's timezone
  useEffect(() => setRupees(QR_PAY_ENABLED && prefersRupees(locale)), [locale]);
  const pack = packFor(need);
  const qr = rupees && !!pack.priceLkr;
  return { pack, qr, price: qr ? lkrPrice(pack.priceLkr!) : pack.priceDisplay };
}

/** Buy buttons for an out-of-credits prompt: bank QR first and card second in Sri Lanka, card elsewhere. */
export function PaywallBuy({
  need,
  className,
  onPaid,
  keepPage = false,
}: {
  need?: number;
  /** Classes of the main button, so it matches the tool around it. */
  className: string;
  /** Runs when the buyer closes the QR dialog after credits were added; with keepPage also whenever they return here. */
  onPaid: () => void;
  /** Open card checkout and prices in a new tab, so a picked file isn't lost. */
  keepPage?: boolean;
}) {
  const dict = useDictionary();
  const { pack, qr, price } = usePaywallPack(need);
  // The pack is fixed while the dialog is open, even if the balance (and so `need`) changes meanwhile.
  const [openPack, setOpenPack] = useState<CreditPackage | null>(null);
  const [granted, setGranted] = useState(false);
  // Card checkout ran in another tab, or a bigger QR pack was approved later: let the caller re-read the balance.
  useEffect(() => {
    if (!keepPage || openPack) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      onPaid();
      clearTimeout(timer);
      timer = setTimeout(onPaid, 5000); // Stripe's webhook can land a few seconds after the buyer is back
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [keepPage, onPaid, openPack]);
  const label = t(dict.dashboard.buyStarter, { credits: pack.credits, price });
  const link = "font-semibold text-ink underline underline-offset-4 hover:text-ink/70";

  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      {qr ? (
        <>
          <button
            type="button"
            onClick={() => {
              trackEvent("qr_pay_open", { package_id: pack.id });
              setOpenPack(pack);
            }}
            className={className}
          >
            {label}
          </button>
          <PricingBuyButton packageId={pack.id} label={dict.pricing.qrOrCard} className={link} newTab={keepPage} />
        </>
      ) : (
        <PricingBuyButton packageId={pack.id} label={label} className={className} newTab={keepPage} />
      )}
      <LocaleLink href="/pricing" target={keepPage ? "_blank" : undefined} className={link}>
        {dict.dashboard.seeAllPrices}
      </LocaleLink>
      {keepPage && <p className="w-full text-ink/70">{dict.dashboard.keepPageOpen}</p>}
      {openPack && (
        <QrPayDialog
          pkg={openPack}
          open
          onOpenChange={(o) => {
            if (o) return;
            setOpenPack(null);
            if (granted) onPaid();
          }}
          onDone={(status) => {
            trackEvent("qr_pay_claim", { package_id: openPack.id, status });
            setGranted(status === "granted");
          }}
          festive={isChristmasSeason(new Date())}
        />
      )}
    </div>
  );
}

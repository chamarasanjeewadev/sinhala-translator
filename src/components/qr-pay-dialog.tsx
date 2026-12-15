"use client";

import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useDictionary } from "@/lib/i18n/dictionary-context";
import { t } from "@/lib/i18n/utils";
import { QR_IMAGES, lkrPrice } from "@/lib/qr-pay";
import type { CreditPackage } from "@/lib/types";

export const BTN_PRIMARY =
  "inline-flex h-11 w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-ink px-3 text-sm font-semibold text-white transition-[background-color,transform] hover:bg-ink-2 active:translate-y-px disabled:opacity-60";
export const BTN_SECONDARY =
  "inline-flex h-11 w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-ink/15 bg-white px-3 text-sm font-semibold text-ink transition-[border-color,transform] hover:border-ink/35 active:translate-y-px disabled:opacity-60";

// Every key the claim route can return; anything else (or no JSON at all) shows qrError.
const KEYS = ["qrGranted", "qrPending", "qrDuplicate", "qrUnchecked", "qrBlocked", "qrBadReference", "qrSignIn", "qrTooMany", "qrError"];

// Soft snowflakes behind the QR card in the Christmas season (ember and leaf-green at low alpha).
const SNOW = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='56' height='56'><g fill='none' stroke-width='1.4' stroke-linecap='round'><path stroke='rgba(200,40,70,.22)' d='M14 6v16M7 10l14 8M7 18l14-8'/><path stroke='rgba(22,130,80,.22)' d='M42 34v16M35 38l14 8M35 46l14-8'/></g></svg>`
)}")`;

/** "**bold**" → <strong>, for the Herath line. */
const bold = (s: string) => s.split("**").map((part, i) => (i % 2 ? <strong key={i} className="font-semibold text-ink">{part}</strong> : part));

export function QrPayDialog({
  pkg,
  open,
  onOpenChange,
  onDone,
  festive = false,
}: {
  pkg: CreditPackage;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: (status: "granted" | "pending") => void;
  festive?: boolean;
}) {
  const d = useDictionary().pricing;
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [resultKey, setResultKey] = useState<string | null>(null);
  const price = lkrPrice(pkg.priceLkr!);
  const src = QR_IMAGES[pkg.id];
  const done = resultKey === "qrGranted" || resultKey === "qrPending";
  const contentRef = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  // On a phone the result sits below the fold of the scrolling dialog.
  useEffect(() => {
    if (resultKey) resultRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [resultKey]);
  const [titleBefore, titleAfter] = d.qrTitle.split("{price}");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Only an empty field stops here: the server checks the format and tells the owner what was typed.
    if (!reference.trim()) return setResultKey("qrBadReference");
    setBusy(true);
    setResultKey(null);
    let key = "qrError";
    try {
      const res = await fetch("/api/qr-pay/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packageId: pkg.id, reference }),
      });
      const data = (await res.json().catch(() => null)) as { status?: string; key?: string } | null;
      if (data?.key && KEYS.includes(data.key)) key = data.key;
      if (data?.status === "granted" || data?.status === "pending") {
        if (data.status === "granted") window.dispatchEvent(new Event("hv:credits-changed")); // navbar re-fetches the balance
        onDone(data.status);
      }
    } catch {
      // network error: qrError
    }
    setResultKey(key);
    setBusy(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={contentRef}
        // Focus the dialog, not the input: a phone keyboard would cover the QR.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          contentRef.current?.focus();
        }}
        className="max-h-[calc(100dvh-1.5rem)] gap-0 overflow-y-auto bg-sheet p-4 text-ink sm:max-w-md sm:p-6">
        <DialogHeader className="pr-6 text-left">
          <DialogTitle className="font-display text-xl font-bold">
            {titleBefore}
            <span className="whitespace-nowrap">{price}</span>
            {titleAfter}
          </DialogTitle>
        </DialogHeader>

        <div
          className="-mx-4 mt-4 px-4 py-4 sm:-mx-6 sm:px-6"
          style={festive ? { backgroundImage: SNOW, backgroundColor: "var(--color-cream)" } : undefined}
        >
          <div
            className={`mx-auto w-fit rounded-2xl bg-white p-2 ${festive ? "shadow-[0_0_0_3px_rgba(200,40,70,.28),0_0_0_7px_rgba(22,130,80,.22)]" : "ring-1 ring-ink/10"}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- the bank app reads this PNG as-is */}
            <img src={src} alt={t(d.qrAlt, { price })} width={280} height={280} className="block h-[280px] w-[280px] max-w-none" />
          </div>
        </div>

        <DialogDescription className="mt-4 text-sm leading-relaxed text-ink/75">{d.qrAnyBank}</DialogDescription>
        <p className="mt-2 text-sm leading-relaxed text-ink/75">{bold(d.qrHerath)}</p>

        {/* Phones can't scan their own screen: save the image, then pick it in the bank app. */}
        <div className="mt-4 sm:hidden">
          <a href={src} download={`helavoice-${src.slice("/pay-qr/".length, -".png".length)}-qr.png`} className={BTN_SECONDARY}>
            {d.qrSave}
          </a>
          <p className="mt-2 text-xs leading-relaxed text-ink/65">{d.qrSaveHelp}</p>
        </div>

        <form onSubmit={submit} className="mt-5 border-t border-ink/10 pt-4">
          <label htmlFor="qr-ref" className="text-sm font-semibold">
            {d.qrRefLabel}
          </label>
          <input
            id="qr-ref"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            disabled={busy || done}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={40}
            className="mt-1.5 h-11 w-full rounded-lg border border-ink/20 bg-white px-3 font-mono text-base tracking-wide outline-none focus-visible:border-violet focus-visible:ring-2 focus-visible:ring-violet/30 disabled:opacity-60"
          />
          <button type="submit" disabled={busy || done} className={`${BTN_PRIMARY} mt-3`}>
            {d.qrSubmit}
          </button>
          <div ref={resultRef} role="status" aria-live="polite">
            {resultKey && (
              <p
                className={`mt-3 rounded-lg px-3 py-2.5 text-sm leading-relaxed ${done ? "bg-mint text-ink" : "bg-ember/10 text-ember"}`}
              >
                {t(d[resultKey], { credits: pkg.credits })}
              </p>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

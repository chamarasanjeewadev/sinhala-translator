// Pay by bank QR (LankaQR). Client-safe: the pricing dialog and the claim route both use it.

import { CREDIT_PACKAGES } from "./constants";
import type { CreditPackage } from "./types";

// "on" shows "Scan & pay" and opens /api/qr-pay/*; anything else hides it and the route 404s.
// next.config.ts inlines it at BUILD time like NEXT_PUBLIC_PAYHERE_MODE, so switching it means a rebuild.
export const QR_PAY_ENABLED = process.env.NEXT_PUBLIC_QR_PAY === "on";

// Fixed-amount QRs: the rupee amount is baked into each PNG, so a priceLkr change needs a new QR.
export const QR_IMAGES: Record<string, string> = {
  pack_mini: "/pay-qr/rs500.png",
  pack_10: "/pay-qr/rs1700.png",
  pack_50: "/pay-qr/rs6700.png",
  pack_100: "/pay-qr/rs10000.png",
  pack_150: "/pay-qr/rs16650.png",
};

// Small packs are credited at once (the owner checks the bank afterwards); bigger ones wait for approval.
export const INSTANT_QR_PACKS: ReadonlySet<string> = new Set(["pack_mini", "pack_10"]);

/** Bank reference as stored: trimmed, upper-cased, no spaces. Null when it can't be one. */
export function normalizeReference(raw: string): string | null {
  const ref = raw.trim().toUpperCase().replace(/\s+/g, "");
  return /^[A-Z0-9/-]{6,30}$/.test(ref) ? ref : null;
}

/** HTTP code and pricing.qr* dictionary key for a claim_qr_payment result. */
export function claimOutcome(rpc: { success: boolean; status?: string; error_code?: string }): {
  http: number;
  key: string;
} {
  switch (rpc.success ? `ok:${rpc.status}` : `fail:${rpc.error_code}`) {
    case "ok:granted":
      return { http: 200, key: "qrGranted" };
    case "ok:pending":
      return { http: 202, key: "qrPending" };
    case "fail:duplicate_reference":
      return { http: 409, key: "qrDuplicate" };
    case "fail:unchecked_claim":
      return { http: 409, key: "qrUnchecked" };
    case "fail:blocked":
      return { http: 403, key: "qrBlocked" };
    default:
      return { http: 500, key: "qrError" };
  }
}

export const lkrPrice = (lkr: number) => `Rs ${lkr.toLocaleString("en-US")}`;

/** Smallest pack with at least `need` credits; the biggest one when none is enough. */
export function packFor(need: number): CreditPackage {
  const bySize = [...CREDIT_PACKAGES].sort((a, b) => a.credits - b.credits);
  return bySize.find((p) => p.credits >= need) ?? bySize[bySize.length - 1];
}

/** Browser only. The currency picked on /pricing wins; otherwise Sinhala pages and Sri Lankan clocks get rupees. */
export function prefersRupees(locale: string): boolean {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem("hv_currency");
  } catch {}
  if (saved === "usd" || saved === "lkr") return saved === "lkr";
  return locale === "si" || Intl.DateTimeFormat().resolvedOptions().timeZone === "Asia/Colombo";
}

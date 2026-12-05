import { createHash, timingSafeEqual } from "node:crypto";

import { PAYHERE_ENABLED, PAYHERE_MODE } from "./payhere-mode";

// PayHere hosted checkout (LKR cards), https://support.payhere.lk/api-&-mobile-sdk/checkout-api
export { PAYHERE_ENABLED, PAYHERE_MODE };

export const PAYHERE_CHECKOUT_URL =
  PAYHERE_MODE === "live"
    ? "https://www.payhere.lk/pay/checkout" // must include www (PH-0022 otherwise)
    : "https://sandbox.payhere.lk/pay/checkout";

// WebCrypto has no MD5; node:crypto has it under nodejs_compat (wrangler.jsonc).
const md5 = (s: string) => createHash("md5").update(s).digest("hex").toUpperCase();

/** PayHere wants the amount as "1500.00" in both the form and the hash. */
export const lkrAmount = (rupees: number) => rupees.toFixed(2);

export function checkoutHash(
  merchantId: string,
  orderId: string,
  amount: string,
  currency: string,
  secret: string
) {
  return md5(merchantId + orderId + amount + currency + md5(secret));
}

/** Checks md5sig on a notify_url callback. Fields are the raw form strings. */
export function verifyNotify(f: Record<string, string>, merchantId: string, secret: string) {
  const expected = md5(
    `${f.merchant_id}${f.order_id}${f.payhere_amount}${f.payhere_currency}${f.status_code}${md5(secret)}`
  );
  const got = Buffer.from((f.md5sig ?? "").toUpperCase());
  return (
    f.merchant_id === merchantId &&
    got.length === expected.length && // byte length: timingSafeEqual throws on a mismatch
    timingSafeEqual(got, Buffer.from(expected))
  );
}

// md5sig signs order_id but not custom_1/custom_2, so the order id itself
// carries who bought which pack: <packageId>-<userId>-<8 hex>.
const ORDER_RE =
  /^(pack_\d+)-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-[0-9a-f]{8}$/;

export const makeOrderId = (packageId: string, userId: string) =>
  `${packageId}-${userId}-${crypto.randomUUID().slice(0, 8)}`;

export function parseOrderId(orderId: string) {
  const m = ORDER_RE.exec(orderId);
  return m ? { packageId: m[1], userId: m[2] } : null;
}

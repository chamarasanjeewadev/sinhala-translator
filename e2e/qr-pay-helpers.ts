import type { Page } from "@playwright/test";
import { en } from "./helpers";

// Shared by the QR-pay specs (qr-pay-on on :3112, qr-pay-only on :3113).
const p = en.pricing;

export const scanPay = (page: Page, price: string) =>
  page.getByRole("button", { name: p.qrTitle.replace("{price}", price), exact: true });
export const rupees = (page: Page) =>
  page.getByRole("group", { name: p.currencyLabel }).getByRole("button", { name: p.currencyLkr }).click();
export const dollars = (page: Page) =>
  page.getByRole("group", { name: p.currencyLabel }).getByRole("button", { name: p.currencyUsd }).click();
// Card checkouts must never start from a QR flow.
export async function blockCardCheckouts(page: Page) {
  const hits: string[] = [];
  await page.route(/\/api\/(stripe|payhere)\/checkout/, (r) => {
    hits.push(r.request().url());
    return r.abort();
  });
  return hits;
}

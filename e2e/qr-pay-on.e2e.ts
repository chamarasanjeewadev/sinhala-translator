import type { Page } from "@playwright/test";
import { test, expect, en, json, signedInOnly } from "./helpers";

// Scan & pay with NEXT_PUBLIC_QR_PAY=on: runs on the :3112 server (PayHere sandbox on too; see
// playwright.config.ts). /api/qr-pay/claim is always stubbed, so the database is never touched.

const p = en.pricing;
const scanPay = (page: Page, price: string) =>
  page.getByRole("button", { name: p.qrTitle.replace("{price}", price), exact: true });
const rupees = (page: Page) =>
  page.getByRole("group", { name: p.currencyLabel }).getByRole("button", { name: p.currencyLkr }).click();
const dollars = (page: Page) =>
  page.getByRole("group", { name: p.currencyLabel }).getByRole("button", { name: p.currencyUsd }).click();
// Herath is bold in the dialog, so match the line by its plain text.
const HERATH = "Your bank app will show the name Herath. That's us (HelaVoice).";

// Card checkouts must never start from a QR flow.
async function blockCardCheckouts(page: Page) {
  const hits: string[] = [];
  await page.route(/\/api\/(stripe|payhere)\/checkout/, (r) => {
    hits.push(r.request().url());
    return r.abort();
  });
  return hits;
}

test.describe("outside Sri Lanka", () => {
  test.use({ timezoneId: "UTC" });

  test("dollars view has no Scan & pay", async ({ page }) => {
    await page.goto("/pricing");
    await expect(page.getByRole("button", { name: en.landing.buyPack.replace("{count}", "60") })).toBeEnabled();
    await dollars(page);
    await expect(page.getByRole("button", { name: new RegExp(`^${p.qrScanPay}`) })).toHaveCount(0);
  });

  test("signed out: Scan & pay goes to signup with the pack", async ({ page }) => {
    await page.goto("/pricing");
    await rupees(page);
    await expect(scanPay(page, "Rs 1,700")).toBeEnabled();
    await scanPay(page, "Rs 1,700").click();
    await expect(page).toHaveURL(/\/signup\?package=pack_10$/);
  });
});

test.describe("signed in", () => {
  signedInOnly();
  test.use({ timezoneId: "Asia/Colombo" });

  test("Scan & pay opens the QR dialog, a claim shows its result", async ({ page, expectNoConsoleErrors }) => {
    const cards = await blockCardCheckouts(page);
    let body: unknown;
    await page.route("**/api/qr-pay/claim", (r) => {
      body = r.request().postDataJSON();
      return json(r, { status: "granted", key: "qrGranted" });
    });
    await page.goto("/pricing");
    await expect(scanPay(page, "Rs 1,700")).toBeEnabled();
    await scanPay(page, "Rs 1,700").click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Scan & pay · Rs 1,700" })).toBeVisible();
    const qr = dialog.locator('img[src="/pay-qr/rs1700.png"]');
    await expect(qr).toBeVisible();
    await expect(qr).toHaveAttribute("alt", "QR code to pay Rs 1,700 to HelaVoice");
    // Layout width: boundingBox would catch the dialog mid zoom-in.
    expect(await qr.evaluate((el) => (el as HTMLElement).offsetWidth)).toBeGreaterThanOrEqual(280);
    await expect(dialog.getByText(HERATH)).toBeVisible();
    await expect(dialog.getByText(p.qrAnyBank)).toBeVisible();
    // Shown on phones only, so assert the link itself rather than its visibility.
    await expect(dialog.locator('a[href="/pay-qr/rs1700.png"][download]')).toHaveAttribute(
      "download",
      "helavoice-rs1700-qr.png"
    );

    await dialog.getByLabel(p.qrRefLabel).fill(" ab 123456 ");
    await dialog.getByRole("button", { name: p.qrSubmit }).click();
    await expect(dialog.getByText(p.qrGranted.replace("{credits}", "60"))).toBeVisible();
    expect(body).toEqual({ packageId: "pack_10", reference: "AB123456" });
    expect(cards).toEqual([]);
    expectNoConsoleErrors();
  });

  test("a used reference shows qrDuplicate; a bad one never reaches the server", async ({ page }) => {
    let calls = 0;
    await page.route("**/api/qr-pay/claim", (r) => {
      calls++;
      return json(r, { key: "qrDuplicate" }, 409);
    });
    await page.goto("/pricing");
    await scanPay(page, "Rs 500").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(p.qrRefLabel).fill("12");
    await dialog.getByRole("button", { name: p.qrSubmit }).click();
    await expect(dialog.getByText(p.qrBadReference)).toBeVisible();
    expect(calls).toBe(0);
    await dialog.getByLabel(p.qrRefLabel).fill("FT2612051234");
    await dialog.getByRole("button", { name: p.qrSubmit }).click();
    await expect(dialog.getByText(p.qrDuplicate)).toBeVisible();
    expect(calls).toBe(1);
  });

  test("a broken response shows qrError", async ({ page }) => {
    await page.route("**/api/qr-pay/claim", (r) => r.fulfill({ status: 502, body: "<html>bad gateway</html>" }));
    await page.goto("/pricing");
    await scanPay(page, "Rs 500").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(p.qrRefLabel).fill("FT2612051234");
    await dialog.getByRole("button", { name: p.qrSubmit }).click();
    await expect(dialog.getByText(p.qrError)).toBeVisible();
  });

  test.describe("on a 375 px phone", () => {
    test.use({ viewport: { width: 375, height: 812 } });

    test("the QR keeps 280 px and Save QR shows", async ({ page }) => {
      await page.goto("/pricing");
      await scanPay(page, "Rs 1,700").click();
      const dialog = page.getByRole("dialog");
      const qr = dialog.locator('img[src="/pay-qr/rs1700.png"]');
      await expect(qr).toBeVisible();
      expect(await qr.evaluate((el) => (el as HTMLElement).offsetWidth)).toBeGreaterThanOrEqual(280);
      await expect(dialog.getByRole("link", { name: p.qrSave })).toBeVisible();
      await expect(dialog.getByText(p.qrSaveHelp)).toBeVisible();
      // Nothing in the dialog is wider than the screen.
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    });
  });

  test("PayHere stays as the 'or pay by card' option", async ({ page }) => {
    await page.goto("/pricing");
    await expect(scanPay(page, "Rs 1,700")).toBeEnabled();
    await expect(page.getByRole("button", { name: p.qrOrCard })).toHaveCount(5);
  });

  // The signup hop: AuthForm sends the buyer to /pricing?buy=<id> (no locale), and the saved
  // currency decides the checkout. A UTC browser proves it's the saved choice, not the time zone.
  test.describe("after signup", () => {
    test.use({ timezoneId: "UTC" });

    test("?buy= in rupees opens the dialog, not a card checkout", async ({ page }) => {
      const cards = await blockCardCheckouts(page);
      await page.addInitScript(() => localStorage.setItem("hv_currency", "lkr"));
      await page.goto("/pricing?buy=pack_10");
      await expect(page.getByRole("dialog").locator('img[src="/pay-qr/rs1700.png"]')).toBeVisible();
      expect(cards).toEqual([]);
    });
  });
});

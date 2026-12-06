import { test, expect, en, signedInOnly } from "./helpers";
import { blockCardCheckouts, rupees, scanPay } from "./qr-pay-helpers";

// QR pay on, PayHere off (the likely launch setup): runs on the :3113 server (playwright.config.ts).
const p = en.pricing;
const PRICES = ["Rs 500", "Rs 1,700", "Rs 6,700", "Rs 10,000", "Rs 16,650"];

signedInOnly();
test.use({ timezoneId: "UTC" }); // dollars by default, so the switch is what gets us to rupees

test("rupees show only Scan & pay, and it opens the right QR", async ({ page, expectNoConsoleErrors }) => {
  const cards = await blockCardCheckouts(page);
  await page.goto("/pricing");
  await expect(page.getByRole("group", { name: p.currencyLabel })).toBeVisible();
  await rupees(page);
  for (const price of PRICES) await expect(scanPay(page, price)).toBeEnabled();
  await expect(page.getByRole("button", { name: en.landing.buyPack.replace("{count}", "60") })).toHaveCount(0);
  await expect(page.getByRole("button", { name: p.qrOrCard })).toHaveCount(0);

  await scanPay(page, "Rs 6,700").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Scan & pay · Rs 6,700" })).toBeVisible();
  await expect(dialog.locator('img[src="/pay-qr/rs6700.png"]')).toBeVisible();
  expect(cards).toEqual([]);
  expectNoConsoleErrors();
});

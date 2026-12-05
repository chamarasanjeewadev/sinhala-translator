import si from "../src/lib/i18n/dictionaries/si.json";
import { test, expect, en, json, signedInOnly } from "./helpers";

// PayHere with the flag off: :3100 runs with NEXT_PUBLIC_PAYHERE_MODE=off (playwright.config.ts),
// so /pricing and checkout must look and work exactly as live does today.
// Sri Lanka time is the strongest pull towards rupees, so with the flag off it must change nothing.
test.use({ timezoneId: "Asia/Colombo" });

for (const [path, dict] of [
  ["/pricing", en],
  ["/si/pricing", si],
] as const) {
  test(`${path}: dollars only, no currency switch`, async ({ page, expectNoConsoleErrors }) => {
    await page.goto(path);
    // Buy enabled = hydrated and the effects ran, so a switch or rupee prices would be up by now.
    await expect(page.getByRole("button", { name: dict.landing.buyPack.replace("{count}", "60") })).toBeEnabled();
    await expect(page.getByRole("group", { name: dict.pricing.currencyLabel })).toHaveCount(0);
    await expect(page.getByText(dict.pricing.lead)).toBeVisible();
    await expect(page.getByText(/^\$5 · /)).toBeVisible();
    await expect(page.getByText("$0", { exact: true })).toBeVisible();
    await expect(page.getByText(/\bRs [\d,]+/)).toHaveCount(0);
    await expect(page.getByText(dict.pricing.promo)).toBeVisible();
    // QR pay is off here too (NEXT_PUBLIC_QR_PAY=off): no Scan & pay, no Christmas band.
    await expect(page.getByRole("button", { name: new RegExp(`^${dict.pricing.qrScanPay}`) })).toHaveCount(0);
    await expect(page.getByText(dict.pricing.christmasBand)).toHaveCount(0);
    expectNoConsoleErrors();
  });
}

test("QR pay claim route 404s", async ({ request }) => {
  const res = await request.post("/api/qr-pay/claim", { data: { packageId: "pack_10", reference: "FT2612051234" } });
  expect(res.status()).toBe(404);
});

test("PayHere routes 404, before any auth check", async ({ request }) => {
  const checkout = await request.post("/api/payhere/checkout", { data: { packageId: "pack_10" } });
  expect(checkout.status()).toBe(404);
  const notify = await request.post("/api/payhere/notify", { form: { merchant_id: "1000001", status_code: "2" } });
  expect(notify.status()).toBe(404);
});

test.describe("signed in", () => {
  signedInOnly();

  test("Buy goes to Stripe", async ({ page }) => {
    let payhere = false;
    await page.route("**/api/payhere/**", (r) => {
      payhere = true;
      return r.abort();
    });
    // Stub our Stripe route too: landing on Stripe's URL is the assertion, no session needed.
    await page.route("**/api/stripe/checkout", (r) => json(r, { url: "https://checkout.stripe.com/c/pay/e2e" }));
    await page.route("https://checkout.stripe.com/**", (r) =>
      r.fulfill({ contentType: "text/html", body: "<title>stripe stub</title>e2e" })
    );
    await page.goto("/pricing");
    const buy = page.getByRole("button", { name: en.landing.buyPack.replace("{count}", "60") });
    await expect(buy).toBeEnabled();
    const stripe = page.waitForRequest("**/api/stripe/checkout");
    await buy.click();
    expect((await stripe).postDataJSON()).toMatchObject({ packageId: "pack_10" });
    await expect(page).toHaveURL(/^https:\/\/checkout\.stripe\.com\//);
    expect(payhere).toBe(false);
  });
});

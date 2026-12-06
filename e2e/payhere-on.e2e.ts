import { createHash } from "node:crypto";
import type { APIRequestContext, Page } from "@playwright/test";
import si from "../src/lib/i18n/dictionaries/si.json";
import { test, expect, en, json, signedInOnly } from "./helpers";
import { PAYHERE_E2E } from "./payhere-env";

// PayHere with the flag on: runs only on the :3112 server (sandbox mode, fake merchant; see
// playwright.config.ts). PayHere itself is never called: its checkout page is intercepted
// and this spec signs its own notifies with the fake secret.

const p = en.pricing;
const md5 = (s: string) => createHash("md5").update(s).digest("hex").toUpperCase();
const ORDER_ID = /^pack_10-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[0-9a-f]{8}$/;
const buy60 = (page: Page) => page.getByRole("button", { name: en.landing.buyPack.replace("{count}", "60") });
// The default currency is set in an effect after hydration, so these retry until it lands.
const expectCurrency = (page: Page, label: string) =>
  expect(
    page.getByRole("group", { name: p.currencyLabel }).getByRole("button", { name: label })
  ).toHaveAttribute("aria-pressed", "true");
const pick = (page: Page, label: string) =>
  page.getByRole("group", { name: p.currencyLabel }).getByRole("button", { name: label }).click();

async function expectRupees(page: Page) {
  await expect(page.getByText(p.leadLkr)).toBeVisible();
  await expect(page.getByText(/^Rs 1,700 · /)).toBeVisible();
  await expect(page.getByText("Rs 0", { exact: true })).toBeVisible();
  await expect(page.getByText(p.perCreditPriceLkr.replace("{price}", (1700 / 60).toFixed(2)))).toBeVisible();
  await expect(page.getByText(/^\$5 · /)).toHaveCount(0);
  await expect(page.getByText(p.promo)).toHaveCount(0); // promo codes are a Stripe feature
}

async function expectDollars(page: Page) {
  await expect(page.getByText(p.lead)).toBeVisible();
  await expect(page.getByText(/^\$5 · /)).toBeVisible();
  await expect(page.getByText("$0", { exact: true })).toBeVisible();
  await expect(page.getByText(/\bRs [\d,]+/)).toHaveCount(0);
  await expect(page.getByText(p.promo)).toBeVisible();
}

test.describe("outside Sri Lanka", () => {
  test.use({ timezoneId: "UTC" });

  test("shows the switch, dollars by default, rupees on request", async ({ page, expectNoConsoleErrors }) => {
    await page.goto("/pricing");
    await expect(buy60(page)).toBeEnabled();
    await expectCurrency(page, p.currencyUsd);
    await expectDollars(page);
    await pick(page, p.currencyLkr);
    await expectCurrency(page, p.currencyLkr);
    await expectRupees(page);
    expectNoConsoleErrors();
  });

  test("/si defaults to rupees", async ({ page }) => {
    await page.goto("/si/pricing");
    await expect(
      page.getByRole("group", { name: si.pricing.currencyLabel }).getByRole("button", { name: si.pricing.currencyLkr })
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(/^Rs 1,700 · /)).toBeVisible();
  });
});

test.describe("in Sri Lanka time", () => {
  test.use({ timezoneId: "Asia/Colombo" });

  test("defaults to rupees, and a dollar choice survives a reload", async ({ page, expectNoConsoleErrors }) => {
    await page.goto("/pricing");
    await expectCurrency(page, p.currencyLkr);
    await expectRupees(page);
    await pick(page, p.currencyUsd);
    await expectDollars(page);
    await page.reload();
    await expect(buy60(page)).toBeEnabled();
    await expectCurrency(page, p.currencyUsd); // the saved choice beats the time-zone default
    await expectDollars(page);
    expectNoConsoleErrors();
  });

  test.describe("signed in", () => {
    signedInOnly();

    test("Buy in rupees posts the signed form to PayHere", async ({ page }) => {
      let stripe = false;
      await page.route("**/api/stripe/checkout", (r) => {
        stripe = true;
        return r.abort();
      });
      let form: Record<string, string> = {};
      // Any payhere.lk host, so even a misconfigured live mode never posts for real.
      await page.route(/^https:\/\/([a-z]+\.)?payhere\.lk\//, (r) => {
        form = Object.fromEntries(new URLSearchParams(r.request().postData() ?? ""));
        return r.fulfill({ contentType: "text/html", body: "<title>payhere stub</title>e2e" });
      });
      await page.goto("/pricing");
      await expectCurrency(page, p.currencyLkr);
      // QR pay is on here too, so PayHere is the "or pay by card" option under Scan & pay.
      const card = page.getByRole("group", { name: "Starter" }).getByRole("button", { name: p.qrOrCard });
      await expect(card).toBeEnabled();
      await card.click();
      await expect(page).toHaveURL("https://sandbox.payhere.lk/pay/checkout");

      const url = PAYHERE_E2E.url;
      expect(form).toMatchObject({
        merchant_id: PAYHERE_E2E.merchantId,
        currency: "LKR",
        amount: "1700.00",
        return_url: `${url}/dashboard?payment=success`,
        cancel_url: `${url}/pricing?payment=cancelled`,
        notify_url: `${url}/api/payhere/notify`,
      });
      expect(form.order_id).toMatch(ORDER_ID);
      expect(form.hash).toBe(
        md5(PAYHERE_E2E.merchantId + form.order_id + "1700.00" + "LKR" + md5(PAYHERE_E2E.secret))
      );
      expect(stripe).toBe(false);
    });

    test("Buy in dollars still goes to Stripe", async ({ page }) => {
      let payhere = false;
      await page.route("**/api/payhere/**", (r) => {
        payhere = true;
        return r.abort();
      });
      await page.route("**/api/stripe/checkout", (r) => json(r, { url: "https://checkout.stripe.com/c/pay/e2e" }));
      await page.route("https://checkout.stripe.com/**", (r) =>
        r.fulfill({ contentType: "text/html", body: "<title>stripe stub</title>e2e" })
      );
      await page.goto("/pricing");
      await expectCurrency(page, p.currencyLkr);
      await pick(page, p.currencyUsd);
      await expect(buy60(page)).toBeEnabled();
      await buy60(page).click();
      await expect(page).toHaveURL(/^https:\/\/checkout\.stripe\.com\//);
      expect(payhere).toBe(false);
    });

    // Serial: both read the same balance, so one's +60 must not land inside the other's check.
    test.describe("notify", () => {
      test.describe.configure({ mode: "serial" });

      async function signedNotify(api: APIRequestContext) {
        const res = await api.post("/api/payhere/checkout", { data: { packageId: "pack_10", locale: "en" } });
        expect(res.status()).toBe(200);
        const { fields } = await res.json();
        const paid = {
          merchant_id: fields.merchant_id,
          order_id: fields.order_id,
          payment_id: "e2e",
          payhere_amount: "1700.00",
          payhere_currency: "LKR",
          status_code: "2",
          method: "TEST",
        };
        const md5sig = md5(
          paid.merchant_id + paid.order_id + paid.payhere_amount + paid.payhere_currency + paid.status_code +
            md5(PAYHERE_E2E.secret)
        );
        return { paid, md5sig };
      }
      const balance = async (api: APIRequestContext) =>
        (await (await api.get("/api/credits")).json()).credits as number;

      test("notify: a forged signature is rejected and credits nothing", async ({ page }) => {
        const api = page.request;
        const { paid } = await signedNotify(api);
        const before = await balance(api);
        const r = await api.post("/api/payhere/notify", { form: { ...paid, md5sig: "0".repeat(32) } });
        expect(r.status()).toBe(400);
        expect(await balance(api)).toBe(before);
      });

      // Opt-in (E2E_PAYHERE_CREDIT=1): it credits the e2e test account on the live Supabase for
      // real, +60 credits and one 'purchase' credit_transactions row per run (admin "credits
      // sold" counts it). Sandbox mode, so no purchases row and no owner alert.
      test("notify: a signed notify credits once, a replay adds nothing", async ({ page }) => {
        test.skip(!process.env.E2E_PAYHERE_CREDIT, "Writes credits to the live DB: set E2E_PAYHERE_CREDIT=1");
        const api = page.request;
        const { paid, md5sig } = await signedNotify(api);
        const before = await balance(api);
        await test.step("signed: credits the pack", async () => {
          const r = await api.post("/api/payhere/notify", { form: { ...paid, md5sig } });
          expect(r.status()).toBe(200);
          expect(await balance(api)).toBe(before + 60);
        });
        await test.step("replay: adds nothing", async () => {
          const r = await api.post("/api/payhere/notify", { form: { ...paid, md5sig } });
          expect(r.status()).toBe(200);
          expect(await balance(api)).toBe(before + 60);
        });
      });
    });
  });
});

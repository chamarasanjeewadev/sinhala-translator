import { test, expect, en, json, blockPaidApis, signedInOnly, silentWav } from "./helpers";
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

// The out-of-credits prompts offer the rupee QR first. Everything that bills or writes is stubbed.
test.describe("paywalls in Sri Lanka", () => {
  test.use({ timezoneId: "Asia/Colombo" });
  const d = en.dashboard;
  const buy = (credits: number, price: string) => d.buyStarter.replace("{credits}", String(credits)).replace("{price}", price);

  test("a long recording runs as far as the credits reach, then continues after a QR payment", async ({ page }) => {
    const cards = await blockCardCheckouts(page);
    await blockPaidApis(page);
    let balance = 2;
    const events: string[] = [];
    const chunks: number[] = [];
    const saves: { text: string; isPartial: boolean; creditsUsed: number; transcriptionId?: string }[] = [];
    await page.route("**/api/events", (r) => {
      events.push(r.request().postDataJSON().event);
      return json(r, { ok: true });
    });
    await page.route("**/api/credits", (r) => json(r, { credits: balance }));
    await page.route("**/api/transcribe/analyze", (r) =>
      json(r, { durationSeconds: 510, requiredCredits: 5, currentCredits: balance, canProceed: false })
    );
    await page.route("**/api/transcribe/chunk", (r) => {
      const { chunkIndex } = r.request().postDataJSON();
      chunks.push(chunkIndex);
      return json(r, { text: `part${chunkIndex}`, creditsRemaining: --balance, chunkIndex });
    });
    await page.route("**/api/transcribe/save", (r) => {
      saves.push(r.request().postDataJSON());
      if (saves.length === 2) return json(r, { error: "Failed to save transcription" }, 500);
      return json(r, { transcriptionId: "e2e-0000" });
    });
    await page.route(/\/api\/transcriptions(\?|$)/, (r) => json(r, { transcriptions: [] }));
    await page.route("**/api/qr-pay/claim", (r) => {
      balance += 15;
      return json(r, { status: "granted", key: "qrGranted" });
    });
    await page.addInitScript(() => {
      const orig = Storage.prototype.getItem;
      Storage.prototype.getItem = function (k: string) {
        return k.startsWith("hv_tour_v1:") ? "1" : orig.call(this, k);
      };
    });

    await page.goto("/dashboard");
    await page.getByRole("tab", { name: d.upload }).click();
    await page
      .locator('input[type="file"]')
      .setInputFiles({ name: "long.wav", mimeType: "audio/wav", buffer: silentWav(510, 8000) });
    await expect(page.getByText(d.creditsCoverFirst.replace("{minutes}", "4"))).toBeVisible();
    await expect(page.getByRole("button", { name: buy(15, "Rs 500") })).toBeVisible();
    await page.screenshot({ path: "test-results/paywall-ready.png" });

    await page.getByRole("button", { name: d.transcribeFirst.replace("{minutes}", "4") }).click();
    await expect(page.getByRole("heading", { name: d.partialTitle.replace("{done}", "4").replace("{total}", "9") })).toBeVisible();
    expect(chunks).toEqual([0, 1]);
    expect(saves).toMatchObject([{ text: "part0 part1", isPartial: true, creditsUsed: 2 }]);
    await expect(page.getByRole("button", { name: d.continueTranscription })).toHaveCount(0); // 0 credits left
    await page.screenshot({ path: "test-results/paywall-partial.png" });

    await page.getByRole("button", { name: buy(15, "Rs 500") }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.locator('img[src="/pay-qr/rs500.png"]')).toBeVisible();
    await dialog.getByLabel(p.qrRefLabel).fill("E2E123456");
    await dialog.getByRole("button", { name: p.qrSubmit }).click();
    await expect(dialog.getByText(p.qrGranted.replace("{credits}", "15"))).toBeVisible();
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: d.continueTranscription }).click();
    // The save fails once: trying again saves the same text without transcribing (and billing) it again.
    await expect(page.getByText(d.saveFailedKept)).toBeVisible();
    await page.getByRole("button", { name: d.saveAgain }).click();
    await expect.poll(() => saves.length).toBe(3);
    expect(chunks).toEqual([0, 1, 2, 3, 4]); // nothing transcribed or billed twice
    expect(saves[2]).toMatchObject({
      text: "part0 part1 part2 part3 part4",
      isPartial: false,
      creditsUsed: 5,
      transcriptionId: "e2e-0000",
    });
    expect(events).toContain("qr_pay_open");
    expect(cards).toEqual([]);
  });

  test("text to speech: the prompt sells the Mini pack by QR, card second", async ({ page }) => {
    await blockPaidApis(page);
    await page.route("**/api/events", (r) => json(r, { ok: true }));
    await page.route("**/api/text-to-speech", (r) =>
      r.request().method() === "GET"
        ? json(r, { signedIn: true, freeCharsLeft: 0, credits: 0, customVoice: false, canCreateVoice: false, voicePaused: true })
        : json(r, { code: "INSUFFICIENT_CREDITS" }, 402)
    );
    await page.goto("/sinhala-text-to-speech");
    const l = en.textToSpeech.ui;
    await page.getByPlaceholder(l.placeholder).fill("ආයුබෝවන්");
    await page.getByRole("button", { name: l.generate, exact: true }).click();
    await expect(page.getByRole("button", { name: p.qrOrCard })).toBeVisible();
    await page.screenshot({ path: "test-results/paywall-tts.png" });
    await page.getByRole("button", { name: buy(15, "Rs 500") }).click();
    await expect(page.getByRole("dialog").locator('img[src="/pay-qr/rs500.png"]')).toBeVisible();
  });
});

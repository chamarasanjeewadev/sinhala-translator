import { test, expect, en, json, blockPaidApis, fixture, silentWav, openExportMenu } from "./helpers";

// The free tools on public pages. Provider calls are stubbed with page.route, so these
// cost nothing and need no account; the tools learn "signed in" from their status API.

const tts = en.textToSpeech;
const my = tts.myVoice;

test.beforeEach(async ({ page }) => {
  await blockPaidApis(page);
});

test.describe("Sinhala text to speech", () => {
  const signedInStatus = { signedIn: true, freeCharsLeft: 700, credits: 5, customVoice: false, canCreateVoice: false, voicePaused: false };

  test("signed out: Generate opens the sign-up gate, no API call", async ({ page }) => {
    await page.goto("/sinhala-text-to-speech");
    await expect(page.getByRole("link", { name: my.pausedVote })).toBeVisible(); // status loaded (own voice is paused for everyone)
    await page.getByPlaceholder(tts.ui.placeholder).fill("ආයුබෝවන්");
    await page.getByRole("button", { name: tts.ui.generate }).click();
    await expect(page.getByRole("alert").getByText(tts.ui.loginTitle)).toBeVisible();
  });

  test("signed in: generates audio (stubbed) and shows the player", async ({ page }) => {
    await page.route("**/api/text-to-speech", (route) =>
      route.request().method() === "GET"
        ? json(route, signedInStatus)
        : route.fulfill({
            status: 200,
            contentType: "audio/wav",
            headers: { "X-Tts-Credits-Charged": "0", "X-Credits-Remaining": "5", "X-Tts-Free-Chars-Left": "692" },
            body: silentWav(),
          })
    );
    await page.goto("/sinhala-text-to-speech");
    await page.getByPlaceholder(tts.ui.placeholder).fill("ආයුබෝවන්");
    const req = page.waitForRequest((r) => r.url().endsWith("/api/text-to-speech") && r.method() === "POST");
    await page.getByRole("button", { name: tts.ui.generate }).click();
    expect((await req).postDataJSON()).toMatchObject({ text: "ආයුබෝවන්" });
    await expect(page.getByText(tts.ui.resultFree)).toBeVisible();
    await expect(page.getByRole("link", { name: tts.ui.download }).or(page.getByRole("button", { name: tts.ui.download }))).toBeVisible();
  });

  test("Singlish typing converts in the TTS editor", async ({ page }) => {
    await page.goto("/sinhala-text-to-speech");
    const box = page.getByPlaceholder(tts.ui.placeholder);
    await box.click();
    const toggle = page.getByRole("switch").first();
    if ((await toggle.getAttribute("aria-checked")) !== "true") await toggle.click();
    await box.click();
    await page.keyboard.type("mama ");
    await expect(box).toHaveValue("මම ");
  });

  test("own voice: paused shows the vote link and no create button", async ({ page }) => {
    await page.route("**/api/text-to-speech", (route) => json(route, { ...signedInStatus, voicePaused: true }));
    await page.goto("/sinhala-text-to-speech");
    await expect(page.getByText(my.paused)).toBeVisible();
    await expect(page.getByRole("link", { name: my.pausedVote })).toHaveAttribute("href", "/feature-requests");
    await expect(page.getByRole("button", { name: my.create })).toHaveCount(0);
  });

  test("own voice: not unlocked before a purchase", async ({ page }) => {
    await page.route("**/api/text-to-speech", (route) => json(route, signedInStatus));
    await page.goto("/sinhala-text-to-speech");
    await expect(page.getByText(my.notAllowed)).toBeVisible();
    await expect(page.getByRole("button", { name: my.create })).toHaveCount(0);
  });

  test("own voice: record, create (stubbed), use and delete", async ({ page }) => {
    test.setTimeout(120_000); // two real-time recordings (10 s + 3 s minimum)
    let status = { ...signedInStatus, canCreateVoice: true };
    await page.route("**/api/text-to-speech", (route) => json(route, status));
    let created: FormData | null = null;
    await page.route("**/api/text-to-speech/voice", async (route) => {
      if (route.request().method() === "POST") {
        created = new FormData(); // body is multipart; just record that it arrived
        status = { ...status, customVoice: true };
        return json(route, { ok: true });
      }
      status = { ...status, customVoice: false };
      return json(route, { ok: true }); // DELETE
    });

    await page.goto("/sinhala-text-to-speech");
    await page.getByRole("button", { name: my.create }).click();
    await expect(page.getByText(my.passage)).toBeVisible();

    const recordButtons = page.getByRole("button", { name: my.record, exact: true });
    // Step 1: the Sinhala passage (min 10 s) from Chromium's fake microphone.
    await recordButtons.first().click();
    const stop = page.getByRole("button", { name: new RegExp(`^${my.stop}`) });
    await expect(stop).toBeVisible();
    await page.waitForTimeout(10_800);
    await stop.click();
    await expect(page.getByRole("button", { name: my.recordAgain })).toBeVisible({ timeout: 20_000 });
    // Step 2: the consent sentence (min 3 s).
    await page.getByRole("button", { name: my.record, exact: true }).click();
    await expect(stop).toBeVisible();
    await page.waitForTimeout(3_800);
    await stop.click();
    await expect(page.getByRole("button", { name: my.recordAgain })).toHaveCount(2, { timeout: 20_000 });

    const save = page.getByRole("button", { name: my.save });
    await expect(save).toBeDisabled(); // consent box not ticked yet
    await page.getByLabel(my.agree).check();
    await save.click();
    await expect(page.getByText(my.created)).toBeVisible();
    expect(created).not.toBeNull();

    // The new voice card is shown and selected.
    const card = page.getByRole("radio", { name: new RegExp(my.card) });
    await expect(card).toHaveAttribute("aria-checked", "true");

    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: my.remove }).click();
    await expect(page.getByText(my.removed)).toBeVisible();
    await expect(card).toHaveCount(0);
  });
});

test.describe("English ↔ Sinhala translator", () => {
  test("translates text (stubbed)", async ({ page }) => {
    await page.route("**/api/translate-text", (route) => json(route, { translation: "ආයුබෝවන්" }));
    await page.goto("/english-to-sinhala");
    await page.locator("#translator-source").fill("Hello");
    const req = page.waitForRequest((r) => r.url().endsWith("/api/translate-text"));
    await page.getByRole("button", { name: en.translatorTool.ui.translate, exact: true }).click();
    expect((await req).postDataJSON()).toMatchObject({ text: "Hello" });
    await expect(page.getByText("ආයුබෝවන්").first()).toBeVisible();
  });

  test("Sinhala → English page loads with the swap control", async ({ page }) => {
    await page.goto("/sinhala-to-english");
    await expect(page.getByRole("button", { name: en.translatorTool.ui.swap })).toBeVisible();
    await expect(page.locator("#translator-source")).toBeVisible();
  });
});

test.describe("Sinhala scan to text", () => {
  const scan = en.scanToText.ui;

  test("signed out: Extract opens the sign-up gate", async ({ page }) => {
    await page.goto("/sinhala-scan-to-text");
    await page.locator('input[type="file"]').setInputFiles(fixture("page.png"));
    await page.getByRole("button", { name: scan.extract }).click();
    await expect(page.getByText(scan.loginTitle)).toBeVisible();
  });

  test("signed in: extracts a page (stubbed)", async ({ page }) => {
    await page.route("**/api/scan-to-text", (route) =>
      route.request().method() === "GET"
        ? json(route, { signedIn: true, freePagesLeft: 3, credits: 5 })
        : json(route, { text: "ආයුබෝවන් ලෝකය", freePagesLeft: 2, charged: 0, creditsRemaining: 5 })
    );
    await page.goto("/sinhala-scan-to-text");
    await page.locator('input[type="file"]').setInputFiles(fixture("page.png"));
    await page.getByRole("button", { name: scan.extract }).click();
    await expect(page.getByText(scan.doneFree)).toBeVisible();
    await expect(page.locator("textarea").first()).toHaveValue(/ආයුබෝවන් ලෝකය/);
  });
});

test.describe("Singlish to Sinhala typing + export", () => {
  const s = en.singlishTool.ui;

  test("types Singlish as Sinhala", async ({ page }) => {
    await page.goto("/singlish-to-sinhala");
    const box = page.getByPlaceholder(s.placeholder);
    await box.click();
    await page.keyboard.type("mama gedhara ");
    await expect(box).toHaveValue("මම ගෙදර ");
  });

  test("exports Word, text and Markdown files, and PDF via print", async ({ page }) => {
    await page.goto("/singlish-to-sinhala");
    const box = page.getByPlaceholder(s.placeholder);
    await box.click();
    await page.keyboard.type("mama ");
    await expect(box).toHaveValue("මම ");

    for (const [label, ext] of [
      [s.exportWord, ".docx"],
      [s.exportText, ".txt"],
      [s.exportMarkdown, ".md"],
    ] as const) {
      await openExportMenu(page, page.getByRole("button", { name: s.download }));
      const dl = page.waitForEvent("download");
      await page.getByRole("menuitem", { name: label }).click();
      expect((await dl).suggestedFilename()).toMatch(new RegExp(`\\${ext}$`));
    }

    // PDF goes through the browser's print engine in a hidden iframe (headless print is a no-op).
    await openExportMenu(page, page.getByRole("button", { name: s.download }));
    await page.getByRole("menuitem", { name: s.exportPdf }).click();
    await expect(page.locator('iframe[aria-hidden="true"]')).toHaveCount(1);
    await expect(page.getByRole("menu")).toHaveCount(0, { timeout: 10_000 }); // closes on success
  });
});

test("QR code generator downloads a PNG", async ({ page }) => {
  await page.goto("/qr-code-generator");
  await page.getByPlaceholder(en.qrGenerator.content.urlPlaceholder).fill("https://helavoice.lk/e2e");
  const png = page.getByRole("button", { name: "PNG", exact: true });
  await expect(png).toBeEnabled();
  const dl = page.waitForEvent("download");
  await png.click();
  expect((await dl).suggestedFilename()).toBe("helavoice-qr.png");
});

test("pricing Buy while signed out goes to sign-up with the pack", async ({ page }) => {
  await page.goto("/pricing");
  const buy = page.getByRole("button", { name: en.landing.buyPack.replace("{count}", "60") });
  await expect(buy).toBeEnabled(); // enabled once auth state has loaded
  await buy.click();
  await expect(page).toHaveURL(/\/signup\?package=pack_10$/);
});

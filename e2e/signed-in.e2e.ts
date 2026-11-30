import type { Page } from "@playwright/test";
import { test, expect, en, json, blockPaidApis, fixture, signedInOnly, openExportMenu } from "./helpers";

// Signed-in flows with the E2E test account (skips without creds). Paid provider calls
// and writes to transcriptions are stubbed. Real side effects, all on the test account:
// - one subtitle_projects row per run (soft-deleted in `finally`);
// - /api/stripe/checkout creates an unpaid Checkout session (expires on its own) and, on
//   the very first run, a Stripe customer saved to the test profile. Nothing is charged.

signedInOnly();

const d = en.dashboard;
const TEXT = "ආයුබෝවන් මෙය පරීක්ෂණයකි";
const fakeTranscription = (id: string, english: string | null = null) => ({
  id,
  user_id: "e2e",
  title: "E2E sample",
  transcription_text: TEXT,
  english_translation: english,
  audio_duration_seconds: 2,
  credits_used: 1,
  is_partial: false,
  has_timestamps: false,
  is_conversation: false,
  is_deleted: false,
  deleted_at: null,
  created_at: new Date().toISOString(),
});

async function openDashboard(page: Page) {
  // Mark the onboarding tour as seen for every user id so it never covers the page.
  await page.addInitScript(() => {
    const orig = Storage.prototype.getItem;
    Storage.prototype.getItem = function (k: string) {
      return k.startsWith("hv_tour_v1:") ? "1" : orig.call(this, k);
    };
  });
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { level: 1, name: d.transcribeTitle })).toBeVisible();
}

/** Stub the whole transcribe pipeline + the list/translate endpoints it touches. */
async function stubTranscribe(page: Page) {
  const id = "e2e-0000";
  let english: string | null = null;
  await blockPaidApis(page);
  await page.route("**/api/transcribe/analyze", (r) =>
    json(r, { durationSeconds: 2, requiredCredits: 1, currentCredits: 5, canProceed: true })
  );
  await page.route("**/api/transcribe/chunk", (r) => json(r, { text: TEXT, creditsRemaining: 4, chunkIndex: 0 }));
  await page.route("**/api/transcribe/save", (r) => json(r, { transcriptionId: id }));
  await page.route("**/api/translate", (r) => {
    english = "Hello, this is a test";
    return json(r, { translation: english, creditsUsed: 1, creditsRemaining: 3 });
  });
  // GET list → our fake row; PATCH/DELETE never reach the real table.
  await page.route(/\/api\/transcriptions(\?|$)/, (r) =>
    r.request().method() === "GET"
      ? json(r, { transcriptions: [fakeTranscription(id, english)] })
      : json(r, { success: true })
  );
  await page.route("**/api/feedback", (r) => json(r, { success: true }));
}

test("dashboard shows credits matching the API", async ({ page }) => {
  await openDashboard(page);
  const shown = page.locator('[data-tour="credits"]');
  await expect(shown).toContainText(d.creditsLabel);
  const api = await page.request.get("/api/credits");
  expect(api.status()).toBe(200);
  await expect(shown).toContainText(String((await api.json()).credits));
});

test("upload → transcribe → edit with Singlish → translate → export (stubbed)", async ({ page }) => {
  test.setTimeout(120_000);
  await stubTranscribe(page);
  await openDashboard(page);

  await page.getByRole("tab", { name: d.upload }).click();
  await page.locator('input[type="file"]').setInputFiles(fixture("tone.wav"));
  await page.getByRole("button", { name: d.confirmTranscription }).click();

  // The editor opens on the fresh transcription. Scope to its panel: the list row
  // behind it has its own Translate / Download buttons.
  const editor = page.locator("div.rounded-3xl").filter({ has: page.getByRole("heading", { name: d.editTitle }) });
  await expect(editor).toBeVisible({ timeout: 30_000 });
  const sinhala = editor.getByRole("textbox", { name: d.sinhala, exact: true });
  await expect(sinhala).toHaveValue(TEXT);

  // Singlish typing in the editor (switch is named by its on/off label).
  const singlish = editor.getByRole("switch", { name: new RegExp(`${d.singlishOn}|${d.singlishOff}`) });
  if ((await singlish.getAttribute("aria-checked")) !== "true") await singlish.click();
  await sinhala.fill("");
  await sinhala.click();
  await page.keyboard.type("mama ");
  await expect(sinhala).toHaveValue("මම ");

  // Translate (confirm modal → stubbed API → English pane filled).
  await editor.getByRole("button", { name: d.translate, exact: true }).click();
  const confirm = page.locator("div.rounded-3xl").filter({ has: page.getByRole("heading", { name: d.translateConfirmTitle }) });
  await confirm.getByRole("button", { name: d.translate, exact: true }).click();
  await expect(editor.getByRole("textbox", { name: d.english, exact: true })).toHaveValue("Hello, this is a test");

  // Close without saving → feedback prompt → dismiss.
  await editor.getByRole("button", { name: d.cancel, exact: true }).click();
  const fb = page.getByRole("heading", { name: d.feedbackTitle });
  await expect(fb).toBeVisible();
  await fb.locator("xpath=..").getByRole("button").click();
  await expect(fb).toHaveCount(0);

  // Export from the list row: Word / text / Markdown downloads, PDF via print iframe.
  const row = page.getByText(TEXT).first();
  await expect(row).toBeVisible();
  for (const [label, ext] of [
    [d.exportWord, ".docx"],
    [d.exportText, ".txt"],
    [d.exportMarkdown, ".md"],
  ] as const) {
    await openExportMenu(page, page.getByRole("button", { name: d.download }).first());
    const dl = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: label }).click();
    expect((await dl).suggestedFilename()).toMatch(new RegExp(`\\${ext}$`));
  }
  await openExportMenu(page, page.getByRole("button", { name: d.download }).first());
  await page.getByRole("menuitem", { name: d.exportPdf }).click();
  await expect(page.getByText(d.exportPdfHint)).toBeVisible();
});

test("record with the (fake) microphone → cost estimate (stubbed)", async ({ page }) => {
  await stubTranscribe(page);
  await openDashboard(page);
  await page.getByRole("tab", { name: d.record }).click();
  await page.getByRole("button", { name: en.recorder.startRecording }).click();
  const stop = page.getByRole("button", { name: en.recorder.stopRecording });
  await expect(stop).toBeVisible();
  await page.waitForTimeout(2_000);
  await stop.click();
  await expect(page.getByRole("button", { name: d.confirmTranscription })).toBeEnabled({ timeout: 20_000 });
  await expect(page.getByText(d.creditsRequired)).toBeVisible();
  await page.getByRole("button", { name: d.cancel, exact: true }).click();
});

test("Buy credits reaches Stripe Checkout (never paid)", async ({ page }) => {
  // Don't load Stripe itself; landing on its URL is the assertion.
  await page.route("https://checkout.stripe.com/**", (r) =>
    r.fulfill({ contentType: "text/html", body: "<title>stripe stub</title>e2e" })
  );
  await page.goto("/pricing");
  const buy = page.getByRole("button", { name: en.landing.buyPack.replace("{count}", "60") });
  await expect(buy).toBeEnabled();
  const checkout = page.waitForResponse((r) => r.url().endsWith("/api/stripe/checkout"));
  await buy.click();
  expect((await checkout).status()).toBe(200);
  await expect(page).toHaveURL(/^https:\/\/checkout\.stripe\.com\//);
});

test("subtitles: upload video → generate (stubbed) → export SRT", async ({ page }) => {
  test.setTimeout(120_000);
  const s = en.subtitles;
  await blockPaidApis(page);
  await page.route("**/api/subtitles/analyze", (r) =>
    json(r, { durationSeconds: 2, requiredCredits: 2, currentCredits: 5, canProceed: true })
  );
  await page.route("**/api/subtitles/chunk", (r) =>
    json(r, {
      segments: [{ id: "s1", start: 0.2, end: 1.8, text: "ආයුබෝවන් ලෝකය" }],
      creditsRemaining: 3,
      chunkIndex: 0,
    })
  );
  let created: Promise<string | null> | null = null;
  page.on("response", (r) => {
    if (r.url().endsWith("/api/subtitle-projects") && r.request().method() === "POST" && r.ok()) {
      created = r.json().then((b) => b.project.id as string, () => null);
    }
  });
  // Saves (PATCH) stay local; the project row itself is real so the editor page can load it.
  await page.route(/\/api\/subtitle-projects\?id=/, (r) =>
    r.request().method() === "PATCH" ? json(r, { success: true }) : r.fallback()
  );

  try {
    await page.goto("/dashboard/subtitles");
    await expect(page.getByRole("heading", { level: 1, name: s.title })).toBeVisible();
    await page.locator('input[type="file"]').setInputFiles(fixture("clip.webm"));
    await expect(page).toHaveURL(/\/dashboard\/subtitles\/[0-9a-f-]{36}/, { timeout: 30_000 });

    await expect(page.getByRole("heading", { name: s.confirmTitle })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: s.generateButton, exact: true }).click();
    await expect(page.getByText(s.generated)).toBeVisible({ timeout: 45_000 });
    await expect
      .poll(() => page.locator("textarea").evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value)))
      .toContain("ආයුබෝවන් ලෝකය");

    await page.getByRole("button", { name: s.export, exact: true }).click();
    const dl = page.waitForEvent("download");
    await page.getByRole("button", { name: new RegExp(s.exportSrt) }).click();
    expect((await dl).suggestedFilename()).toMatch(/\.srt$/);
  } finally {
    const projectId = created ? await created : null;
    if (projectId) {
      const del = await page.request.delete(`/api/subtitle-projects?id=${projectId}`);
      expect(del.ok(), "clean up the test subtitle project").toBeTruthy();
    }
  }
});

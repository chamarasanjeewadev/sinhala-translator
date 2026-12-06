import type { Page } from "@playwright/test";
import { test, expect, en, USER, hasUser, blockPaidApis, fixture } from "./helpers";
import si from "../src/lib/i18n/dictionaries/si.json";

// A signed-out visitor who is sent to login mid-feature must come back to the same page, with their
// work put back, and without anything paid having run. Real password login with the e2e test account;
// paid APIs stay blocked, so a restore that auto-ran the blocked action would show up as a POST.

test.skip(!hasUser, "Set E2E_USER_EMAIL / E2E_USER_PASSWORD in .env.e2e");
test.describe.configure({ timeout: 120_000 });

test.beforeEach(async ({ page }) => {
  await blockPaidApis(page);
});

/** Fill the login form (either language) and submit. */
async function signIn(page: Page, submit: string) {
  await page.locator("#email").fill(USER.email);
  await page.locator("#password").fill(USER.password);
  await page.getByRole("button", { name: submit, exact: true }).click();
}

/** Paid POSTs the page tries; the restore must never trigger one. */
function watchPaidPosts(page: Page) {
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && /\/api\/(text-to-speech|scan-to-text|realtime-translate|translate-text)/.test(r.url())) posts.push(r.url());
  });
  return posts;
}

const tts = en.textToSpeech;

test.describe("text to speech", () => {
  test("gate → login → back on the same page with the text restored, nothing auto-run", async ({ page }) => {
    const posts = watchPaidPosts(page);
    await page.goto("/sinhala-text-to-speech");
    await expect(page.getByRole("link", { name: en.textToSpeech.myVoice.pausedVote })).toBeVisible(); // status loaded
    await page.getByPlaceholder(tts.ui.placeholder).fill("ආයුබෝවන් ලෝකය");
    await page.getByRole("button", { name: tts.ui.generate }).click();
    const gate = page.getByRole("alert");
    await expect(gate.getByText(tts.ui.loginTitle)).toBeVisible();

    await gate.getByRole("link", { name: tts.ui.logIn }).click();
    await expect(page).toHaveURL(/\/login\?next=%2Fsinhala-text-to-speech$/);
    await signIn(page, en.auth.signIn);

    await expect(page).toHaveURL(/\/sinhala-text-to-speech$/, { timeout: 45_000 });
    await expect(page.getByPlaceholder(tts.ui.placeholder)).toHaveValue("ආයුබෝවන් ලෝකය");
    await expect(page.getByText(en.auth.workRestored)).toBeVisible();
    expect(posts).toEqual([]);
  });

  test("Sinhala page stays under /si/ through login", async ({ page }) => {
    const sTts = si.textToSpeech;
    await page.goto("/si/sinhala-text-to-speech");
    await expect(page.getByRole("link", { name: sTts.myVoice.pausedVote })).toBeVisible();
    await page.getByPlaceholder(sTts.ui.placeholder).fill("ආයුබෝවන්");
    await page.getByRole("button", { name: sTts.ui.generate }).click();
    const gate = page.getByRole("alert");
    await expect(gate.getByText(sTts.ui.loginTitle)).toBeVisible();

    await gate.getByRole("link", { name: sTts.ui.logIn }).click();
    await expect(page).toHaveURL(/\/si\/login\?next=%2Fsi%2Fsinhala-text-to-speech$/);
    await signIn(page, si.auth.signIn);

    await expect(page).toHaveURL(/\/si\/sinhala-text-to-speech$/, { timeout: 45_000 });
    await expect(page.getByPlaceholder(sTts.ui.placeholder)).toHaveValue("ආයුබෝවන්");
  });
});

test.describe("translator", () => {
  const ui = en.translatorTool.ui;

  test("header Log in on a tool page returns there with the typed text", async ({ page }) => {
    await page.goto("/english-to-sinhala");
    await page.locator("#translator-source").fill("Good morning");
    await page.locator("header").getByRole("link", { name: en.navbar.logIn, exact: true }).click();
    await expect(page).toHaveURL(/\/login\?next=%2Fenglish-to-sinhala$/);
    await signIn(page, en.auth.signIn);

    await expect(page).toHaveURL(/\/english-to-sinhala$/, { timeout: 45_000 });
    await expect(page.locator("#translator-source")).toHaveValue("Good morning");
  });

  test("an audio file chosen before login comes back ready to translate", async ({ page }) => {
    const posts = watchPaidPosts(page);
    await page.goto("/english-to-sinhala");
    await expect(page.getByText(ui.limitHint)).toBeVisible(); // sign-in status resolved: anonymous
    await page.locator('input[type="file"]').setInputFiles(fixture("tone.wav"));
    const gate = page.getByRole("alert");
    await expect(gate.getByText(ui.audioLoginTitle)).toBeVisible();

    await gate.getByRole("link", { name: ui.logIn }).click();
    await expect(page).toHaveURL(/\/login\?next=%2Fenglish-to-sinhala$/);
    await signIn(page, en.auth.signIn);

    await expect(page).toHaveURL(/\/english-to-sinhala$/, { timeout: 45_000 });
    await expect(page.getByText("tone.wav")).toBeVisible();
    expect(posts).toEqual([]); // restored, not sent: the translate click is theirs
  });
});

test.describe("scan to text", () => {
  test("pages picked before login are still there afterwards", async ({ page }) => {
    const posts = watchPaidPosts(page);
    const scan = en.scanToText.ui;
    await page.goto("/sinhala-scan-to-text");
    await page.locator('input[type="file"]').setInputFiles(fixture("page.png"));
    await expect(page.locator('img[src^="blob:"]')).toHaveCount(1);
    await expect(page.getByText(scan.hintAnon)).toBeVisible(); // status loaded: a click now opens the gate instead of calling the API
    await page.getByRole("button", { name: scan.extract }).click();
    const gate = page.getByRole("alert");
    await expect(gate.getByText(scan.loginTitle)).toBeVisible();

    await gate.getByRole("link", { name: scan.logIn }).click();
    await expect(page).toHaveURL(/\/login\?next=%2Fsinhala-scan-to-text$/);
    await signIn(page, en.auth.signIn);

    await expect(page).toHaveURL(/\/sinhala-scan-to-text$/, { timeout: 45_000 });
    await expect(page.locator('img[src^="blob:"]')).toHaveCount(1);
    await expect(page.getByRole("button", { name: scan.extract })).toBeEnabled();
    expect(posts).toEqual([]);
  });
});

test.describe("other entry points", () => {
  test("a protected page round-trips through login", async ({ page }) => {
    await page.goto("/dashboard/subtitles");
    await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Fsubtitles$/);
    await signIn(page, en.auth.signIn);
    await expect(page).toHaveURL(/\/dashboard\/subtitles$/, { timeout: 45_000 });
  });

  test("login with no origin still lands on the dashboard", async ({ page }) => {
    await page.goto("/login");
    await signIn(page, en.auth.signIn);
    await expect(page).toHaveURL(/\/dashboard$/, { timeout: 45_000 });
  });

  for (const bad of ["//evil.example/steal", "/..//evil.example/steal", "/a/..//evil.example"]) {
    test(`a next that points off-site is ignored: ${bad}`, async ({ page }) => {
      await page.goto(`/login?next=${encodeURIComponent(bad)}`);
      await signIn(page, en.auth.signIn);
      await expect(page).toHaveURL(/\/dashboard$/, { timeout: 45_000 });
    });
  }

  test("login and signup links on other pages carry no return path", async ({ page }) => {
    for (const path of ["/", "/pricing"]) {
      await page.goto(path);
      const login = page.locator("header").getByRole("link", { name: en.navbar.logIn, exact: true });
      await expect(login).toHaveAttribute("href", "/login");
    }
  });
});

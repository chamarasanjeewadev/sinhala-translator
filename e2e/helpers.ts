import path from "node:path";
import { test as base, expect, type Locator, type Page, type Route } from "@playwright/test";
import en from "../src/lib/i18n/dictionaries/en.json";

export { expect, en };

export const USER = {
  email: process.env.E2E_USER_EMAIL ?? "",
  password: process.env.E2E_USER_PASSWORD ?? "",
};
export const hasUser = !!(USER.email && USER.password);
export const API_KEY = process.env.E2E_API_KEY ?? "";
export const AUTH_FILE = path.join(__dirname, ".auth", "user.json");
export const fixture = (name: string) => path.join(__dirname, "fixtures", name);

// Third-party noise we don't own and that doesn't break the page.
const IGNORED_CONSOLE = [
  /googletagmanager|google-analytics|gtag/i,
  /Download the React DevTools/i,
  /\[Fast Refresh\]|\[HMR\]/i,
];

/**
 * `page` that records console errors and uncaught exceptions. Call
 * `expectNoConsoleErrors()` at the end of a test that should be clean.
 */
export const test = base.extend<{ consoleErrors: string[]; expectNoConsoleErrors: () => void }>({
  consoleErrors: async ({ page }, provide) => {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() !== "error") return;
      const text = `${msg.text()} ${msg.location().url ?? ""}`;
      if (!IGNORED_CONSOLE.some((re) => re.test(text))) errors.push(text);
    });
    page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
    await provide(errors);
  },
  expectNoConsoleErrors: async ({ consoleErrors }, provide) => {
    await provide(() => expect(consoleErrors, "console errors on the page").toEqual([]));
  },
});

/** Use the signed-in session saved by auth.setup.ts; skip the file's tests when there are no creds. */
export function signedInOnly() {
  test.skip(!hasUser, "Set E2E_USER_EMAIL / E2E_USER_PASSWORD in .env.e2e");
  if (hasUser) test.use({ storageState: AUTH_FILE });
}

/**
 * Open an ExportMenu ("Download ▾"). The menu closes on any scroll, and the scroll
 * Playwright does to reach the button fires its event a frame later, so settle first.
 */
export async function openExportMenu(page: Page, button: Locator) {
  await button.scrollIntoViewIfNeeded();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await button.click();
  await expect(page.getByRole("menu")).toBeVisible();
}

/** JSON reply for page.route stubs. */
export const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

/**
 * Fail loudly if a stubbed spec lets a paid provider call through. Call it
 * BEFORE the specific stubs: Playwright runs the most recently added route
 * first, so this catch-all only sees requests nothing else handled.
 */
export async function blockPaidApis(page: Page) {
  const paid =
    /\/api\/(transcribe|subtitles|translate|translate-text|realtime-translate|text-to-speech|scan-to-text|v1\/transcribe)(\/|$|\?)/;
  await page.route(paid, (route) => {
    // GET status reads are free (allowance / balance), let them through.
    if (route.request().method() === "GET") return route.fallback();
    return route.fulfill({ status: 599, body: `e2e: unstubbed paid call ${route.request().url()}` });
  });
}

/** 1 s of 24 kHz mono silence as WAV, the shape the TTS route returns. */
export function silentWav(seconds = 1, rate = 24000): Buffer {
  const data = Buffer.alloc(seconds * rate * 2);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

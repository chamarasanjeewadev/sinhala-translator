import { test, expect, en } from "./helpers";

// Signed-out behaviour: auth pages, route protection, API auth. All read-only.

for (const [path, title] of [
  ["/login", en.auth.logInTitle],
  ["/signup", en.auth.createAccountTitle],
] as const) {
  test(`${path} renders with Google sign-in @public`, async ({ page, expectNoConsoleErrors }) => {
    await page.goto(path);
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
    // With a Google client ID set the button is Google's own iframe; without one (or if its script is blocked) it is ours.
    await expect(
      page
        .getByRole("button", { name: en.auth.continueWithGoogle })
        .or(page.locator('iframe[src*="accounts.google.com/gsi/button"]'))
        .first(),
    ).toBeVisible();
    await expect(page.locator("#email")).toBeVisible();
    await expect(page.locator("#password")).toBeVisible();
    // Apple sign-in exists only in the iOS app; the web form has Google + email.
    expectNoConsoleErrors();
  });
}

test("forgot-password mode switches the form @public", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: en.auth.forgotPassword }).click();
  await expect(page.getByRole("button", { name: en.auth.sendResetLink })).toBeVisible();
  await expect(page.locator("#password")).toHaveCount(0);
});

for (const [from, to] of [
  ["/dashboard", "/login"],
  ["/dashboard/subtitles", "/login"],
  ["/si/dashboard", "/si/login"],
] as const) {
  test(`${from} redirects to ${to} when signed out @public`, async ({ page }) => {
    await page.goto(from);
    await expect(page).toHaveURL((u) => u.pathname === to);
  });
}

// Every endpoint that needs a signed-in user must refuse a request without a Bearer token / cookie.
// Includes destructive ones (account/delete) on purpose: an unauthenticated call must stop at 401,
// and with no session there is no account it could touch — safe to run against production.
const PROTECTED_API: [string, string][] = [
  ["GET", "/api/credits"],
  ["POST", "/api/credits/redeem-promo"],
  ["GET", "/api/transcriptions"],
  ["PATCH", "/api/transcriptions?id=00000000-0000-0000-0000-000000000000"],
  ["DELETE", "/api/transcriptions?id=00000000-0000-0000-0000-000000000000"],
  ["POST", "/api/transcribe/analyze"],
  ["POST", "/api/transcribe/chunk"],
  ["POST", "/api/transcribe/full"],
  ["POST", "/api/transcribe/save"],
  ["POST", "/api/translate"],
  ["POST", "/api/subtitles/analyze"],
  ["POST", "/api/subtitles/chunk"],
  ["POST", "/api/subtitles/translate"],
  ["GET", "/api/subtitle-projects"],
  ["POST", "/api/subtitle-projects"],
  ["POST", "/api/stripe/checkout"],
  ["POST", "/api/feedback"],
  ["POST", "/api/account/delete"],
  ["POST", "/api/realtime-translate"],
  ["POST", "/api/realtime-translate/stream"],
  ["POST", "/api/text-to-speech"],
  ["POST", "/api/text-to-speech/voice"],
  ["DELETE", "/api/text-to-speech/voice"],
  ["POST", "/api/scan-to-text"],
];

for (const [method, url] of PROTECTED_API) {
  test(`${method} ${url} → 401 without auth @public`, async ({ request }) => {
    const res = await request.fetch(url, {
      method,
      data: method === "GET" || method === "DELETE" ? undefined : {},
    });
    expect(res.status()).toBe(401);
  });
}

test("a forged Bearer token is rejected @public", async ({ request }) => {
  const res = await request.get("/api/credits", { headers: { Authorization: "Bearer not-a-real-jwt" } });
  expect(res.status()).toBe(401);
});

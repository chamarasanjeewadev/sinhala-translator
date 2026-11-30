import fs from "node:fs";
import path from "node:path";
import { test as setup, expect } from "@playwright/test";
import { AUTH_FILE, USER, hasUser, en } from "./helpers";

// Signs the test user in once and saves the session for the signed-in specs.
setup("sign in test user", async ({ page }) => {
  setup.skip(!hasUser, "Set E2E_USER_EMAIL / E2E_USER_PASSWORD in .env.e2e");
  await page.goto("/login");
  await page.locator("#email").fill(USER.email);
  await page.locator("#password").fill(USER.password);
  await page.getByRole("button", { name: en.auth.signIn, exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 45_000 });
  fs.mkdirSync(path.dirname(AUTH_FILE), { recursive: true });
  await page.context().storageState({ path: AUTH_FILE });
});

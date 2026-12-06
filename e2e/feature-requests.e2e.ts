import { test, expect, en, json } from "./helpers";

// The vote board. The API is stubbed with page.route, so this is free and needs no account.

const fr = en.featureRequests;
const item = { id: "3f2c1b4e-8a7d-4e21-9c55-0a1b2c3d4e5f", key: null, title: "Dark mode", description: "Easier on the eyes", status: "open", votes: 2, votedByMe: false };

test("signed out: asks to log in instead of showing the board", async ({ page }) => {
  await page.route("**/api/feature-requests", (route) => json(route, { signedIn: false, isAdmin: false, items: [] }));
  await page.goto("/feature-requests");
  await expect(page.getByText(fr.loginPrompt)).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: fr.logIn })).toBeVisible();
});

test("signed in: voting updates the count and calls the API; a suggestion can be added", async ({ page }) => {
  let board = [item];
  const calls: string[] = [];
  await page.route("**/api/feature-requests", async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { title: string };
      board = [...board, { ...item, id: "9a8b7c6d-1111-4222-8333-444455556666", title: body.title, votes: 1, votedByMe: true }];
      return json(route, { ok: true });
    }
    return json(route, { signedIn: true, isAdmin: false, items: board });
  });
  await page.route("**/api/feature-requests/*/vote", (route) => {
    calls.push(route.request().method());
    return json(route, { ok: true });
  });

  await page.goto("/feature-requests");
  const vote = page.getByRole("button", { name: `${fr.vote}: Dark mode` });
  await expect(vote).toContainText("2");
  await vote.click();
  const voted = page.getByRole("button", { name: `${fr.vote}: Dark mode` });
  await expect(voted).toContainText("3");
  await voted.click();
  await expect(page.getByRole("button", { name: `${fr.vote}: Dark mode` })).toContainText("2");
  expect(calls).toEqual(["PUT", "DELETE"]);

  await page.getByLabel(fr.titleLabel).fill("Download as .vtt");
  await page.getByRole("button", { name: fr.submit }).click();
  await expect(page.getByRole("heading", { name: "Download as .vtt" })).toBeVisible();
});

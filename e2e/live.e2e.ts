import { test, expect, hasUser, AUTH_FILE } from "./helpers";

// @live: real Gemini/Google calls. Costs money (cents) — run only with `npm run test:e2e:live`.
// The v1 API live check lives in public-api.e2e.ts.

test("translate-text returns a real Sinhala translation @live", async ({ request }) => {
  const res = await request.post("/api/translate-text", { data: { text: "Good morning", direction: "en-si" } });
  expect(res.status(), await res.text()).toBe(200);
  expect((await res.json()).translation).toMatch(/[඀-෿]/); // Sinhala block
});

test.describe("signed in", () => {
  test.skip(!hasUser, "Set E2E_USER_EMAIL / E2E_USER_PASSWORD in .env.e2e");
  test.use({ storageState: AUTH_FILE });

  test("text-to-speech returns real WAV audio (uses the free allowance) @live", async ({ request }) => {
    const res = await request.post("/api/text-to-speech", { data: { text: "ආයුබෝවන්", voice: "Kore" } });
    expect(res.status(), res.ok() ? "" : await res.text()).toBe(200);
    expect(res.headers()["content-type"]).toContain("audio/wav");
    expect((await res.body()).subarray(0, 4).toString()).toBe("RIFF");
  });
});

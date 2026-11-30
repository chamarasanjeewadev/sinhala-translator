import { defineConfig, devices } from "@playwright/test";

// Test-only credentials live in a gitignored .env.e2e (see .env.e2e.example).
try {
  process.loadEnvFile(".env.e2e");
} catch {
  /* no .env.e2e: signed-in / API-key specs skip */
}

// BASE_URL set → test a deployed site (no local server). Unset → start `next dev` on 3100.
const remote = !!process.env.BASE_URL;
const baseURL = process.env.BASE_URL ?? "http://localhost:3100";
// @live specs call real Gemini/Google (costs money): opt in with `yarn test:e2e:live`.
const live = !!process.env.E2E_LIVE;

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: remote ? 4 : 2, // next dev compiles on first hit; more workers just queue
  retries: 1, // `next dev` can race while compiling a route; a retry passes and is reported as flaky
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    navigationTimeout: 45_000,
    launchOptions: {
      // Fake mic/camera so recorder UIs work headless without a permission prompt.
      args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
    },
    permissions: ["microphone", "clipboard-read", "clipboard-write"],
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts$/ },
    {
      name: "chromium",
      // *.e2e.ts so vitest's default *.spec/*.test glob never picks these up.
      testMatch: /.*\.e2e\.ts$/,
      use: { ...devices["Desktop Chrome"] },
      dependencies: remote ? [] : ["setup"],
      // Against a deployed site only the read-only public smoke runs. Filters sit on this
      // project, not the CLI, so the setup project (sign-in) still runs as a dependency.
      grep: remote ? /@public/ : live ? /@live/ : undefined,
      grepInvert: remote || live ? undefined : /@live/,
    },
  ],
  webServer: remote
    ? undefined
    : {
        command: "yarn next dev --port 3100",
        url: baseURL,
        reuseExistingServer: true,
        timeout: 180_000,
      },
});

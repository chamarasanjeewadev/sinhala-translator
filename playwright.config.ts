import { defineConfig, devices } from "@playwright/test";
import { PAYHERE_E2E } from "./e2e/payhere-env";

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
// PayHere and QR pay sit behind build-time flags (NEXT_PUBLIC_PAYHERE_MODE, NEXT_PUBLIC_QR_PAY), so
// their flag-on specs get a second `next dev` on 3112; 3100 runs with both off, as live does today.
const payhere = !remote && !live;
// QR pay on with PayHere off, the likely launch setup, gets a third server.
const QR_ONLY_URL = "http://localhost:3113";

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
      testIgnore: /((payhere|qr-pay)-on|qr-pay-only)\.e2e\.ts$/,
      use: { ...devices["Desktop Chrome"] },
      dependencies: remote ? [] : ["setup"],
      // Against a deployed site only the read-only public smoke runs. Filters sit on this
      // project, not the CLI, so the setup project (sign-in) still runs as a dependency.
      grep: remote ? /@public/ : live ? /@live/ : undefined,
      grepInvert: remote || live ? undefined : /@live/,
    },
    ...(payhere
      ? [
          {
            name: "payhere-on",
            testMatch: /(payhere|qr-pay)-on\.e2e\.ts$/,
            use: { ...devices["Desktop Chrome"], baseURL: PAYHERE_E2E.url },
            dependencies: ["setup"],
          },
          {
            name: "qr-only",
            testMatch: /qr-pay-only\.e2e\.ts$/,
            use: { ...devices["Desktop Chrome"], baseURL: QR_ONLY_URL },
            dependencies: ["setup"],
          },
        ]
      : []),
  ],
  webServer: remote
    ? undefined
    : [
        {
          command: "yarn next dev --port 3100",
          url: baseURL,
          reuseExistingServer: true,
          timeout: 180_000,
          env: { NEXT_PUBLIC_PAYHERE_MODE: "off", NEXT_PUBLIC_QR_PAY: "off" }, // beats .env.local: flags off
        },
        ...(payhere
          ? [
              {
                command: `yarn next dev --port ${new URL(PAYHERE_E2E.url).port}`,
                url: PAYHERE_E2E.url,
                reuseExistingServer: false, // a stray server here wouldn't have the env below
                timeout: 180_000,
                env: {
                  E2E_DIST_DIR: ".next/e2e-payhere", // next dev locks its dist dir; two servers need two
                  NEXT_PUBLIC_PAYHERE_MODE: "sandbox",
                  NEXT_PUBLIC_QR_PAY: "on",
                  NEXT_PUBLIC_APP_URL: PAYHERE_E2E.url, // sandbox only switches on for a localhost app URL
                  PAYHERE_MERCHANT_ID: PAYHERE_E2E.merchantId,
                  PAYHERE_MERCHANT_SECRET: PAYHERE_E2E.secret,
                  PAYHERE_NOTIFY_URL: "",
                },
              },
              {
                command: `yarn next dev --port ${new URL(QR_ONLY_URL).port}`,
                url: QR_ONLY_URL,
                reuseExistingServer: false,
                timeout: 180_000,
                env: { E2E_DIST_DIR: ".next/e2e-qr-only", NEXT_PUBLIC_PAYHERE_MODE: "off", NEXT_PUBLIC_QR_PAY: "on" },
              },
            ]
          : []),
      ],
});

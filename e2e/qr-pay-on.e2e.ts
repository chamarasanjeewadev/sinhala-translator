import { test, expect, en, json, signedInOnly } from "./helpers";
import { blockCardCheckouts, dollars, rupees, scanPay } from "./qr-pay-helpers";

// Scan & pay with NEXT_PUBLIC_QR_PAY=on: runs on the :3112 server (PayHere sandbox on too; see
// playwright.config.ts). /api/qr-pay/claim is always stubbed, so the database is never touched.

const p = en.pricing;
// Herath is bold in the dialog, so match the line by its plain text.
const HERATH = "Your bank app will show the name Herath. That's us (HelaVoice).";

test.describe("outside Sri Lanka", () => {
  test.use({ timezoneId: "UTC" });

  test("dollars view has no Scan & pay", async ({ page }) => {
    await page.goto("/pricing");
    await expect(page.getByRole("button", { name: en.landing.buyPack.replace("{count}", "60") })).toBeEnabled();
    await dollars(page);
    await expect(page.getByRole("button", { name: new RegExp(`^${p.qrScanPay}`) })).toHaveCount(0);
  });

  test("signed out: Scan & pay goes to signup with the pack", async ({ page }) => {
    await page.goto("/pricing");
    await rupees(page);
    await expect(scanPay(page, "Rs 1,700")).toBeEnabled();
    // As if rupees came from the timezone default, not the switch: Scan & pay must save it itself.
    await page.evaluate(() => localStorage.removeItem("hv_currency"));
    await scanPay(page, "Rs 1,700").click();
    await expect(page).toHaveURL(/\/signup\?package=pack_10$/);
    expect(await page.evaluate(() => localStorage.getItem("hv_currency"))).toBe("lkr");
  });

  test("signed out: 'or pay by card' goes to signup and remembers the card choice", async ({ page }) => {
    await page.goto("/pricing");
    await rupees(page);
    await expect(scanPay(page, "Rs 1,700")).toBeEnabled();
    await page.getByRole("button", { name: p.qrOrCard }).nth(1).click();
    await expect(page).toHaveURL(/\/signup\?package=pack_10$/);
    expect(await page.evaluate(() => localStorage.getItem("hv_pay"))).toBe("card");
  });
});

test.describe("signed in", () => {
  signedInOnly();
  test.use({ timezoneId: "Asia/Colombo" });

  test("Scan & pay opens the QR dialog, a claim shows its result", async ({ page, expectNoConsoleErrors }) => {
    const cards = await blockCardCheckouts(page);
    let body: unknown;
    await page.route("**/api/qr-pay/claim", (r) => {
      body = r.request().postDataJSON();
      return json(r, { status: "granted", key: "qrGranted" });
    });
    // Navbar balance: 100 before the claim, 160 after it, so the re-fetch shows up.
    await page.route("**/api/credits", (r) => json(r, { credits: body ? 160 : 100 }));
    await page.goto("/pricing");
    const navCredits = (n: number) =>
      page.getByRole("banner").getByText(en.navbar.creditsShort.replace("{count}", String(n)), { exact: true }).filter({ visible: true });
    await expect(navCredits(100)).toBeVisible();
    await expect(scanPay(page, "Rs 1,700")).toBeEnabled();
    await scanPay(page, "Rs 1,700").click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Scan & pay · Rs 1,700" })).toBeVisible();
    const qr = dialog.locator('img[src="/pay-qr/rs1700.png"]');
    await expect(qr).toBeVisible();
    await expect(qr).toHaveAttribute("alt", "QR code to pay Rs 1,700 to HelaVoice");
    // Layout width: boundingBox would catch the dialog mid zoom-in.
    expect(await qr.evaluate((el) => (el as HTMLElement).offsetWidth)).toBeGreaterThanOrEqual(280);
    await expect(dialog.getByText(HERATH)).toBeVisible();
    await expect(dialog.getByText(p.qrAnyBank)).toBeVisible();
    // Shown on phones only, so assert the link itself rather than its visibility.
    await expect(dialog.locator('a[href="/pay-qr/rs1700.png"][download]')).toHaveAttribute(
      "download",
      "helavoice-rs1700-qr.png"
    );

    await dialog.getByLabel(p.qrRefLabel).fill(" ab 123456 ");
    await dialog.getByRole("button", { name: p.qrSubmit }).click();
    await expect(dialog.getByText(p.qrGranted.replace("{credits}", "60"))).toBeVisible();
    expect(body).toEqual({ packageId: "pack_10", reference: " ab 123456 " }); // sent as typed; the server normalizes
    await page.keyboard.press("Escape"); // the open modal hides the page from role queries
    await expect(dialog).toHaveCount(0);
    await expect(navCredits(160)).toBeVisible(); // navbar re-fetched without a reload
    expect(cards).toEqual([]);
    expectNoConsoleErrors();
  });

  test("a used reference shows qrDuplicate; a bad one goes to the server (owner alert); a blank one doesn't", async ({ page }) => {
    const sent: string[] = [];
    await page.route("**/api/qr-pay/claim", (r) => {
      const ref = (r.request().postDataJSON() as { reference: string }).reference;
      sent.push(ref);
      return ref === "12" ? json(r, { key: "qrBadReference" }, 400) : json(r, { key: "qrDuplicate" }, 409);
    });
    await page.goto("/pricing");
    await scanPay(page, "Rs 500").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(p.qrRefLabel).fill("   ");
    await dialog.getByRole("button", { name: p.qrSubmit }).click();
    await expect(dialog.getByText(p.qrBadReference)).toBeVisible();
    expect(sent).toEqual([]);
    await dialog.getByLabel(p.qrRefLabel).fill("12");
    await dialog.getByRole("button", { name: p.qrSubmit }).click();
    await expect(dialog.getByText(p.qrBadReference)).toBeVisible();
    expect(sent).toEqual(["12"]);
    await dialog.getByLabel(p.qrRefLabel).fill("FT2612051234");
    await dialog.getByRole("button", { name: p.qrSubmit }).click();
    await expect(dialog.getByText(p.qrDuplicate)).toBeVisible();
    expect(sent).toEqual(["12", "FT2612051234"]);
  });

  test("a broken response shows qrError", async ({ page }) => {
    await page.route("**/api/qr-pay/claim", (r) => r.fulfill({ status: 502, body: "<html>bad gateway</html>" }));
    await page.goto("/pricing");
    await scanPay(page, "Rs 500").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(p.qrRefLabel).fill("FT2612051234");
    await dialog.getByRole("button", { name: p.qrSubmit }).click();
    await expect(dialog.getByText(p.qrError)).toBeVisible();
  });

  test.describe("on a 375 px phone", () => {
    test.use({ viewport: { width: 375, height: 812 } });

    test("the QR keeps 280 px and Save QR shows", async ({ page }) => {
      await page.goto("/pricing");
      await scanPay(page, "Rs 1,700").click();
      const dialog = page.getByRole("dialog");
      const qr = dialog.locator('img[src="/pay-qr/rs1700.png"]');
      await expect(qr).toBeVisible();
      expect(await qr.evaluate((el) => (el as HTMLElement).offsetWidth)).toBeGreaterThanOrEqual(280);
      await expect(dialog.getByRole("link", { name: p.qrSave })).toBeVisible();
      await expect(dialog.getByText(p.qrSaveHelp)).toBeVisible();
      // Nothing in the dialog is wider than the screen.
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    });
  });

  test("PayHere stays as the 'or pay by card' option", async ({ page }) => {
    await page.goto("/pricing");
    await expect(scanPay(page, "Rs 1,700")).toBeEnabled();
    await expect(page.getByRole("button", { name: p.qrOrCard })).toHaveCount(5);
  });

  // The signup hop: AuthForm sends the buyer to /pricing?buy=<id> (no locale), and the saved
  // currency decides the checkout. A UTC browser proves it's the saved choice, not the time zone.
  test.describe("after signup", () => {
    test.use({ timezoneId: "UTC" });

    test("?buy= in rupees opens the dialog, not a card checkout", async ({ page }) => {
      const cards = await blockCardCheckouts(page);
      await page.addInitScript(() => localStorage.setItem("hv_currency", "lkr"));
      await page.goto("/pricing?buy=pack_10");
      await expect(page.getByRole("dialog").locator('img[src="/pay-qr/rs1700.png"]')).toBeVisible();
      expect(cards).toEqual([]);
    });

    test("?buy= after choosing card while signed out goes to the card checkout, not the dialog", async ({ page }) => {
      const cards = await blockCardCheckouts(page);
      await page.addInitScript(() => {
        localStorage.setItem("hv_currency", "lkr");
        if (!sessionStorage.getItem("seeded")) localStorage.setItem("hv_pay", "card"); // first load only
        sessionStorage.setItem("seeded", "1");
      });
      await page.goto("/pricing?buy=pack_10");
      await expect.poll(() => cards.length).toBe(1);
      expect(cards[0]).toContain("/api/payhere/checkout");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(await page.evaluate(() => localStorage.getItem("hv_pay"))).toBeNull(); // used once
    });
  });
});

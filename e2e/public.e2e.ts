import { test, expect, en } from "./helpers";
import { getAllPostsMeta } from "../src/lib/blog-data";

// Read-only public smoke. Tagged @public so `test:e2e:prod` can run it against helavoice.lk.

// Posts are per locale (blog-data `language`, default en); /si/blog/<en post> is a 404 by design.
const firstPost = (lang: string) => getAllPostsMeta().find((p) => (p.language || "en") === lang)?.slug;

const PAGES = [
  "/",
  "/pricing",
  "/sinhala-audio-to-text",
  "/sinhala-voice-typing",
  "/subtitles",
  "/sinhala-text-to-speech",
  "/sinhala-voice-clone",
  "/english-to-sinhala",
  "/sinhala-to-english",
  "/singlish-to-sinhala",
  "/qr-code-generator",
  "/sinhala-scan-to-text",
  "/developers",
  "/reviews",
  "/support",
  "/privacy",
  "/terms",
  "/refund-policy",
  "/blog",
];

for (const locale of ["en", "si"] as const) {
  const post = firstPost(locale);
  for (const p of post ? [...PAGES, `/blog/${post}`] : PAGES) {
    const url = locale === "en" ? p : `/si${p === "/" ? "" : p}`;
    test(`renders ${url} @public`, async ({ page, expectNoConsoleErrors }) => {
      const res = await page.goto(url);
      expect(res?.status(), "HTTP status").toBeLessThan(400);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      const h1 = page.locator("h1").first();
      await expect(h1).toBeVisible();
      await expect(h1).not.toBeEmpty();
      await expect(page).toHaveTitle(/\S/);
      await expect(page.locator("footer")).toBeVisible();
      await page.waitForLoadState("networkidle");
      expectNoConsoleErrors();
    });
  }
}

test("nav + footer links resolve (en + si) @public", async ({ page, request }) => {
  const hrefs = new Set<string>();
  for (const home of ["/", "/si"]) {
    await page.goto(home);
    const found = await page
      .locator('header a[href^="/"], footer a[href^="/"]')
      .evaluateAll((as) => as.map((a) => a.getAttribute("href")!));
    found.forEach((h) => hrefs.add(h.split("#")[0] || "/"));
  }
  expect(hrefs.size).toBeGreaterThan(10);
  const broken: string[] = [];
  for (const href of hrefs) {
    const res = await request.get(href, { maxRedirects: 5 });
    if (res.status() >= 400) broken.push(`${href} → ${res.status()}`);
  }
  expect(broken, "broken nav/footer links").toEqual([]);
});

for (const path of ["/sinhala-text-to-speech", "/sinhala-voice-clone"]) {
  test(`${path} shows the 'Your own voice' section @public`, async ({ page }) => {
    await page.goto(path);
    const my = en.textToSpeech.myVoice;
    // The panel heading; /sinhala-voice-clone's hero badge carries the same words.
    await expect(page.getByRole("paragraph").filter({ hasText: new RegExp(`^${my.title}$`) })).toBeVisible();
    // Own voice is paused for everyone: the card says so and points at the vote board.
    // first(): /sinhala-voice-clone also has the notice banner link above the card.
    await expect(page.getByRole("link", { name: my.pausedVote }).first()).toBeVisible();
  });
}

test("sitemap.xml lists both locales @public", async ({ request }) => {
  const res = await request.get("/sitemap.xml");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("xml");
  const xml = await res.text();
  expect(xml).toContain("<urlset");
  expect(xml).toContain("/sinhala-text-to-speech");
  expect(xml).toContain("/sinhala-voice-clone");
  expect(xml).toContain("/si/");
  expect(xml).toContain(`/blog/${firstPost("en")}`);
  expect(xml).toContain(`/si/blog/${firstPost("si")}`);
});

test("robots.txt allows crawling and points at the sitemap @public", async ({ request }) => {
  const res = await request.get("/robots.txt");
  expect(res.status()).toBe(200);
  const txt = await res.text();
  expect(txt).toMatch(/Sitemap:\s*\S+sitemap\.xml/i);
  // Only the catch-all group matters: Cloudflare's managed block disallows "/" for named AI bots.
  const groups = txt.split(/^(?=User-agent:)/im);
  const all = groups.filter((g) => /^User-agent:\s*\*\s*$/im.test(g));
  expect(all.length, "a User-agent: * group").toBeGreaterThan(0);
  for (const g of all) expect(g).not.toMatch(/^Disallow:\s*\/\s*$/m);
});

test("/api/public-config returns the free-tier config @public", async ({ request }) => {
  const res = await request.get("/api/public-config");
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(typeof body.freeTierEnabled).toBe("boolean");
  expect(typeof body.freeCredits).toBe("number");
  expect(typeof body.maxAudioUploadMb).toBe("number");
});

test("/en prefix redirects to the clean URL @public", async ({ page }) => {
  await page.goto("/en/pricing");
  await expect(page).toHaveURL(/\/pricing$/);
  expect(new URL(page.url()).pathname).toBe("/pricing");
});

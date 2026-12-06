import { describe, expect, it } from "vitest";
import { CREDIT_PACKAGES, IAP_PRODUCTS } from "../constants";

// Web-only packs have no App Store product.
const WEB_ONLY = new Set(["pack_mini"]);

describe("credit packs", () => {
  it("cost less per credit as they get bigger", () => {
    const perCredit = [...CREDIT_PACKAGES]
      .sort((a, b) => a.credits - b.credits)
      .map((p) => p.price / p.credits);
    for (let i = 1; i < perCredit.length; i++) expect(perCredit[i]).toBeLessThan(perCredit[i - 1]);
  });

  it("cost less per credit as they get bigger in rupees too", () => {
    const perCredit = [...CREDIT_PACKAGES].sort((a, b) => a.credits - b.credits).map((p) => p.priceLkr! / p.credits);
    for (let i = 1; i < perCredit.length; i++) expect(perCredit[i]).toBeLessThan(perCredit[i - 1]);
  });

  it("grant the same credits in the App Store as on the web", () => {
    const byName = Object.fromEntries(Object.values(IAP_PRODUCTS).map((p) => [p.name, p.credits]));
    for (const pkg of CREDIT_PACKAGES.filter((p) => !WEB_ONLY.has(p.id))) expect(byName[pkg.name]).toBe(pkg.credits);
  });

  it("has a 15-credit Rs 500 / $2 entry pack", () => {
    expect(CREDIT_PACKAGES[0]).toEqual({ id: "pack_mini", name: "Mini", credits: 15, price: 200, priceDisplay: "$2", priceLkr: 500 });
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { packFor, prefersRupees } from "../qr-pay";

afterEach(() => vi.unstubAllGlobals());

describe("packFor", () => {
  it("offers the smallest pack that covers the shortfall", () => {
    expect(packFor(1).id).toBe("pack_mini");
    expect(packFor(15).id).toBe("pack_mini");
    expect(packFor(16).id).toBe("pack_10");
    expect(packFor(167).id).toBe("pack_50");
    expect(packFor(99999).id).toBe("pack_150");
  });
});

describe("prefersRupees", () => {
  it("follows the currency picked on /pricing, then the page language", () => {
    vi.stubGlobal("localStorage", { getItem: () => "usd" });
    expect(prefersRupees("si")).toBe(false);
    vi.stubGlobal("localStorage", { getItem: () => "lkr" });
    expect(prefersRupees("en")).toBe(true);
    vi.stubGlobal("localStorage", { getItem: () => null });
    expect(prefersRupees("si")).toBe(true);
  });
});

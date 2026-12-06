import { describe, expect, it } from "vitest";
import { authHref, safeNext } from "../return-to";

describe("safeNext", () => {
  it("keeps a same-site path with its query and locale prefix", () => {
    expect(safeNext("/sinhala-text-to-speech")).toBe("/sinhala-text-to-speech");
    expect(safeNext("/si/sinhala-scan-to-text?x=1&y=2")).toBe("/si/sinhala-scan-to-text?x=1&y=2");
    expect(safeNext("/dashboard/subtitles")).toBe("/dashboard/subtitles");
  });

  it("rejects other hosts and tricks that turn into one", () => {
    for (const bad of [
      "//evil.com",
      "/\\evil.com",
      "/\t/evil.com",
      "/\n/evil.com",
      "\\\\evil.com",
      "https://evil.com",
      "http://localhost:3000/x",
      "javascript:alert(1)",
      "@evil.com",
      "evil.com",
      "",
      // Dot segments that collapse into a protocol-relative path.
      "/..//evil.com",
      "/.//evil.com",
      "/a/..//evil.com",
      "/%2e%2e//evil.com",
      "/a\\..\\\\evil.com",
    ]) {
      expect(safeNext(bad), bad).toBeNull();
    }
  });

  it("rejects missing values and absurdly long ones", () => {
    expect(safeNext(null)).toBeNull();
    expect(safeNext(undefined)).toBeNull();
    expect(safeNext("/" + "a".repeat(2000))).toBeNull();
  });

  it("rejects auth and api pages so login can't loop", () => {
    for (const bad of ["/login", "/si/login?next=/x", "/signup", "/si/signup", "/auth/callback", "/api/x", "/si/../login"]) {
      expect(safeNext(bad), bad).toBeNull();
    }
    // Only the exact page names are blocked, not lookalike tool pages.
    expect(safeNext("/login-help")).toBe("/login-help");
  });
});

describe("authHref", () => {
  it("adds the locale prefix and the encoded return path", () => {
    expect(authHref("/login", "en", "/sinhala-text-to-speech")).toBe("/login?next=%2Fsinhala-text-to-speech");
    expect(authHref("/signup", "si", "/si/english-to-sinhala?a=b")).toBe("/si/signup?next=%2Fsi%2Fenglish-to-sinhala%3Fa%3Db");
  });

  it("has no query when there is nowhere to return to", () => {
    expect(authHref("/login", "en", null)).toBe("/login");
    expect(authHref("/login", "si", null)).toBe("/si/login");
  });
});

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { newNonce } from "@/lib/google-identity";

describe("newNonce", () => {
  it("hashes the raw value as SHA-256 hex, which is what Supabase recomputes from the raw nonce", async () => {
    const { raw, hashed } = await newNonce();
    expect(hashed).toBe(createHash("sha256").update(raw).digest("hex"));
    expect(hashed).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is different every time", async () => {
    const [a, b] = await Promise.all([newNonce(), newNonce()]);
    expect(a.raw).not.toBe(b.raw);
  });
});

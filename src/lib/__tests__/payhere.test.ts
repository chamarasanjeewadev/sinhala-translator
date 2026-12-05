import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkoutHash, lkrAmount, makeOrderId, parseOrderId, verifyNotify } from "../payhere";

const md5 = (s: string) => createHash("md5").update(s).digest("hex").toUpperCase();
const USER = "0b6c1f2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b";
const SECRET = "test-secret";

// The formula from PayHere's docs, spelled out independently of payhere.ts.
const sign = (f: Record<string, string>) =>
  md5(f.merchant_id + f.order_id + f.payhere_amount + f.payhere_currency + f.status_code + md5(SECRET));

describe("payhere helpers", () => {
  it("hashes checkout fields in PayHere's documented order", () => {
    expect(checkoutHash("1211149", "o1", "1500.00", "LKR", SECRET)).toBe(
      md5("1211149" + "o1" + "1500.00" + "LKR" + md5(SECRET))
    );
    expect(lkrAmount(1500)).toBe("1500.00");
  });

  it("round-trips the buyer and pack through the signed order id", () => {
    const id = makeOrderId("pack_50", USER);
    expect(parseOrderId(id)).toEqual({ packageId: "pack_50", userId: USER });
    expect(parseOrderId(`pack_50-${USER}`)).toBeNull();
    expect(parseOrderId(`evil-${USER}-12345678`)).toBeNull();
  });

  it("accepts only a notify signed with our secret for our merchant", () => {
    const f = { merchant_id: "1211149", order_id: "o1", payhere_amount: "1500.00", payhere_currency: "LKR", status_code: "2" };
    expect(verifyNotify({ ...f, md5sig: sign(f) }, "1211149", SECRET)).toBe(true);
    expect(verifyNotify({ ...f, md5sig: sign(f).toLowerCase() }, "1211149", SECRET)).toBe(true);
    expect(verifyNotify({ ...f, payhere_amount: "15000.00", md5sig: sign(f) }, "1211149", SECRET)).toBe(false);
    expect(verifyNotify({ ...f, md5sig: sign(f) }, "9999999", SECRET)).toBe(false);
    expect(verifyNotify(f, "1211149", SECRET)).toBe(false);
    expect(verifyNotify({ ...f, md5sig: "é".repeat(32) }, "1211149", SECRET)).toBe(false); // 32 chars, 64 bytes
  });
});

describe("POST /api/payhere/notify", () => {
  const rpc = vi.fn();
  const upsert = vi.fn();
  const notifyOwner = vi.fn();

  async function load(mode: "sandbox" | "live") {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_PAYHERE_MODE", mode);
    vi.stubEnv("NEXT_PUBLIC_APP_URL", mode === "sandbox" ? "http://localhost:3111" : "https://helavoice.lk");
    vi.stubEnv("PAYHERE_MERCHANT_ID", "1211149");
    vi.stubEnv("PAYHERE_MERCHANT_SECRET", SECRET);
    vi.doMock("@/lib/constants", () => ({
      CREDIT_PACKAGES: [{ id: "pack_10", name: "Starter", credits: 60, price: 500, priceDisplay: "$5", priceLkr: 1500 }],
    }));
    vi.doMock("@/lib/telegram", () => ({ notifyOwner, userEmail: async () => "buyer@example.com" }));
    vi.doMock("@/lib/supabase/admin", () => ({
      createAdminClient: () => ({ rpc, from: () => ({ upsert }) }),
    }));
    return (await import("@/app/api/payhere/notify/route")).POST;
  }

  const notify = (over: Record<string, string> = {}) => {
    const f = {
      merchant_id: "1211149",
      order_id: `pack_10-${USER}-abcdef12`,
      payment_id: "320025",
      payhere_amount: "1500.00",
      payhere_currency: "LKR",
      status_code: "2",
      method: "VISA",
      ...over,
    };
    const body = new URLSearchParams({ ...f, md5sig: over.md5sig ?? sign(f) });
    return new Request("http://x/api/payhere/notify", { method: "POST", body });
  };

  beforeEach(() => {
    rpc.mockReset().mockResolvedValue({ data: { success: true }, error: null });
    upsert.mockReset().mockReturnValue({ select: async () => ({ data: [{ id: "p1" }], error: null }) });
    notifyOwner.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("rejects a forged notify without touching credits", async () => {
    const POST = await load("live");
    const res = await POST(notify({ md5sig: "0".repeat(32) }));
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("credits the buyer named in the signed order id, once per order", async () => {
    const POST = await load("live");
    expect((await POST(notify())).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("add_credits", expect.objectContaining({
      p_user_id: USER,
      p_amount: 60,
      p_stripe_session_id: `ph_pack_10-${USER}-abcdef12`,
    }));
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "payhere", currency: "lkr", amount_cents: 150000 }),
      expect.anything()
    );
    expect(notifyOwner).toHaveBeenCalledOnce();
  });

  it("adds nothing when the paid amount doesn't match the pack", async () => {
    const POST = await load("live");
    await POST(notify({ payhere_amount: "15.00" }));
    expect(rpc).not.toHaveBeenCalled();
    expect(notifyOwner).toHaveBeenCalledWith(expect.stringContaining("manual check"));
  });

  it("fails loudly when the credit grant doesn't go through", async () => {
    const POST = await load("live");
    rpc.mockResolvedValue({ data: { success: false, error_message: "User profile not found" }, error: null });
    expect((await POST(notify())).status).toBe(500);
    expect(upsert).not.toHaveBeenCalled();
    expect(notifyOwner).toHaveBeenCalledWith(expect.stringContaining("NOT credited"));
  });

  it("ignores unpaid statuses", async () => {
    const POST = await load("live");
    await POST(notify({ status_code: "-2" }));
    expect(rpc).not.toHaveBeenCalled();
  });

  // The flag: mode unset/unknown, or sandbox on a public URL (test cards would mint credits).
  it.each([
    ["unset", undefined, "https://helavoice.lk"],
    ["off", "off", "https://helavoice.lk"],
    ["sandbox on a public URL", "sandbox", "https://helavoice.lk"],
  ])("404s with the flag off (%s), even with keys set", async (_, mode, appUrl) => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_PAYHERE_MODE", mode);
    vi.stubEnv("NEXT_PUBLIC_APP_URL", appUrl);
    vi.stubEnv("PAYHERE_MERCHANT_ID", "1211149");
    vi.stubEnv("PAYHERE_MERCHANT_SECRET", SECRET);
    const createClientFromRequest = vi.fn();
    vi.doMock("@/lib/supabase/request", () => ({ createClientFromRequest }));
    const notifyRoute = await import("@/app/api/payhere/notify/route");
    const checkoutRoute = await import("@/app/api/payhere/checkout/route");
    expect((await notifyRoute.POST(notify())).status).toBe(404);
    const checkout = new Request("http://x/api/payhere/checkout", { method: "POST", body: '{"packageId":"pack_10"}' });
    expect((await checkoutRoute.POST(checkout)).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
    expect(createClientFromRequest).not.toHaveBeenCalled(); // 404 before auth
  });

  it("keeps sandbox payments out of the purchases ledger", async () => {
    const POST = await load("sandbox");
    await POST(notify());
    expect(rpc).toHaveBeenCalledOnce();
    expect(upsert).not.toHaveBeenCalled();
  });
});

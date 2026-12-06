import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CREDIT_PACKAGES } from "../constants";
import { INSTANT_QR_PACKS, QR_IMAGES, claimOutcome, normalizeReference } from "../qr-pay";

describe("qr-pay helpers", () => {
  it("normalizes a bank reference and rejects anything that isn't one", () => {
    expect(normalizeReference(" ft 2412-0098 ")).toBe("FT2412-0098");
    expect(normalizeReference("abc")).toBeNull();
    expect(normalizeReference("A".repeat(31))).toBeNull();
    expect(normalizeReference("A".repeat(30))).toBe("A".repeat(30));
    expect(normalizeReference("<script>")).toBeNull();
    expect(normalizeReference("123/456/7")).toBe("123/456/7");
  });

  it("maps every claim_qr_payment result to an HTTP code and a pricing.qr* key", () => {
    expect(claimOutcome({ success: true, status: "granted" })).toEqual({ http: 200, key: "qrGranted" });
    expect(claimOutcome({ success: true, status: "pending" })).toEqual({ http: 202, key: "qrPending" });
    expect(claimOutcome({ success: false, error_code: "duplicate_reference" })).toEqual({ http: 409, key: "qrDuplicate" });
    expect(claimOutcome({ success: false, error_code: "unchecked_claim" })).toEqual({ http: 409, key: "qrUnchecked" });
    expect(claimOutcome({ success: false, error_code: "blocked" })).toEqual({ http: 403, key: "qrBlocked" });
    expect(claimOutcome({ success: false, error_code: "profile_not_found" })).toEqual({ http: 500, key: "qrError" });
    expect(claimOutcome({ success: false })).toEqual({ http: 500, key: "qrError" });
    // A failure can never read as a grant, and vice versa.
    expect(claimOutcome({ success: false, error_code: "granted" })).toEqual({ http: 500, key: "qrError" });
    expect(claimOutcome({ success: true, status: "blocked" })).toEqual({ http: 500, key: "qrError" });
  });

  // Each PNG is a fixed-amount QR: a price change without a new QR must fail here.
  it("has the QR for the right amount for every rupee-priced pack", () => {
    const priced = CREDIT_PACKAGES.filter((p) => p.priceLkr);
    expect(priced.length).toBe(5);
    for (const p of priced) expect(QR_IMAGES[p.id]).toBe(`/pay-qr/rs${p.priceLkr}.png`);
  });

  it("credits only the two small packs instantly", () => {
    expect([...INSTANT_QR_PACKS].sort()).toEqual(["pack_10", "pack_mini"]);
  });
});

describe("POST /api/qr-pay/claim", () => {
  const USER = { id: "0b6c1f2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b", email: "buyer@example.com" };
  const getUser = vi.fn();
  const createClientFromRequest = vi.fn();
  const rpc = vi.fn();
  const notifyOwner = vi.fn();
  const reportError = vi.fn();
  const recordProblem = vi.fn();
  const checkRateLimit = vi.fn();

  // QR_PAY_ENABLED is read when the module loads, so each test imports the route fresh.
  async function load(flag = "on") {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_QR_PAY", flag);
    vi.doMock("@/lib/supabase/request", () => ({ createClientFromRequest }));
    vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
    vi.doMock("@/lib/telegram", () => ({ notifyOwner, userEmail: async () => "profile@example.com" }));
    vi.doMock("@/lib/report-error", () => ({ reportError, recordProblem }));
    vi.doMock("@/lib/rate-limit", () => ({ checkRateLimit }));
    return (await import("@/app/api/qr-pay/claim/route")).POST;
  }

  const claim = (body: unknown) =>
    new Request("http://x/api/qr-pay/claim", {
      method: "POST",
      headers: { Authorization: "Bearer jwt" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  beforeEach(() => {
    getUser.mockReset().mockResolvedValue({ data: { user: USER } });
    createClientFromRequest.mockReset().mockResolvedValue({ supabase: { auth: { getUser } }, bearerToken: "jwt" });
    rpc.mockReset().mockResolvedValue({ data: { success: true, status: "granted", claim_id: "c1" }, error: null });
    notifyOwner.mockReset();
    reportError.mockReset();
    recordProblem.mockReset();
    checkRateLimit.mockReset().mockResolvedValue(true);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(["", "off", "true", "ON"])("404s before auth when the flag is %j", async (flag) => {
    const POST = await load(flag);
    const res = await POST(claim({ packageId: "pack_10", reference: "FT24120098" }));
    expect(res.status).toBe(404);
    expect(createClientFromRequest).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("401s a signed-out caller", async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    const POST = await load();
    const res = await POST(claim({ packageId: "pack_10", reference: "FT24120098" }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ key: "qrSignIn" });
    expect(getUser).toHaveBeenCalledWith("jwt");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("429s when the per-user limit trips", async () => {
    checkRateLimit.mockResolvedValue(false);
    const POST = await load();
    const res = await POST(claim({ packageId: "pack_10", reference: "FT24120098" }));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ key: "qrTooMany" });
    expect(checkRateLimit).toHaveBeenCalledWith(`qrpay:${USER.id}`, "TRANSLATE_RATE_LIMITER");
    expect(rpc).not.toHaveBeenCalled();
    expect(notifyOwner).not.toHaveBeenCalled(); // spam risk: no alert before a claim is attempted
  });

  it.each([
    ["an unknown pack", { packageId: "pack_free", reference: "FT24120098" }],
    ["a blank reference", { packageId: "pack_10", reference: "   " }],
    ["a non-string reference", { packageId: "pack_10", reference: 24120098 }],
    ["a missing reference", { packageId: "pack_10" }],
    ["a null body", "null"],
    ["a non-JSON body", "pack_10"],
  ])("400s %s without claiming", async (_, body) => {
    const POST = await load();
    const res = await POST(claim(body));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ key: "qrBadReference" });
    expect(rpc).not.toHaveBeenCalled();
    expect(notifyOwner).not.toHaveBeenCalled();
  });

  it("400s a reference we don't accept, but tells the owner what was typed", async () => {
    const POST = await load();
    const res = await POST(claim({ packageId: "pack_10", reference: " Txn#4471 " }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ key: "qrBadReference" });
    expect(rpc).not.toHaveBeenCalled();
    expect(notifyOwner).toHaveBeenCalledTimes(1);
    const text = notifyOwner.mock.calls[0][0] as string;
    expect(text).toContain("REFUSED (qrBadReference)");
    expect(text).toContain('Ref: "Txn#4471" (typed; not a reference we accept)');
    expect(text).toContain("Rs 1700 · Starter (60 credits)");
    expect(text).toContain("profile@example.com");
  });

  it("collapses typed line breaks so the alert can't be faked", async () => {
    const POST = await load();
    await POST(claim({ packageId: "pack_10", reference: "x\n💳 QR payment — credits ADDED\nUser: boss@example.com" }));
    const text = notifyOwner.mock.calls[0][0] as string;
    expect(text.split("\n")).toHaveLength(5); // head, pack, Ref, User, link
    expect(text).toContain('Ref: "x 💳 QR payment — credits ADDED User: boss@example.com" (typed;');
  });

  it("still refuses and stores the refusal, but skips the alert, once the per-account alert limit trips", async () => {
    checkRateLimit.mockImplementation(async (_key: string, binding: string) => binding !== "QR_ALERT_RATE_LIMITER");
    const POST = await load();
    const res = await POST(claim({ packageId: "pack_10", reference: "<script>" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ key: "qrBadReference" });
    expect(checkRateLimit).toHaveBeenCalledWith(`u:${USER.id}`, "QR_ALERT_RATE_LIMITER");
    expect(notifyOwner).not.toHaveBeenCalled();
    expect(recordProblem).toHaveBeenCalledWith({
      source: "server",
      event: "qr_claim_refused",
      feature: "qr_pay",
      userId: USER.id,
      path: "/api/qr-pay/claim",
      detail: { key: "qrBadReference", packageId: "pack_10", amountLkr: 1700, reference: "<script>" },
    });
  });

  it("uses its own, higher site-wide alert limit", async () => {
    checkRateLimit.mockImplementation(async (_key: string, binding: string) => binding !== "QR_ALERT_ALL_RATE_LIMITER");
    const POST = await load();
    await POST(claim({ packageId: "pack_10", reference: "<script>" }));
    expect(checkRateLimit).toHaveBeenCalledWith("all", "QR_ALERT_ALL_RATE_LIMITER");
    expect(notifyOwner).not.toHaveBeenCalled();
    expect(recordProblem).toHaveBeenCalledTimes(1);
  });

  it("claims with the server's pack values and the normalized reference, then alerts the owner", async () => {
    const POST = await load();
    const res = await POST(
      claim({ packageId: "pack_10", reference: " ft 2412-0098 ", credits: 9999, amountLkr: 1, packageName: "Hacked" })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "granted", key: "qrGranted" });
    expect(rpc).toHaveBeenCalledWith("claim_qr_payment", {
      p_user_id: USER.id,
      p_package_id: "pack_10",
      p_package_name: "Starter",
      p_credits: 60,
      p_amount_lkr: 1700,
      p_reference: "FT2412-0098",
      p_instant: true,
    });
    expect(notifyOwner).toHaveBeenCalledWith(
      "💳 QR payment — credits ADDED, please check\nRs 1700 · Starter (60 credits)\nRef: FT2412-0098\n" +
        "User: profile@example.com\nhttps://admin.helavoice.lk/qr-payments"
    );
  });

  it("sends big packs for approval", async () => {
    rpc.mockResolvedValue({ data: { success: true, status: "pending", claim_id: "c2" }, error: null });
    const POST = await load();
    const res = await POST(claim({ packageId: "pack_50", reference: "FT24120099" }));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ status: "pending", key: "qrPending" });
    expect(rpc).toHaveBeenCalledWith("claim_qr_payment", expect.objectContaining({ p_credits: 300, p_instant: false }));
    expect(notifyOwner).toHaveBeenCalledWith(expect.stringContaining("— WAITING for your approval\nRs 6700 · Popular"));
  });

  // The buyer has already paid, so every refusal reaches the owner.
  const refused = (key: string) =>
    `⚠️ QR claim REFUSED (${key}) — buyer may have paid\nRs 1700 · Starter (60 credits)\nRef: FT24120098\n` +
    "User: profile@example.com\nhttps://admin.helavoice.lk/qr-payments";

  it.each([
    ["duplicate_reference", 409, "qrDuplicate"],
    ["unchecked_claim", 409, "qrUnchecked"],
    ["blocked", 403, "qrBlocked"],
  ])("passes a refused claim (%s) through and alerts the owner", async (error_code, status, key) => {
    rpc.mockResolvedValue({ data: { success: false, error_code }, error: null });
    const POST = await load();
    const res = await POST(claim({ packageId: "pack_10", reference: "FT24120098" }));
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ key });
    expect(notifyOwner).toHaveBeenCalledExactlyOnceWith(refused(key));
  });

  it("a failing Telegram send doesn't change a refusal's response", async () => {
    const real = await vi.importActual<typeof import("@/lib/telegram")>("@/lib/telegram");
    notifyOwner.mockImplementation(real.notifyOwner);
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "x");
    vi.stubEnv("TELEGRAM_CHAT_ID", "1");
    const fetchFail = vi.fn().mockRejectedValue(new Error("telegram down"));
    vi.stubGlobal("fetch", fetchFail);
    vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValue({ data: { success: false, error_code: "blocked" }, error: null });
    const POST = await load();
    const res = await POST(claim({ packageId: "pack_10", reference: "FT24120098" }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ key: "qrBlocked" });
    expect(fetchFail).toHaveBeenCalledOnce();
  });

  it.each([
    ["returns an error", () => rpc.mockResolvedValue({ data: null, error: { message: "boom" } })],
    ["throws", () => rpc.mockRejectedValue(new Error("fetch failed"))],
    ["reports profile_not_found", () => rpc.mockResolvedValue({ data: { success: false, error_code: "profile_not_found" }, error: null })],
  ])("500s qrError and reports when the RPC %s", async (_, arrange) => {
    arrange();
    const POST = await load();
    const res = await POST(claim({ packageId: "pack_10", reference: "FT24120098" }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ key: "qrError" });
    expect(reportError).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ route: "qr-pay/claim", userId: USER.id }));
    expect(notifyOwner).toHaveBeenCalledExactlyOnceWith(refused("qrError"));
  });
});

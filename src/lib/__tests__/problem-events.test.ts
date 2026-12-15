import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const insert = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: () => ({ insert }) }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) } }),
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn().mockResolvedValue(true) }));

import { cleanDetail, errorText, featureOf } from "../problem-events";
import { recordProblem, reportError } from "../report-error";
import { POST } from "@/app/api/events/route";

beforeEach(() => {
  insert.mockReset().mockResolvedValue({ error: null });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
});
afterEach(() => vi.unstubAllEnvs());

describe("featureOf", () => {
  it("maps client event names and server routes to one vocabulary", () => {
    expect(featureOf("transcription_failed")).toBe("transcription");
    expect(featureOf("transcribe/chunk")).toBe("transcription");
    expect(featureOf("api/transcribe-core")).toBe("transcription");
    expect(featureOf("tts_gate")).toBe("tts");
    expect(featureOf("text-to-speech:voice")).toBe("tts");
    expect(featureOf("api/tts-core")).toBe("tts");
    expect(featureOf("subtitles_export_failed")).toBe("subtitles");
    expect(featureOf("scan-to-text:deduct")).toBe("scan");
    expect(featureOf("translator_audio_gate")).toBe("translate");
    expect(featureOf("realtime-translate/stream")).toBe("translate");
    expect(featureOf("auth_failed")).toBe("auth");
    expect(featureOf("checkout_cancelled")).toBe("checkout");
    expect(featureOf("qr_pay_open")).toBe("qr_pay");
  });
});

describe("cleanDetail", () => {
  it("keeps primitives, masks emails, cuts long strings and caps keys", () => {
    const raw: Record<string, unknown> = {
      msg: "duplicate key (email)=(someone@gmail.com) " + "x".repeat(300),
      n: 3,
      ok: false,
      obj: { a: 1 },
      nan: Number.NaN,
      undef: undefined,
    };
    for (let i = 0; i < 20; i++) raw[`k${i}`] = i;
    const out = cleanDetail(raw);
    expect(out.msg).toContain("[email]");
    expect(out.msg).not.toContain("someone@gmail.com");
    expect((out.msg as string).length).toBe(200);
    expect(out).toMatchObject({ n: 3, ok: false });
    expect(out).not.toHaveProperty("obj");
    expect(out).not.toHaveProperty("nan");
    expect(Object.keys(out).length).toBeLessThanOrEqual(12);
  });

  it("ignores non-objects", () => {
    expect(cleanDetail("hi")).toEqual({});
    expect(cleanDetail([1, 2])).toEqual({});
    expect(cleanDetail(null)).toEqual({});
  });
});

describe("errorText", () => {
  it("reads Errors and plain Supabase error objects", () => {
    expect(errorText(new TypeError("boom"))).toBe("TypeError: boom");
    expect(errorText({ message: "row not found", code: "PGRST116" })).toBe("row not found");
    expect(errorText(undefined)).toBe("");
    // JSON.parse quotes the input (model output / user text), so only the name is kept.
    let parseError: unknown;
    try {
      JSON.parse("Sure, here is the private text");
    } catch (e) {
      parseError = e;
    }
    expect(errorText(parseError)).toBe("SyntaxError: invalid JSON");
  });
});

describe("recordProblem", () => {
  it("is inert without Supabase admin credentials", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    await recordProblem({ source: "server", event: "server_error", feature: "tts" });
    expect(insert).not.toHaveBeenCalled();
  });

  it("never throws when the insert fails", async () => {
    insert.mockRejectedValue(new Error("db down"));
    await expect(recordProblem({ source: "server", event: "x", feature: "y" })).resolves.toBeUndefined();
  });
});

describe("reportError", () => {
  it("also files a server_error row with the route, message and user", async () => {
    reportError(new Error("Gemini 503"), { route: "transcribe/chunk", userId: "u9", chunkIndex: 2 });
    await vi.waitFor(() => expect(insert).toHaveBeenCalled());
    expect(insert.mock.calls[0][0]).toMatchObject({
      source: "server",
      event: "server_error",
      feature: "transcription",
      user_id: "u9",
      detail: { route: "transcribe/chunk", message: "Error: Gemini 503", chunkIndex: 2 },
    });
  });
});

describe("POST /api/events", () => {
  const post = (body: unknown) =>
    POST(
      new Request("https://helavoice.lk/api/events", {
        method: "POST",
        headers: { "user-agent": "Mozilla/5.0 (iPhone)" },
        body: JSON.stringify(body),
      })
    );

  it("rejects events outside the allowlist", async () => {
    const res = await post({ event: "page_view" });
    expect(res.status).toBe(400);
    expect(insert).not.toHaveBeenCalled();
  });

  it("stores an allowed event with the signed-in user and client", async () => {
    const res = await post({
      event: "credits_blocked",
      path: "/dashboard",
      params: { feature: "transcription", stage: "analyze", needed: 5, available: 2 },
    });
    expect(res.status).toBe(200);
    expect(insert.mock.calls[0][0]).toMatchObject({
      source: "client",
      event: "credits_blocked",
      feature: "transcription",
      user_id: "u1",
      client: "web-mobile",
      path: "/dashboard",
      detail: { stage: "analyze", needed: 5, available: 2 },
    });
  });
});

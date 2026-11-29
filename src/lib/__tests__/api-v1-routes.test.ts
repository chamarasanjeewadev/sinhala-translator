import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OPENAPI_SPEC } from "@/lib/api/openapi";

const auth = { userId: "u1", keyId: "k1" };
const audio = { bytes: new Uint8Array([1, 2, 3]), mimeType: "audio/ogg" };
const transcript = { id: "t1", text: "hello", duration_seconds: 5, credits_used: 1, credits_remaining: 9 };

vi.mock("@/lib/api/keys", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/keys")>()),
  authenticateApiKey: vi.fn(),
}));
vi.mock("@/lib/api/transcribe-core", () => ({ transcribeForApi: vi.fn(), getCredits: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/api/audio-input", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/audio-input")>()),
  readUpload: vi.fn(),
  fetchAudioUrl: vi.fn(),
}));

const { authenticateApiKey } = await import("@/lib/api/keys");
const { transcribeForApi, getCredits } = await import("@/lib/api/transcribe-core");
const { readUpload, fetchAudioUrl, MAX_AUDIO_BYTES } = await import("@/lib/api/audio-input");
const { checkRateLimit } = await import("@/lib/rate-limit");
const route = await import("@/app/api/v1/transcribe/route");
// Real clients send Content-Length; test Requests don't, so add a nominal one unless a test sets it.
const POST = (r: Request) => {
  if (!r.headers.has("content-length")) r.headers.set("content-length", "1");
  return route.POST(r);
};
const credits = await import("@/app/api/v1/credits/route");
const openapi = await import("@/app/api/v1/openapi.json/route");

const url = "https://helavoice.lk/api/v1/transcribe";
const errorCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;

beforeEach(() => {
  vi.mocked(authenticateApiKey).mockReset().mockResolvedValue(auth);
  vi.mocked(transcribeForApi).mockReset().mockResolvedValue(transcript);
  vi.mocked(readUpload).mockReset().mockResolvedValue(audio);
  vi.mocked(fetchAudioUrl).mockReset().mockResolvedValue(audio);
  vi.mocked(getCredits).mockReset();
  vi.mocked(checkRateLimit).mockReset().mockResolvedValue(true);
});

describe("POST /api/v1/transcribe", () => {
  it("413s an oversized body without Content-Length (chunked) without parsing it", async () => {
    const big = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < 16; i++) c.enqueue(new Uint8Array(1024 * 1024));
        c.close();
      },
    });
    const req = new Request(url, { method: "POST", body: big, headers: { "content-type": "application/json" }, duplex: "half" } as RequestInit);
    const res = await route.POST(req);
    expect(res.status).toBe(413);
    expect(fetchAudioUrl).not.toHaveBeenCalled();
  });

  it("accepts a small body without Content-Length (chunked / HTTP/2 stream)", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode(JSON.stringify({ audio_url: "https://x.test/a.ogg" })));
        c.close();
      },
    });
    const req = new Request(url, { method: "POST", body, headers: { "content-type": "application/json" }, duplex: "half" } as RequestInit);
    const res = await route.POST(req);
    expect(res.status).toBe(200);
    expect(fetchAudioUrl).toHaveBeenCalledWith("https://x.test/a.ogg");
  });

  it("passes auth errors through", async () => {
    vi.mocked(authenticateApiKey).mockResolvedValue({ status: 401, code: "invalid_api_key", message: "nope" });
    const res = await POST(new Request(url, { method: "POST", body: "{}" }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: { code: "invalid_api_key", message: "nope" } });
    expect(transcribeForApi).not.toHaveBeenCalled();
  });

  it("transcribes a multipart upload with flags", async () => {
    const form = new FormData();
    form.append("file", new File([new Uint8Array([1])], "a.ogg", { type: "audio/ogg" }));
    form.append("conversation", "true");
    form.append("timestamps", "true");
    const res = await POST(new Request(url, { method: "POST", body: form }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(transcript);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(readUpload).toHaveBeenCalledOnce();
    expect(transcribeForApi).toHaveBeenCalledWith({ auth, audio, conversation: true, timestamps: true, client: "api" });
  });

  it("defaults multipart flags to false", async () => {
    const form = new FormData();
    form.append("file", new File([new Uint8Array([1])], "a.ogg", { type: "audio/ogg" }));
    form.append("conversation", "yes");
    await POST(new Request(url, { method: "POST", body: form }));
    expect(transcribeForApi).toHaveBeenCalledWith({ auth, audio, conversation: false, timestamps: false, client: "api" });
  });

  it("rejects multipart without a file", async () => {
    const form = new FormData();
    form.append("conversation", "true");
    const res = await POST(new Request(url, { method: "POST", body: form }));
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe("invalid_request");
  });

  it("fetches audio_url from JSON", async () => {
    const res = await POST(
      new Request(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ audio_url: "https://x.test/a.ogg", timestamps: true }),
      })
    );
    expect(res.status).toBe(200);
    expect(fetchAudioUrl).toHaveBeenCalledWith("https://x.test/a.ogg");
    expect(transcribeForApi).toHaveBeenCalledWith({ auth, audio, conversation: false, timestamps: true, client: "api" });
  });

  it("400s JSON without audio_url", async () => {
    const res = await POST(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe("invalid_request");
  });

  it("400s malformed JSON", async () => {
    const res = await POST(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{oops" }));
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe("invalid_request");
  });

  it("429s before reading the body or fetching audio_url", async () => {
    vi.mocked(checkRateLimit).mockResolvedValue(false);
    const req = new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ audio_url: "https://x.test/a.ogg" }),
    });
    const json = vi.spyOn(req, "json");
    const res = await POST(req);
    expect(res.status).toBe(429);
    expect(await errorCode(res)).toBe("rate_limited");
    expect(checkRateLimit).toHaveBeenCalledWith("api:k1");
    expect(json).not.toHaveBeenCalled();
    expect(fetchAudioUrl).not.toHaveBeenCalled();
    expect(transcribeForApi).not.toHaveBeenCalled();
  });

  it("413s an oversized body before reading it", async () => {
    const req = new Request(url, {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=x", "content-length": String(MAX_AUDIO_BYTES + 1024 * 1024 + 1) },
      body: "x",
    });
    const formData = vi.spyOn(req, "formData");
    const res = await POST(req);
    expect(res.status).toBe(413);
    expect(await errorCode(res)).toBe("file_too_large");
    expect(formData).not.toHaveBeenCalled();
  });

  it("passes audio input errors through", async () => {
    vi.mocked(fetchAudioUrl).mockResolvedValue({ status: 400, code: "invalid_url", message: "bad" });
    const res = await POST(new Request(url, { method: "POST", body: JSON.stringify({ audio_url: "http://x" }) }));
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe("invalid_url");
    expect(transcribeForApi).not.toHaveBeenCalled();
  });

  it("passes transcription errors through", async () => {
    vi.mocked(transcribeForApi).mockResolvedValue({ status: 402, code: "insufficient_credits", message: "buy" });
    const res = await POST(new Request(url, { method: "POST", body: JSON.stringify({ audio_url: "https://x.test/a.ogg" }) }));
    expect(res.status).toBe(402);
  });
});

describe("GET /api/v1/credits", () => {
  const req = () => new Request("https://helavoice.lk/api/v1/credits");

  it("returns the balance", async () => {
    vi.mocked(getCredits).mockResolvedValue(7);
    const res = await credits.GET(req());
    expect(await res.json()).toEqual({ credits: 7 });
    expect(getCredits).toHaveBeenCalledWith("u1");
  });

  it("503s when the balance cannot be read", async () => {
    vi.mocked(getCredits).mockResolvedValue({ status: 503, code: "service_unavailable", message: "retry" });
    const res = await credits.GET(req());
    expect(res.status).toBe(503);
    expect(await errorCode(res)).toBe("service_unavailable");
  });

  it("passes auth errors through", async () => {
    vi.mocked(authenticateApiKey).mockResolvedValue({ status: 401, code: "missing_api_key", message: "key" });
    expect((await credits.GET(req())).status).toBe(401);
  });
});

describe("GET /api/v1/credits rate limit", () => {
  it("429s over the per-key limit without reading the balance", async () => {
    vi.mocked(checkRateLimit).mockResolvedValue(false);
    const res = await credits.GET(new Request("https://helavoice.lk/api/v1/credits"));
    expect(res.status).toBe(429);
    expect(await errorCode(res)).toBe("rate_limited");
    expect(checkRateLimit).toHaveBeenCalledWith("api:k1");
    expect(getCredits).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/openapi.json", () => {
  it("serves a cacheable OpenAPI 3.1 spec", async () => {
    const res = openapi.GET();
    const spec = (await res.json()) as typeof OPENAPI_SPEC;
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.servers).toEqual([{ url: "https://helavoice.lk" }]);
    expect(spec.paths["/api/v1/transcribe"].post.operationId).toBe("transcribeAudio");
    expect(spec.paths["/api/v1/credits"].get.operationId).toBe("getCredits");
    expect(res.headers.get("cache-control")).toBe("public, max-age=3600");
  });

  it("keeps GPT Actions limits: JSON body first, descriptions <= 300 chars", async () => {
    const { OPENAPI_SPEC } = await import("@/lib/api/openapi");
    expect(Object.keys(OPENAPI_SPEC.paths["/api/v1/transcribe"].post.requestBody.content)[0]).toBe("application/json");
    const long: string[] = [];
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object")
        for (const [k, x] of Object.entries(v)) {
          if (k === "description" && typeof x === "string" && x.length > 300) long.push(x);
          walk(x);
        }
    };
    walk(OPENAPI_SPEC);
    expect(long).toEqual([]);
  });
});

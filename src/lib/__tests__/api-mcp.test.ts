import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleMcpMessage } from "@/lib/api/mcp";

const auth = { userId: "u1", keyId: "k1" };
const audio = { bytes: new Uint8Array([1, 2, 3]), mimeType: "audio/ogg" };
const transcript = { id: "t1", text: "ආයුබෝවන්", duration_seconds: 5, credits_used: 1, credits_remaining: 9 };

vi.mock("@/lib/api/keys", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/keys")>()),
  authenticateApiKey: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn() }));

const { authenticateApiKey } = await import("@/lib/api/keys");
const { checkRateLimit } = await import("@/lib/rate-limit");
const route = await import("@/app/api/mcp/route");

const speech = {
  audio_url: "https://helavoice.lk/api/v1/audio/00000000-0000-4000-8000-000000000000.wav",
  duration_seconds: 3.2,
  characters: 20,
  voice: "Kore",
  credits_used: 0,
  credits_remaining: 42,
  expires_at: "2026-12-02T00:00:00.000Z",
};

const ctx = () => ({
  auth,
  transcribe: vi.fn().mockResolvedValue(transcript),
  fetchAudio: vi.fn().mockResolvedValue(audio),
  getCredits: vi.fn().mockResolvedValue(42),
  speak: vi.fn().mockResolvedValue(speech),
  origin: "https://helavoice.lk",
});

type Schema = { type: string; additionalProperties: boolean; required: string[] };
type Tool = { name: string; inputSchema: Schema; outputSchema: Schema };
// Loose view of any JSON-RPC reply, for assertions.
type Res = {
  id: unknown;
  error: { code: number };
  result: {
    protocolVersion: string;
    capabilities: unknown;
    serverInfo: unknown;
    instructions: string;
    tools: Tool[];
    content: { text: string }[];
    structuredContent: unknown;
    isError?: boolean;
  };
};

const rpc = (method: string, params?: unknown, id: number | string = 1) => ({ jsonrpc: "2.0", id, method, params });

describe("handleMcpMessage", () => {
  it("initialize echoes a supported protocol version", async () => {
    const res = (await handleMcpMessage(rpc("initialize", { protocolVersion: "2025-03-26" }), ctx())) as Res;
    expect(res.id).toBe(1);
    expect(res.result.protocolVersion).toBe("2025-03-26");
    expect(res.result.capabilities).toEqual({ tools: {} });
    expect(res.result.serverInfo).toEqual({ name: "helavoice", version: "1.1.0" });
    expect(res.result.instructions).toBe(
      "Sinhala speech-to-text (1 credit per started minute) and Sinhala text-to-speech " +
        "(700 free characters, then 1 credit per started 700 characters)."
    );
  });

  it("initialize falls back for an unknown version", async () => {
    const res = (await handleMcpMessage(rpc("initialize", { protocolVersion: "1999-01-01" }), ctx())) as Res;
    expect(res.result.protocolVersion).toBe("2025-06-18");
  });

  it("notifications return null", async () => {
    expect(await handleMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, ctx())).toBeNull();
  });

  it("ping returns empty result", async () => {
    expect(await handleMcpMessage(rpc("ping", undefined, "a"), ctx())).toEqual({ jsonrpc: "2.0", id: "a", result: {} });
  });

  it("tools/list returns all tools with object schemas", async () => {
    const res = (await handleMcpMessage(rpc("tools/list"), ctx())) as Res;
    expect(res.result.tools.map((t) => t.name)).toEqual(["transcribe_audio", "text_to_speech", "get_credit_balance"]);
    expect(res.result.tools[1].inputSchema.required).toEqual(["text"]);
    for (const t of res.result.tools) {
      for (const s of [t.inputSchema, t.outputSchema]) {
        expect(s.type).toBe("object");
        expect(s.additionalProperties).toBe(false);
        expect(Array.isArray(s.required)).toBe(true);
      }
    }
    expect(res.result.tools[0].inputSchema.required).toEqual(["audio_url"]);
  });

  it("transcribe_audio returns text and structured content", async () => {
    const c = ctx();
    const res = (await handleMcpMessage(
      rpc("tools/call", { name: "transcribe_audio", arguments: { audio_url: "https://x.test/a.ogg", timestamps: true } }),
      c
    )) as Res;
    expect(res.result.content).toEqual([{ type: "text", text: transcript.text }]);
    expect(res.result.structuredContent).toEqual(transcript);
    expect(res.result.isError).toBeUndefined();
    expect(c.fetchAudio).toHaveBeenCalledWith("https://x.test/a.ogg");
    expect(c.transcribe).toHaveBeenCalledWith({ auth, audio, conversation: false, timestamps: true, client: "mcp" });
  });

  it("fetch ApiError becomes an isError tool result", async () => {
    const c = ctx();
    c.fetchAudio.mockResolvedValue({ status: 413, code: "file_too_large", message: "Audio exceeds the 14 MB limit" });
    const res = (await handleMcpMessage(
      rpc("tools/call", { name: "transcribe_audio", arguments: { audio_url: "https://x.test/a.ogg" } }),
      c
    )) as Res;
    expect(res.result).toEqual({ content: [{ type: "text", text: "Audio exceeds the 14 MB limit" }], isError: true });
    expect(c.transcribe).not.toHaveBeenCalled();
  });

  it("transcribe ApiError becomes an isError tool result", async () => {
    const c = ctx();
    c.transcribe.mockResolvedValue({ status: 402, code: "insufficient_credits", message: "Not enough credits" });
    const res = (await handleMcpMessage(
      rpc("tools/call", { name: "transcribe_audio", arguments: { audio_url: "https://x.test/a.ogg" } }),
      c
    )) as Res;
    expect(res.result.isError).toBe(true);
    expect(res.result.content[0].text).toBe("Not enough credits");
  });

  it.each([undefined, {}, { audio_url: 5 }, { audio_url: "" }, { audio_url: "https://x", conversation: "yes" }])(
    "invalid transcribe args %j → isError",
    async (args) => {
      const c = ctx();
      const res = (await handleMcpMessage(rpc("tools/call", { name: "transcribe_audio", arguments: args }), c)) as Res;
      expect(res.result.isError).toBe(true);
      expect(c.fetchAudio).not.toHaveBeenCalled();
    }
  );

  it("text_to_speech returns the audio link as text and structured content", async () => {
    const c = ctx();
    const res = (await handleMcpMessage(
      rpc("tools/call", { name: "text_to_speech", arguments: { text: "ආයුබෝවන්", voice: "Puck" } }),
      c
    )) as Res;
    expect(res.result.isError).toBeUndefined();
    expect(res.result.structuredContent).toEqual(speech);
    expect(res.result.content[0].text).toContain(speech.audio_url);
    expect(c.speak).toHaveBeenCalledWith({ auth, text: "ආයුබෝවන්", voice: "Puck", origin: "https://helavoice.lk" });
  });

  it("text_to_speech ApiError becomes an isError tool result", async () => {
    const c = ctx();
    c.speak.mockResolvedValue({ status: 413, code: "text_too_long", message: "Text is too long" });
    const res = (await handleMcpMessage(rpc("tools/call", { name: "text_to_speech", arguments: { text: "x" } }), c)) as Res;
    expect(res.result).toEqual({ content: [{ type: "text", text: "Text is too long" }], isError: true });
  });

  it.each([undefined, {}, { text: 5 }, { text: "   " }, { text: "ok", voice: 3 }])(
    "invalid text_to_speech args %j → isError",
    async (args) => {
      const c = ctx();
      const res = (await handleMcpMessage(rpc("tools/call", { name: "text_to_speech", arguments: args }), c)) as Res;
      expect(res.result.isError).toBe(true);
      expect(c.speak).not.toHaveBeenCalled();
    }
  );

  it("get_credit_balance returns credits", async () => {
    const res = (await handleMcpMessage(rpc("tools/call", { name: "get_credit_balance" }), ctx())) as Res;
    expect(res.result).toEqual({ content: [{ type: "text", text: "42 credits" }], structuredContent: { credits: 42 } });
  });

  it("get_credit_balance ApiError → isError", async () => {
    const c = ctx();
    c.getCredits.mockResolvedValue({ status: 503, code: "service_unavailable", message: "Try later" });
    const res = (await handleMcpMessage(rpc("tools/call", { name: "get_credit_balance", arguments: {} }), c)) as Res;
    expect(res.result).toEqual({ content: [{ type: "text", text: "Try later" }], isError: true });
  });

  it("unknown tool → -32602", async () => {
    const res = (await handleMcpMessage(rpc("tools/call", { name: "nope" }), ctx())) as Res;
    expect(res.error.code).toBe(-32602);
    expect(res.id).toBe(1);
  });

  it("unknown method → -32601", async () => {
    const res = (await handleMcpMessage(rpc("resources/list", undefined, 7), ctx())) as Res;
    expect(res).toMatchObject({ jsonrpc: "2.0", id: 7, error: { code: -32601 } });
  });

  it.each([{ jsonrpc: "1.0", id: 3, method: "ping" }, { jsonrpc: "2.0", id: 3, method: 5 }, null, "x"])(
    "malformed request %j → -32600",
    async (msg) => {
      const res = (await handleMcpMessage(msg, ctx())) as Res;
      expect(res.error.code).toBe(-32600);
    }
  );
});

describe("/api/mcp route", () => {
  const url = "https://helavoice.lk/api/mcp";
  const post = (body: string) => route.POST(new Request(url, { method: "POST", body, headers: { "content-type": "application/json" } }));

  beforeEach(() => {
    vi.mocked(authenticateApiKey).mockReset().mockResolvedValue(auth);
    vi.mocked(checkRateLimit).mockReset().mockResolvedValue(true);
  });

  it("403s a foreign browser Origin before auth; allows our own, localhost and none", async () => {
    const withOrigin = (origin: string) =>
      route.POST(new Request(url, { method: "POST", body: JSON.stringify(rpc("ping")), headers: { origin } }));
    const res = await withOrigin("https://evil.example");
    expect(res.status).toBe(403);
    expect(authenticateApiKey).not.toHaveBeenCalled();
    expect((await withOrigin("https://helavoice.lk")).status).toBe(200);
    expect((await withOrigin("http://localhost:6274")).status).toBe(200);
    expect((await post(JSON.stringify(rpc("ping")))).status).toBe(200);
  });

  it("429s tools/call over the per-key limit, but not handshake or listing", async () => {
    vi.mocked(checkRateLimit).mockResolvedValue(false);
    expect((await post(JSON.stringify(rpc("tools/list")))).status).toBe(200);
    expect((await post(JSON.stringify(rpc("initialize", { protocolVersion: "2025-06-18" })))).status).toBe(200);
    expect(checkRateLimit).not.toHaveBeenCalled();
    const res = await post(JSON.stringify(rpc("tools/call", { name: "get_credit_balance", arguments: {} }, 7)));
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ id: 7, error: { code: -32000 } });
    expect(checkRateLimit).toHaveBeenCalledWith("api:k1");
    // A notification (no id) gets the status but no JSON-RPC body.
    const note = await post(JSON.stringify({ jsonrpc: "2.0", method: "tools/call", params: { name: "get_credit_balance", arguments: {} } }));
    expect(note.status).toBe(429);
    expect(await note.text()).toBe("");
  });

  it("401 with WWW-Authenticate and JSON-RPC error", async () => {
    vi.mocked(authenticateApiKey).mockResolvedValue({ status: 401, code: "missing_api_key", message: "Send your key" });
    const res = await post(JSON.stringify(rpc("ping")));
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe(
      'Bearer resource_metadata="https://helavoice.lk/.well-known/oauth-protected-resource/api/mcp"'
    );
    expect(await res.json()).toEqual({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Send your key" } });
  });

  it("401 for a rejected OAuth token says invalid_token so the client refreshes", async () => {
    vi.mocked(authenticateApiKey).mockResolvedValue({ status: 401, code: "invalid_token", message: "Expired" });
    const res = await post(JSON.stringify(rpc("ping")));
    expect(res.headers.get("www-authenticate")).toBe(
      'Bearer error="invalid_token", resource_metadata="https://helavoice.lk/.well-known/oauth-protected-resource/api/mcp"'
    );
  });

  it("invalid JSON → -32700", async () => {
    const res = await post("{nope");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ jsonrpc: "2.0", id: null, error: { code: -32700 } });
  });

  it("array body → -32600", async () => {
    const res = await post(JSON.stringify([rpc("ping")]));
    expect(await res.json()).toMatchObject({ id: null, error: { code: -32600 } });
  });

  it("notification → 202 empty", async () => {
    const res = await post(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }));
    expect(res.status).toBe(202);
    expect(await res.text()).toBe("");
  });

  it("request → 200 JSON no-store", async () => {
    const res = await post(JSON.stringify(rpc("ping")));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.json()).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
  });

  it("GET and DELETE → 405", async () => {
    expect((await route.GET()).status).toBe(405);
    expect((await route.DELETE()).status).toBe(405);
  });
});

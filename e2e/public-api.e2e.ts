import fs from "node:fs";
import { test, expect, API_KEY, fixture } from "./helpers";

// Public developer API (/api/v1) and MCP endpoint (/api/mcp).

const rpc = (method: string, params: object = {}) => ({ jsonrpc: "2.0", id: 1, method, params });

test.describe("auth rejection @public", () => {
  test("GET /api/v1/credits without a key → 401", async ({ request }) => {
    const res = await request.get("/api/v1/credits");
    expect(res.status()).toBe(401);
    expect(JSON.stringify(await res.json())).toContain("missing_api_key");
  });

  test("GET /api/v1/credits with a revoked/unknown key → 401", async ({ request }) => {
    const res = await request.get("/api/v1/credits", {
      headers: { Authorization: "Bearer hv_live_e2e_not_a_real_key_000000000000" },
    });
    expect(res.status()).toBe(401);
  });

  test("POST /api/v1/transcribe without a key → 401 (before reading the body)", async ({ request }) => {
    const res = await request.post("/api/v1/transcribe", { data: { audio_url: "https://example.com/a.mp3" } });
    expect(res.status()).toBe(401);
  });

  test("POST /api/mcp without a key → 401 + WWW-Authenticate", async ({ request }) => {
    const res = await request.post("/api/mcp", { data: rpc("tools/list") });
    expect(res.status()).toBe(401);
    expect(res.headers()["www-authenticate"]).toContain("Bearer");
  });

  test("POST /api/mcp from a foreign Origin → 403", async ({ request }) => {
    const res = await request.post("/api/mcp", {
      data: rpc("tools/list"),
      headers: { Origin: "https://evil.example" },
    });
    expect(res.status()).toBe(403);
  });

  test("GET /api/v1/openapi.json is public", async ({ request }) => {
    const res = await request.get("/api/v1/openapi.json");
    expect(res.status()).toBe(200);
    const spec = await res.json();
    expect(spec.openapi).toMatch(/^3\./);
    const paths = Object.keys(spec.paths).join(" ");
    expect(paths).toContain("/transcribe");
    expect(paths).toContain("/credits");
  });
});

test.describe("with E2E_API_KEY (free calls only)", () => {
  test.skip(!API_KEY, "Set E2E_API_KEY in .env.e2e");
  const auth = { Authorization: `Bearer ${API_KEY}` };

  test("GET /api/v1/credits returns the balance", async ({ request }) => {
    const res = await request.get("/api/v1/credits", { headers: auth });
    expect(res.status()).toBe(200);
    expect(typeof (await res.json()).credits).toBe("number");
  });

  test("MCP initialize + tools/list", async ({ request }) => {
    const init = await request.post("/api/mcp", { headers: auth, data: rpc("initialize", { protocolVersion: "2025-06-18" }) });
    expect(init.status()).toBe(200);
    expect((await init.json()).result.serverInfo.name).toBe("helavoice");

    const list = await request.post("/api/mcp", { headers: auth, data: rpc("tools/list") });
    const names = (await list.json()).result.tools.map((t: { name: string }) => t.name);
    expect(names).toEqual(expect.arrayContaining(["transcribe_audio", "get_credit_balance"]));
  });

  test("MCP get_credit_balance tool call", async ({ request }) => {
    const res = await request.post("/api/mcp", {
      headers: auth,
      data: rpc("tools/call", { name: "get_credit_balance", arguments: {} }),
    });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.error).toBeUndefined();
    expect(JSON.stringify(body.result)).toMatch(/\d/);
  });

  // Costs 1 credit + a Gemini call: opt-in only.
  test("POST /api/v1/transcribe with a 2 s file @live", async ({ request }) => {
    const res = await request.post("/api/v1/transcribe", {
      headers: auth,
      multipart: {
        file: { name: "tone.wav", mimeType: "audio/wav", buffer: fs.readFileSync(fixture("tone.wav")) },
      },
      timeout: 120_000,
    });
    expect(res.status(), await res.text()).toBe(200);
    expect(typeof (await res.json()).text).toBe("string");
  });
});

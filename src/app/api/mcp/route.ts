import { privateJson } from "@/lib/api-response";
import { isApiError } from "@/lib/api/keys";
import { authenticateMcp, resourceMetadataUrl } from "@/lib/api/oauth";
import { fetchAudioUrl } from "@/lib/api/audio-input";
import { getCredits, transcribeForApi } from "@/lib/api/transcribe-core";
import { speakForApi } from "@/lib/api/tts-core";
import { handleMcpMessage, rpcError } from "@/lib/api/mcp";
import { checkRateLimit } from "@/lib/rate-limit";

// Browsers send Origin; server-side MCP clients don't. Browser calls are allowed only from our own site
// and from localhost (MCP Inspector and local testing tools).
const ALLOWED_ORIGINS = new Set(["https://helavoice.lk", "https://www.helavoice.lk"]);
const isAllowedOrigin = (origin: string) =>
  ALLOWED_ORIGINS.has(origin) || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && !isAllowedOrigin(origin)) {
    return privateJson(rpcError(null, -32001, "Origin not allowed"), { status: 403 });
  }

  const siteOrigin = new URL(request.url).origin;
  const auth = await authenticateMcp(request);
  if (isApiError(auth)) {
    const res = privateJson(rpcError(null, -32001, auth.message), { status: auth.status });
    // resource_metadata starts OAuth discovery in clients like ChatGPT; API-key clients ignore it.
    if (auth.status === 401) {
      const err = auth.code === "invalid_token" ? 'error="invalid_token", ' : "";
      res.headers.set("WWW-Authenticate", `Bearer ${err}resource_metadata="${resourceMetadataUrl(siteOrigin)}"`);
    }
    return res;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return privateJson(rpcError(null, -32700, "Parse error"));
  }
  if (Array.isArray(body)) return privateJson(rpcError(null, -32600, "Batch requests are not supported"));

  // Only tool calls count against the per-key (or, for OAuth, per-user) limit; handshake and listing messages stay free.
  if ((body as { method?: unknown } | null)?.method === "tools/call" && !(await checkRateLimit(`api:${auth.keyId}`))) {
    const id = (body as { id?: unknown }).id;
    // A notification (no id) gets no JSON-RPC reply, only the status.
    if (id === undefined) return new Response(null, { status: 429 });
    return privateJson(rpcError(typeof id === "string" || typeof id === "number" ? id : null, -32000, "Too many requests. Please slow down and try again."), { status: 429 });
  }

  const reply = await handleMcpMessage(body, {
    auth,
    transcribe: transcribeForApi,
    fetchAudio: fetchAudioUrl,
    getCredits,
    speak: speakForApi,
    origin: siteOrigin,
  });
  return reply ? privateJson(reply) : new Response(null, { status: 202 });
}

// No server-initiated SSE stream and no sessions.
const notAllowed = () => new Response(null, { status: 405, headers: { Allow: "POST" } });
export async function GET() {
  return notAllowed();
}
export async function DELETE() {
  return notAllowed();
}

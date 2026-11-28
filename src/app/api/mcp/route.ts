import { privateJson } from "@/lib/api-response";
import { authenticateApiKey, isApiError } from "@/lib/api/keys";
import { fetchAudioUrl } from "@/lib/api/audio-input";
import { getCredits, transcribeForApi } from "@/lib/api/transcribe-core";
import { handleMcpMessage, rpcError } from "@/lib/api/mcp";
import { checkRateLimit } from "@/lib/rate-limit";

export async function POST(request: Request) {
  const auth = await authenticateApiKey(request);
  if (isApiError(auth)) {
    const res = privateJson(rpcError(null, -32001, auth.message), { status: auth.status });
    if (auth.status === 401) res.headers.set("WWW-Authenticate", "Bearer");
    return res;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return privateJson(rpcError(null, -32700, "Parse error"));
  }
  if (Array.isArray(body)) return privateJson(rpcError(null, -32600, "Batch requests are not supported"));

  const reply = await handleMcpMessage(body, { auth, transcribe: transcribeForApi, fetchAudio: fetchAudioUrl, getCredits, rateLimit: checkRateLimit });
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

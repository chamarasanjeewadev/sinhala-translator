import { isApiError, type ApiAuth } from "@/lib/api/keys";
import type { fetchAudioUrl } from "@/lib/api/audio-input";
import type { getCredits, transcribeForApi } from "@/lib/api/transcribe-core";
import type { speakForApi } from "@/lib/api/tts-core";
import { TTS_CHARS_PER_CREDIT, TTS_FREE_CHARS, TTS_MAX_CHARS, TTS_VOICES, TTS_VOICE_GENDER } from "@/lib/text-to-speech";

// Hand-rolled MCP (JSON-RPC 2.0) over the Streamable HTTP transport, JSON responses only (no SSE, no sessions).

export type McpContext = {
  auth: ApiAuth;
  transcribe: typeof transcribeForApi;
  fetchAudio: typeof fetchAudioUrl;
  getCredits: typeof getCredits;
  speak: typeof speakForApi;
  /** Site origin for links in tool results, e.g. https://helavoice.lk */
  origin: string;
};

const MALE_VOICES = TTS_VOICES.filter((v) => TTS_VOICE_GENDER[v] === "male").join(", ");

type Id = string | number | null;

const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const TOOLS = [
  {
    name: "transcribe_audio",
    title: "Transcribe Sinhala audio",
    description:
      "Transcribe Sinhala speech to Sinhala text. audio_url must be a public https link to an audio file " +
      "(OGG/Opus WhatsApp notes, MP3, M4A, WAV, FLAC, WebM, AAC; max 14 MB). Costs 1 credit per started minute of audio.",
    inputSchema: {
      type: "object",
      properties: {
        audio_url: { type: "string", description: "Public https URL of the audio file (max 14 MB)." },
        conversation: { type: "boolean", description: "Label speakers in a multi-speaker conversation. Default false." },
        timestamps: { type: "boolean", description: "Add timestamps to the transcript. Default false." },
      },
      required: ["audio_url"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        id: { type: ["string", "null"], description: "Saved transcription id, or null if saving failed." },
        text: { type: "string", description: "The Sinhala transcript." },
        duration_seconds: { type: "number", description: "Measured audio length in seconds." },
        credits_used: { type: "number", description: "Credits charged for this transcription." },
        credits_remaining: { type: "number", description: "Credit balance after this transcription." },
      },
      required: ["id", "text", "duration_seconds", "credits_used", "credits_remaining"],
      additionalProperties: false,
    },
  },
  {
    name: "text_to_speech",
    title: "Sinhala text to speech",
    description:
      "Turn Sinhala text into natural Sinhala speech. Returns audio_url, a link to a WAV file that can be downloaded " +
      `for 24 hours. Max ${TTS_MAX_CHARS} characters per call. Each account gets ${TTS_FREE_CHARS} free characters, ` +
      `then 1 credit per started ${TTS_CHARS_PER_CREDIT} characters.`,
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: `Sinhala text to speak (max ${TTS_MAX_CHARS} characters).` },
        voice: {
          type: "string",
          enum: [...TTS_VOICES],
          description: `Voice name. Default Kore (female). Male voices: ${MALE_VOICES}.`,
        },
      },
      required: ["text"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        audio_url: { type: "string", description: "Link to the WAV file (24 kHz mono). Expires after 24 hours." },
        duration_seconds: { type: "number", description: "Length of the speech in seconds." },
        characters: { type: "number", description: "Characters spoken." },
        voice: { type: "string", description: "Voice used." },
        credits_used: { type: "number", description: "Credits charged (0 while free characters last)." },
        credits_remaining: { type: "number", description: "Credit balance after this request." },
        expires_at: { type: "string", description: "When the audio link stops working (ISO 8601)." },
      },
      required: ["audio_url", "duration_seconds", "characters", "voice", "credits_used", "credits_remaining", "expires_at"],
      additionalProperties: false,
    },
  },
  {
    name: "get_credit_balance",
    title: "Get credit balance",
    description: "Return the HelaVoice credit balance of the connected account. 1 credit = 1 started minute of transcription.",
    inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
    annotations: { readOnlyHint: true },
    outputSchema: {
      type: "object",
      properties: { credits: { type: "number", description: "Remaining credits." } },
      required: ["credits"],
      additionalProperties: false,
    },
  },
];

export const rpcError = (id: Id, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
const ok = (id: Id, result: unknown) => ({ jsonrpc: "2.0", id, result });
const toolError = (text: string) => ({ content: [{ type: "text", text }], isError: true });

async function callTool(name: unknown, args: unknown, ctx: McpContext): Promise<object | null> {
  const a = (args ?? {}) as Record<string, unknown>;
  if (typeof a !== "object" || Array.isArray(a)) return toolError("arguments must be an object.");

  if (name === "transcribe_audio") {
    const { audio_url, conversation, timestamps } = a;
    if (typeof audio_url !== "string" || !audio_url) return toolError("audio_url is required and must be a string.");
    if (conversation !== undefined && typeof conversation !== "boolean") return toolError("conversation must be a boolean.");
    if (timestamps !== undefined && typeof timestamps !== "boolean") return toolError("timestamps must be a boolean.");
    const audio = await ctx.fetchAudio(audio_url);
    if (isApiError(audio)) return toolError(audio.message);
    const result = await ctx.transcribe({
      auth: ctx.auth,
      audio,
      conversation: conversation === true,
      timestamps: timestamps === true,
      client: "mcp",
    });
    if (isApiError(result)) return toolError(result.message);
    return { content: [{ type: "text", text: result.text }], structuredContent: result };
  }

  if (name === "text_to_speech") {
    const { text, voice } = a;
    if (typeof text !== "string" || !text.trim()) return toolError("text is required and must be a non-empty string.");
    if (voice !== undefined && typeof voice !== "string") return toolError("voice must be a string.");
    const result = await ctx.speak({ auth: ctx.auth, text, voice, origin: ctx.origin });
    if (isApiError(result)) return toolError(result.message);
    const summary =
      `Audio ready (${result.duration_seconds} s, voice ${result.voice}): ${result.audio_url}\n` +
      `${result.credits_used} credits used, ${result.credits_remaining} left. The link works for 24 hours.`;
    return { content: [{ type: "text", text: summary }], structuredContent: result };
  }

  if (name === "get_credit_balance") {
    const credits = await ctx.getCredits(ctx.auth.userId);
    if (isApiError(credits)) return toolError(credits.message);
    return { content: [{ type: "text", text: `${credits} credits` }], structuredContent: { credits } };
  }

  return null; // unknown tool
}

/** Handle one JSON-RPC message. Returns null for notifications (caller replies 202). */
export async function handleMcpMessage(msg: unknown, ctx: McpContext): Promise<object | null> {
  if (typeof msg !== "object" || msg === null || Array.isArray(msg)) return rpcError(null, -32600, "Invalid Request");
  const m = msg as Record<string, unknown>;
  const id: Id = typeof m.id === "string" || typeof m.id === "number" ? m.id : null;
  if (m.jsonrpc !== "2.0" || typeof m.method !== "string") return rpcError(id, -32600, "Invalid Request");
  if (!("id" in m)) return null; // notification (or a client response): nothing to reply

  const params = (m.params ?? {}) as Record<string, unknown>;
  switch (m.method) {
    case "initialize": {
      const requested = params.protocolVersion;
      return ok(id, {
        protocolVersion:
          typeof requested === "string" && SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "helavoice", version: "1.1.0" },
        instructions:
          "Sinhala speech-to-text (1 credit per started minute) and Sinhala text-to-speech " +
          `(${TTS_FREE_CHARS} free characters, then 1 credit per started ${TTS_CHARS_PER_CREDIT} characters).`,
      });
    }
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, { tools: TOOLS });
    case "tools/call": {
      const result = await callTool(params.name, params.arguments, ctx);
      return result ? ok(id, result) : rpcError(id, -32602, `Unknown tool: ${String(params.name)}`);
    }
    default:
      return rpcError(id, -32601, `Method not found: ${m.method}`);
  }
}

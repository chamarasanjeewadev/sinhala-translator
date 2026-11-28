// Hand-written OpenAPI 3.1 description of the public /api/v1 REST API.
const errorResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
});

export const OPENAPI_SPEC = {
  openapi: "3.1.0",
  info: {
    title: "HelaVoice API",
    version: "1.0.0",
    description:
      "Transcribe Sinhala audio (e.g. WhatsApp voice notes) to text. Billed in credits: 1 credit per started minute of audio.",
  },
  servers: [{ url: "https://helavoice.lk" }],
  security: [{ bearerAuth: [] }],
  paths: {
    "/api/v1/transcribe": {
      post: {
        operationId: "transcribeAudio",
        summary: "Transcribe an audio file",
        description:
          "Upload audio as multipart/form-data ('file' field), or send JSON with a public https 'audio_url'. Max 15 MB. Supported: ogg/opus, mp3, m4a/mp4, aac, wav, flac, webm.",
        requestBody: {
          required: true,
          content: {
            "multipart/form-data": {
              schema: {
                type: "object",
                required: ["file"],
                properties: {
                  file: { type: "string", format: "binary", description: "The audio file." },
                  conversation: { type: "string", enum: ["true", "false"], description: "Label speakers in a conversation." },
                  timestamps: { type: "string", enum: ["true", "false"], description: "Include timestamps in the text." },
                },
              },
            },
            "application/json": {
              schema: {
                type: "object",
                required: ["audio_url"],
                properties: {
                  audio_url: { type: "string", format: "uri", description: "Public https URL of the audio file." },
                  conversation: { type: "boolean", default: false, description: "Label speakers in a conversation." },
                  timestamps: { type: "boolean", default: false, description: "Include timestamps in the text." },
                },
              },
            },
          },
        },
        responses: {
          "200": {
            description: "Transcript.",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Transcript" } } },
          },
          "400": errorResponse("Invalid request, unsupported format, empty audio, or audio_url could not be fetched."),
          "401": errorResponse("Missing or invalid API key."),
          "402": errorResponse("Not enough credits."),
          "403": errorResponse("Account suspended."),
          "413": errorResponse("Audio exceeds 15 MB."),
          "429": errorResponse("Rate limited."),
          "500": errorResponse("Transcription or billing failed."),
          "503": errorResponse("Service temporarily unavailable."),
        },
      },
    },
    "/api/v1/credits": {
      get: {
        operationId: "getCredits",
        summary: "Get remaining credits",
        responses: {
          "200": {
            description: "Credit balance.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["credits"],
                  properties: { credits: { type: "integer", description: "Remaining credits (1 credit = 1 minute)." } },
                },
              },
            },
          },
          "401": errorResponse("Missing or invalid API key."),
          "403": errorResponse("Account suspended."),
          "503": errorResponse("Service temporarily unavailable."),
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", description: "API key: 'Authorization: Bearer hv_live_...'." },
    },
    schemas: {
      Transcript: {
        type: "object",
        required: ["id", "text", "duration_seconds", "credits_used", "credits_remaining"],
        properties: {
          id: { type: ["string", "null"], description: "Saved transcription id, or null if saving failed." },
          text: { type: "string", description: "Transcribed text (Sinhala)." },
          duration_seconds: { type: "integer", description: "Measured audio length." },
          credits_used: { type: "integer" },
          credits_remaining: { type: "integer" },
        },
      },
      Error: {
        type: "object",
        required: ["error"],
        properties: {
          error: {
            type: "object",
            required: ["code", "message"],
            properties: {
              code: {
                type: "string",
                description:
                  "Machine-readable code. Common: missing_api_key, invalid_api_key, account_suspended, invalid_request, invalid_url, url_fetch_failed, unsupported_format, empty_audio, file_too_large, insufficient_credits, rate_limited, billing_failed, not_configured, auth_unavailable, service_unavailable. Other codes may be added.",
              },
              message: { type: "string", description: "Human-readable message." },
            },
          },
        },
      },
    },
  },
} as const;

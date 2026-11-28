# Public API + MCP for Sinhala transcription — design

Date: 2026-11-28 · Status: awaiting approval

## Why
Business clients (first: a Sri Lankan marketing agency) want to send Sinhala audio,
mainly WhatsApp voice notes (OGG/Opus), from their own systems and get text back,
and to call it from AI assistants (ChatGPT, Claude). Today the only way in is a
Supabase session token that expires hourly, so no server can integrate.

## Goals
- Long-lived, revocable API keys tied to a normal HelaVoice account; same credits.
- REST endpoint: upload a file (or give a URL), get text back, credits deducted.
- MCP endpoint so MCP clients can call transcription as a tool.
- Public docs page + OpenAPI spec (also usable as a ChatGPT Custom GPT Action).

## Non-goals (v1)
- Self-serve key creation in the user dashboard (we issue keys from admin; we vet B2B clients).
- OAuth / ChatGPT "connector" sign-in. API key in a header only.
- Subtitles, translation, TTS over the API (transcription + balance only).
- Separate API pricing. API uses the same credit packs / B2B invoices.

## Anti-goals
- Billing that trusts a number the caller sends.
- Storing keys in plain text, or keys that can't be revoked.
- Changing the existing `/api/*` request/response shapes (shipped mobile app depends on them).

## Approaches considered
1. **Keys + `/api/v1` REST + MCP route, all inside hela-voice-web (chosen).**
   Reuses the existing whole-file transcription logic, credits RPCs, rate limiter and Sentry.
   One deploy. MCP is a small stateless JSON-RPC route.
2. Separate Worker for the API (like hela-voice-campaigns). Clean isolation but duplicates
   the Gemini/billing/settings code, or forces a shared package. More to keep in sync.
3. OAuth-based MCP for ChatGPT connectors. What ChatGPT's connector UI expects, but it is a
   full OAuth authorization server: much bigger build, unclear demand. Revisit if asked.

## Design

### API keys
- Table `api_keys`: `id uuid`, `user_id → profiles`, `name`, `key_prefix` (first 12 chars,
  for display), `key_hash` (SHA-256 hex, unique), `created_at`, `last_used_at`, `revoked_at`.
  RLS on, no policies for anon/authenticated (service role only).
- Key format: `hv_live_` + 32 random base62 chars (Web Crypto). Shown once on creation.
- Auth: `Authorization: Bearer hv_live_…`. Hash → lookup non-revoked row via admin client →
  load profile; reject if `is_blocked`. Update `last_used_at` (best effort).
- Issued and revoked in **hela-voice-admin** on the user detail page (create → show once; list; revoke).
  All actions behind `assertAdmin()`.

### Billing (the security fix)
- The caller does **not** supply duration. We measure it from Gemini's response:
  `usageMetadata.promptTokensDetails` AUDIO token count ÷ 25 tokens/sec (measured from generateContent usage, 2026-11-28; countTokens reports 32/s but billing uses generateContent). Credits = ceil(min/1).
- Before calling Gemini: require ≥1 credit, plus an upper-bound estimate from file size
  (Opus voice ~16 kbps ⇒ bytes/2000 s, capped) so a client with 1 credit can't push a 2-hour file.
  Reject with 402 when the estimate exceeds the balance.
- After: deduct measured credits via `deduct_n_credits` (service role). If deduction fails
  (balance drained concurrently), return 402 and **no transcript** (API only; the app's
  "never bill-and-lose" rule stays for the app).
- If AUDIO token detail is missing, fall back to the size-based estimate.
- Per-key rate limit with existing `TRANSCRIBE_RATE_LIMITER`, key `api:<key id>`.
- `gemini_usage` rows tagged as client `api` (existing feature/client tagging).

### REST (`/api/v1`)
- `POST /api/v1/transcribe` — `multipart/form-data` with `file`, **or** JSON `{ "audio_url": "https://…" }`.
  Optional `conversation`, `timestamps` booleans. Allowed MIME list = existing one (incl. `audio/ogg`).
  Max 15 MB. Response: `{ id, text, duration_seconds, credits_used, credits_remaining }`.
  Saved to `transcriptions` so it shows in the user's library.
- `GET /api/v1/credits` — `{ credits }`.
- Errors: `{ error: { code, message } }` with 400/401/402/403/413/429/500 via `toClientError`.
- `GET /api/v1/openapi.json` — static OpenAPI 3.1 spec.
- URL fetch: https only, 15 MB cap enforced while streaming, 30 s timeout, content-type checked.

### MCP (`/api/mcp`)
- Streamable HTTP, stateless, JSON responses (no SSE). Handles `initialize`, `tools/list`,
  `tools/call`, `ping`; notifications get 202. Same Bearer API key.
- Tools: `transcribe_audio({ audio_url, conversation?, timestamps? })`, `get_credit_balance()`.
  Audio by URL only (MCP clients can't practically pass binary).
- Hand-rolled (~100 lines); no new dependency.

### Shared core
Extract the transcribe/bill/save logic from `api/transcribe/full/route.ts` into
`src/lib/api/transcribe-core.ts`, used by `/api/v1/transcribe` and MCP. `/api/transcribe/full`
keeps its current behaviour and contract untouched.

### Docs
`/developers` page (en; si later): get a key (contact us), auth, curl examples
(WhatsApp OGG upload, URL), MCP config snippet for Claude/other clients, ChatGPT
Custom GPT Action via the OpenAPI URL, errors, limits, billing rule. Linked from footer + sitemap.

## Constraints
- Cloudflare Workers runtime: fetch + Web Crypto only.
- Credits only through RPCs; `credit_transactions` type set must not be altered.
- Migration applied to prod by us (`supabase db query`).

## Left to the builder
- Exact file layout, helper names, test split (unit tests for key hashing/auth, duration
  maths, MCP JSON-RPC dispatch, URL fetch guard).
- Docs page styling within the existing Hallmark design.

## Known follow-up (not in v1)
The app endpoint `/api/transcribe/full` still bills by client-declared duration; it is
only reachable with a user session, so lower risk. Apply the same measured billing later.

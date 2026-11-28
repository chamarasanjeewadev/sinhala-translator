# Public API + MCP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let business clients transcribe Sinhala audio with a long-lived API key over REST and MCP, billed in credits measured server-side.

**Architecture:** New `api_keys` table (hash only). `src/lib/api/*` holds key auth, duration/billing maths, URL fetch guard and one shared `transcribeForApi()` core; thin routes `/api/v1/*` and `/api/mcp` call it. Keys are issued/revoked from hela-voice-admin's user page. Existing `/api/transcribe/*` routes are untouched.

**Tech Stack:** Next.js 16 route handlers on Cloudflare Workers (OpenNext), Supabase (service-role client), Gemini via existing `transcribeAudio()`, Vitest; admin = TanStack Start server fns.

**Spec:** `docs/superpowers/specs/2026-11-28-public-api-mcp-design.md`

## Global Constraints

- Runtime: Workers — `fetch` + Web Crypto only; no new npm dependencies.
- Key format `hv_live_` + 32 base62 chars; store SHA-256 hex only; show plaintext once.
- Caller never supplies duration. Billing = ceil(audioSeconds / 60), min 1. audioSeconds = Gemini AUDIO prompt tokens ÷ 25 (generateContent reports 25 tokens/s; measured 2026-11-28).
- Credits only via `deduct_n_credits(p_user_id, p_amount, p_description)` (service role has EXECUTE; verified live 2026-11-28). Do not alter `credit_transactions` types.
- Max upload/URL body 15 MB (15 * 1024 * 1024 bytes). Allowed MIME = the `ALLOWED_MIME_TYPES` set in `src/app/api/transcribe/full/route.ts` (move it to a shared export; route keeps behaviour).
- `gemini_usage` rows: `feature = 'transcription'`, `client = 'api'` (or `'mcp'`).
- Error body for `/api/v1/*`: `{ "error": { "code": string, "message": string } }`.
- Do not change request/response shapes of any existing `/api/*` route.
- Migrations: new `supabase-migration-2026-11-api-keys.sql`; apply with `npx -y supabase@latest db query --yes --remote=qzdoglwptecyjphnfsch -f <file>`, then `rm -rf supabase/.temp`.
- hela-voice-web has unrelated uncommitted changes: `git add` only the files each task names.

## Review Focus

1. Revoked key, blocked account, or key for a deleted user → 401/403, never a transcript.
2. Balance too low for the measured duration → 402, no transcript, nothing deducted.
3. `audio_url` pointing at http://, a 500, an HTML page, or a >15 MB / endless stream → 400/413 without buffering past the cap.
4. MCP client sending a notification (no `id`) or a batch/unknown method → 202 / JSON-RPC `-32601`, never a 500.
5. Gemini returns no `promptTokensDetails` → fallback billing from bytes, still ≥1 credit.

---

### Task 1: `api_keys` table

**Files:**
- Create: `supabase-migration-2026-11-api-keys.sql`

- [ ] **Step 1: Write migration**
  `create table public.api_keys (id uuid pk default gen_random_uuid(), user_id uuid not null references public.profiles(id) on delete cascade, name text not null check (length(name) between 1 and 80), key_prefix text not null, key_hash text not null unique, created_at timestamptz not null default now(), last_used_at timestamptz, revoked_at timestamptz);`
  index on `(user_id)`; `alter table … enable row level security;` no policies; `revoke all on public.api_keys from anon, authenticated;`
- [ ] **Step 2: Apply to prod** (command in Global Constraints). Expected: success.
- [ ] **Step 3: Verify** `select relrowsecurity from pg_class where relname='api_keys'` → `true`; anon has no SELECT (`has_table_privilege('anon','public.api_keys','select')` → false).
- [ ] **Step 4: Commit** `git add supabase-migration-2026-11-api-keys.sql && git commit -m "feat(api): api_keys table"`

### Task 2: Key generation + authentication

**Files:**
- Create: `src/lib/api/keys.ts`, `src/lib/__tests__/api-keys.test.ts`

**Interfaces:**
- Produces:
  - `generateApiKey(): Promise<{ key: string; prefix: string; hash: string }>`; `prefix = key.slice(0, 12)`.
  - `hashApiKey(key: string): Promise<string>` (SHA-256 lowercase hex).
  - `type ApiAuth = { userId: string; keyId: string }`
  - `authenticateApiKey(request: Request, db?: SupabaseClient): Promise<ApiAuth | ApiError>` where `ApiError = { status: number; code: string; message: string }` (export `isApiError(x): x is ApiError`).
  - `apiError(e: ApiError): Response` → JSON error body + status, uses `privateJson`.

- [ ] **Step 1: Failing tests**
  - `generateApiKey` key matches `/^hv_live_[A-Za-z0-9]{32}$/`, two calls differ, `hash === await hashApiKey(key)`.
  - `hashApiKey("abc")` === `"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"`.
  - `authenticateApiKey`: missing header → `{status:401, code:"missing_api_key"}`; `Bearer eyJ…` (not `hv_live_`) → 401 `invalid_api_key`; unknown hash → 401 `invalid_api_key`; row with `revoked_at` → 401 `invalid_api_key`; profile `is_blocked` → 403 `account_suspended`; valid → `{userId, keyId}`. Use a small fake `db` object whose `.from().select().eq().maybeSingle()` returns fixtures.
- [ ] **Step 2: Run** `npx vitest run src/lib/__tests__/api-keys.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement.** Random chars via `crypto.getRandomValues` with rejection sampling over 62 chars (no modulo bias). Lookup: `api_keys` by `key_hash`, `revoked_at is null`, join-free second query on `profiles(is_blocked)`. Fire-and-forget `last_used_at = now()` update (catch + ignore). Default `db = createAdminClient()`.
- [ ] **Step 4: Run** tests → PASS.
- [ ] **Step 5: Commit** both files.

### Task 3: Duration + credit maths, Gemini audio tokens

**Files:**
- Create: `src/lib/api/billing.ts`, `src/lib/__tests__/api-billing.test.ts`
- Modify: `src/lib/gemini-transcribe.ts:30-36,155-164` — add optional `audioTokens?: number` to `GeminiUsage`, filled from `meta.promptTokensDetails?.find(d => d.modality === "AUDIO")?.tokenCount`.

**Interfaces:**
- Produces:
  - `AUDIO_TOKENS_PER_SECOND = 32`
  - `secondsFromAudioTokens(tokens: number | undefined | null): number | null`
  - `minSecondsFromBytes(bytes: number, mimeType: string): number` — lower bound (high bitrate) for the pre-check.
  - `typicalSecondsFromBytes(bytes: number, mimeType: string): number` — fallback billing.
  - `creditsForSeconds(seconds: number): number` = `Math.max(1, Math.ceil(seconds / 60))`.
  Byte rates (bytes/sec) — max / typical: ogg, webm 8000 / 2000; mp3, mpeg, mp4, m4a, x-m4a, aac 32000 / 8000; wav, x-wav 64000 / 32000; flac 96000 / 32000; unknown 64000 / 8000.

- [ ] **Step 1: Failing tests:** `secondsFromAudioTokens(2500)` → 100; `(undefined)` → null; `(0)` → null. `creditsForSeconds(0)` → 1, `(60)` → 1, `(61)` → 2. `minSecondsFromBytes(800_000,"audio/ogg")` → 100; `typicalSecondsFromBytes(200_000,"audio/ogg")` → 100; MIME with params (`"audio/ogg; codecs=opus"`) handled.
- [ ] **Step 2: Run** `npx vitest run src/lib/__tests__/api-billing.test.ts` → FAIL.
- [ ] **Step 3: Implement** both files.
- [ ] **Step 4: Run** tests → PASS; `npx tsc --noEmit -p .` → no new errors.
- [ ] **Step 5: Commit.**

### Task 4: Audio input (upload + URL guard)

**Files:**
- Create: `src/lib/api/audio-input.ts`, `src/lib/__tests__/api-audio-input.test.ts`
- Modify: `src/app/api/transcribe/full/route.ts:17-29` — import `ALLOWED_MIME_TYPES` from `src/lib/api/audio-input.ts` instead of the local const (behaviour identical).

**Interfaces:**
- Produces:
  - `ALLOWED_MIME_TYPES: Set<string>`, `MAX_AUDIO_BYTES = 15 * 1024 * 1024`
  - `type AudioInput = { bytes: Uint8Array; mimeType: string }` (mimeType normalised: lowercased, params stripped)
  - `readUpload(file: File): Promise<AudioInput | ApiError>`
  - `fetchAudioUrl(url: string, fetchImpl = fetch): Promise<AudioInput | ApiError>`
  - `toBase64(bytes: Uint8Array): string`

- [ ] **Step 1: Failing tests** (mock `fetchImpl`): non-https → 400 `invalid_url`; non-2xx → 400 `url_fetch_failed`; `text/html` → 400 `unsupported_format`; `content-length` > cap → 413 `file_too_large`; streamed body exceeding cap without content-length → 413 (assert reader was cancelled); `audio/ogg; codecs=opus` 10 bytes → `{mimeType:"audio/ogg"}`; `application/octet-stream` with URL ending `.ogg`/`.opus` → `audio/ogg` (WhatsApp media URLs often are octet-stream). `readUpload` same MIME/size rules, using `file.type` then extension fallback. `toBase64` round-trips.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** URL fetch: `AbortSignal.timeout(30_000)`, `redirect: "follow"`, read `body.getReader()` accumulating until cap. Extension map: ogg/opus→audio/ogg, mp3→audio/mpeg, m4a→audio/mp4, wav→audio/wav, flac→audio/flac, webm→audio/webm, aac→audio/aac.
- [ ] **Step 4: Run** tests + `npx vitest run` (whole suite) → PASS.
- [ ] **Step 5: Commit.**

### Task 5: Shared transcription core

**Files:**
- Create: `src/lib/api/transcribe-core.ts`, `src/lib/__tests__/api-transcribe-core.test.ts`

**Interfaces:**
- Consumes: Task 2 `ApiAuth`, `ApiError`; Task 3 billing fns; Task 4 `AudioInput`, `toBase64`; existing `transcribeAudio`, `getTranscriptionConfig`, `MAX_RETRIES`, `reportError`, `toClientError`, `checkRateLimit`, `createAdminClient`.
- Produces:
  - `type ApiTranscript = { id: string | null; text: string; duration_seconds: number; credits_used: number; credits_remaining: number }`
  - `transcribeForApi(args: { auth: ApiAuth; audio: AudioInput; conversation?: boolean; timestamps?: boolean; client: "api" | "mcp" }, deps?: Partial<Deps>): Promise<ApiTranscript | ApiError>` — `deps` lets tests inject `db`, `transcribe`, `rateLimit`.
  - `getCredits(userId: string, db?): Promise<number>`

Flow: rate limit `api:<keyId>` (429 `rate_limited`) → load `profiles.credits` → if `credits < creditsForSeconds(minSecondsFromBytes(...))` → 402 `insufficient_credits` → transcribe with retries (same as `full` route: `wholeFile: true`, `timeoutMs: 300_000`, admin model config, `apiKey: process.env.GOOGLE_CLOUD_API_KEY`) → seconds = `secondsFromAudioTokens(usage.audioTokens) ?? typicalSecondsFromBytes(...)` → insert `gemini_usage` (best effort, `feature:'transcription'`, `client`) → `deduct_n_credits` with description `API transcription: <n>s audio` → if not success: 402 `insufficient_credits`, **return no text** → insert `transcriptions` row (save failure → still return text, `id: null`).

- [ ] **Step 1: Failing tests** with fakes: happy path returns text, `credits_used` from audio tokens (2500 tokens → 100 s → 2 credits; 1525 tokens → 61 s → 2 credits) and calls deduct with 2; low balance pre-check → 402 and `transcribe` never called; deduct returns `success:false` → 402 and result has no `text`; no audioTokens → billed from typical bytes; transcribe throws on all attempts → error via `toClientError`, no deduct; rate limit false → 429.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit.**

### Task 6: REST routes + OpenAPI

**Files:**
- Create: `src/app/api/v1/transcribe/route.ts`, `src/app/api/v1/credits/route.ts`, `src/app/api/v1/openapi.json/route.ts`, `src/lib/api/openapi.ts`

**Interfaces:**
- Consumes: Tasks 2, 4, 5.
- `POST /api/v1/transcribe`: auth → if `content-type` starts with `multipart/form-data` read `file` + `conversation`/`timestamps` (`"true"`), else JSON `{ audio_url, conversation?, timestamps? }` → `transcribeForApi({client:"api"})` → 200 `ApiTranscript` or `apiError`. `export const maxDuration` not applicable on Workers; nothing to set.
- `GET /api/v1/credits` → `{ credits }`.
- `GET /api/v1/openapi.json` → `OPENAPI_SPEC` (OpenAPI 3.1, server `https://helavoice.lk`, bearer security scheme, both operations with `operationId` `transcribeAudio` / `getCredits`, request body for both multipart and JSON, response + error schemas). Public, `cache-control: public, max-age=3600`.

- [ ] **Step 1: Confirm middleware** `src/middleware.ts` skips `/api` (no change expected).
- [ ] **Step 2: Implement routes.**
- [ ] **Step 3: Verify locally** — `npm run dev`; create a key for a test account via SQL using `generateApiKey` output (insert hash only); run:
  `curl -s -H "Authorization: Bearer $KEY" localhost:3000/api/v1/credits` → `{"credits":N}`;
  `curl -s -H "Authorization: Bearer $KEY" -F file=@sample.ogg localhost:3000/api/v1/transcribe` → JSON with Sinhala `text`, `credits_used` ≥1;
  bad key → 401 body `{"error":{"code":"invalid_api_key",…}}`;
  `curl localhost:3000/api/v1/openapi.json | jq .openapi` → `"3.1.0"`.
  Use a real Sinhala OGG/Opus file (record one, or `ffmpeg -i <existing sinhala sample> -c:a libopus -b:a 16k sample.ogg`).
- [ ] **Step 4: Commit.**

### Task 7: MCP endpoint

**Files:**
- Create: `src/lib/api/mcp.ts`, `src/app/api/mcp/route.ts`, `src/lib/__tests__/api-mcp.test.ts`

**Interfaces:**
- Produces: `handleMcpMessage(msg: unknown, ctx: { auth: ApiAuth; transcribe: typeof transcribeForApi; fetchAudio: typeof fetchAudioUrl; getCredits: typeof getCredits }): Promise<object | null>` (null = notification → 202).
- Route: `POST` → auth (401 JSON-RPC error `{jsonrpc:"2.0", id:null, error:{code:-32001,message}}` with HTTP 401 + `WWW-Authenticate: Bearer`) → parse JSON (parse error `-32700`) → arrays: reply `-32600` → `handleMcpMessage` → 200 JSON or 202 empty. `GET` → 405. `DELETE` → 405.
- Protocol: `initialize` → `{ protocolVersion: <client's requested if in ["2025-06-18","2025-03-26","2024-11-05"] else "2025-06-18">, capabilities: { tools: {} }, serverInfo: { name: "helavoice", version: "1.0.0" }, instructions: "Sinhala speech-to-text. 1 credit per started minute." }`; `ping` → `{}`; `tools/list` → two tools with JSON Schemas; `tools/call`:
  - `transcribe_audio { audio_url: string (required), conversation?: boolean, timestamps?: boolean }` → `{ content: [{type:"text", text}], structuredContent: ApiTranscript }`; ApiError → `{ content:[{type:"text", text: message}], isError: true }`.
  - `get_credit_balance {}` → text `"<n> credits"` + `structuredContent: { credits }`.
  - unknown tool → JSON-RPC `-32602`; unknown method → `-32601`.

- [ ] **Step 1: Failing tests:** initialize echoes supported version and falls back for `"1999-01-01"`; notification (`{method:"notifications/initialized"}` no id) → null; `tools/list` names = `["transcribe_audio","get_credit_balance"]`; `tools/call transcribe_audio` with fake fetch+transcribe → text content; fetch ApiError → `isError: true`; missing `audio_url` → `isError: true`; unknown method → error `-32601`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Verify locally:** `curl -s localhost:3000/api/mcp -H "Authorization: Bearer $KEY" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'` → both tools; then `npx @modelcontextprotocol/inspector --cli http://localhost:3000/api/mcp --transport http --header "Authorization: Bearer $KEY" --method tools/list` → lists tools (proves a real client handshake works).
- [ ] **Step 6: Commit.**

### Task 8: Developer docs page

**Files:**
- Create: `src/app/[locale]/developers/page.tsx`
- Modify: `src/app/sitemap.ts` (add `/developers`, priority 0.6), `src/components/footer.tsx` (link "API & MCP" → `/developers`)

- [ ] **Step 1: Implement** a static server page in the existing site style (Hallmark tokens, existing components). Sections: Getting a key (contact hi@helavoice.lk / WhatsApp, keys are issued to business accounts), Authentication, Transcribe a WhatsApp voice note (curl multipart), Transcribe from URL (curl JSON), Response, Credits & billing (1 credit per started minute, measured by us, insufficient balance → 402 and nothing charged), Errors table (codes from Tasks 2/4/5), Limits (15 MB, rate limit), MCP (`https://helavoice.lk/api/mcp` + JSON config snippet with Authorization header), ChatGPT Custom GPT Action (import `https://helavoice.lk/api/v1/openapi.json`, auth: API key, Bearer). `generateMetadata` with title "HelaVoice API & MCP — Sinhala speech-to-text API". English copy for both locales (si translation later).
- [ ] **Step 2: Verify** in preview: page renders at `/developers` and `/si/developers`, no console errors, footer link works, `npm run lint` clean for touched files.
- [ ] **Step 3: Commit.**

### Task 9: Admin key management (hela-voice-admin)

**Files:**
- Create: `../hela-voice-admin/src/lib/api-keys.ts`, `../hela-voice-admin/src/lib/api-keys.test.ts`
- Modify: `../hela-voice-admin/src/routes/_authed/users/$userId.tsx` (new "API keys" section next to the grant-credits block, gated by `can(adminRole, "grantCredits")`)

**Interfaces:**
- Produces (server fns, each `assertAdmin()` + `can(session.role,"grantCredits")`):
  - `listApiKeys({ userId }) → { id, name, key_prefix, created_at, last_used_at, revoked_at }[]` (never the hash)
  - `createApiKey({ userId, name }) → { id, key }` — plaintext returned once.
  - `revokeApiKey({ id }) → { ok: true }` — sets `revoked_at = now()` where null.
  - Key generation logic duplicated as a tiny `generateKey()` in this file (separate repo; same format and SHA-256 hex) — test it matches the web format: regex + hash of `"abc"` constant from Task 2.
- UI: table of keys (prefix…, name, created, last used, status, Revoke button with confirm); "Create key" input (name) → dialog showing the key once with copy button and "won't be shown again".

- [ ] **Step 1: Failing test** for `generateKey` → **Step 2** run `npm run test` FAIL → **Step 3** implement fns + UI → **Step 4** tests PASS, `npm run generate-routes` not needed (no new route).
- [ ] **Step 5: Verify** in admin dev (`npm run dev`): create key for a test user, copy it, call web `/api/v1/credits` with it → 200; revoke → same call 401.
- [ ] **Step 6: Commit** in hela-voice-admin.

### Task 10: End-to-end check, review, deploy gate

- [ ] **Step 1:** Full suites: web `npm run test && npm run lint`, admin `npm run test`.
- [ ] **Step 2:** Independent reviewer subagent checks the diff against the spec + Review Focus (security: key handling, billing, URL fetch, MCP errors).
- [ ] **Step 3:** Ask the user before deploying web + admin (`npm run deploy` in each, Cloudflare account per memory). After deploy: repeat Task 6/7 curl checks against `https://helavoice.lk`, revoke the test key.

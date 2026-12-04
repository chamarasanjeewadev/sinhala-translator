import * as Sentry from "@sentry/cloudflare";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { createAdminClient } from "@/lib/supabase/admin";
import { cleanDetail, errorText, featureOf } from "@/lib/problem-events";

/** Machine codes the client maps to a localized, user-facing message. */
export type ClientErrorCode = "SERVICE_BUSY" | "GENERATION_FAILED";

export interface ClientError {
  /** Safe, generic message — never contains provider or internal detail. */
  message: string;
  /** Code the client maps to a localized message. */
  code: ClientErrorCode;
  /** Suggested HTTP status for the response. */
  status: number;
}

interface ReportContext {
  /** Route or operation name — used as a Sentry tag. */
  route: string;
  /** Any additional structured context (userId, chunkIndex, model, …). */
  [key: string]: unknown;
}

/**
 * Log an error to Sentry (with contextual tags) and the Workers console.
 * Never throws and never rejects, so it is safe to call in a request path
 * without wrapping it in try/catch. When Sentry has no DSN (local dev /
 * preview) capture is a silent no-op.
 */
export function reportError(error: unknown, context: ReportContext): void {
  const { route, ...extra } = context;
  try {
    Sentry.captureException(error, { tags: { route }, extra });
  } catch {
    // Sentry not initialised — ignore, still logged below.
  }
  console.error(`[${route}]`, error);
  // Sentry has no DSN in production, so problem_events is where server failures can be queried.
  const { userId, ...rest } = extra;
  const write = recordProblem({
    source: "server",
    event: "server_error",
    feature: featureOf(route),
    userId: typeof userId === "string" ? userId : null,
    detail: { route, message: errorText(error), ...rest },
  });
  try {
    getCloudflareContext().ctx.waitUntil(write);
  } catch {
    // Not on Workers (tests, local node): the write just runs unawaited.
  }
}

export interface ProblemEvent {
  source: "client" | "server";
  event: string;
  feature: string;
  userId?: string | null;
  client?: string | null;
  path?: string | null;
  detail?: unknown;
}

/**
 * Store a problem a user hit in problem_events (service role; RLS keeps it
 * private). Never throws, and is inert without Supabase admin credentials.
 */
export async function recordProblem(e: ProblemEvent): Promise<void> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  try {
    const { error } = await createAdminClient()
      .from("problem_events")
      .insert({
        source: e.source,
        event: e.event.slice(0, 40),
        feature: e.feature.slice(0, 40),
        user_id: e.userId ?? null,
        client: e.client ?? null,
        path: e.path?.slice(0, 100) ?? null,
        detail: cleanDetail(e.detail),
      });
    if (error) console.error("problem_events insert failed:", error.message);
  } catch (err) {
    console.error("problem_events insert failed:", err);
  }
}

// Provider signatures that mean "temporary — try again later", not a user
// error. Covers Gemini 429 "prepayment credits are depleted", quota exhaustion,
// rate limits, and upstream unavailability.
const SERVICE_BUSY_PATTERN =
  /\b429\b|\b503\b|too many requests|resource[_ ]?exhausted|quota|prepayment|depleted|rate.?limit|overloaded|unavailable/i;

// Worth retrying: rate limits, 5xx and network failures. Timeouts and 4xx are not
// (a timed-out whole-file call already cost a full Gemini job).
const TRANSIENT_PATTERN =
  /\b(429|500|502|503|504)\b|too many requests|resource[_ ]?exhausted|overloaded|unavailable|internal error|fetch failed|network|ECONNRESET/i;

export function isTransientProviderError(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  return !/timeout/i.test(raw) && TRANSIENT_PATTERN.test(raw);
}

// Web chunks are cheap, and blocked/empty Gemini candidates are often random, so retry everything
// except timeouts and 4xx client errors (Gemini "[400 Bad Request]", Speech-to-Text "(400)"), 429 aside.
export function isRetryableChunkError(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  return !/timeout/i.test(raw) && !/[[(]4(?!29)\d\d\b/.test(raw);
}

/**
 * Map an internal error to a SAFE, generic client payload. The raw error text
 * is never surfaced — only a fixed message plus a machine code. Report the real
 * error separately via {@link reportError}.
 */
export function toClientError(
  error: unknown,
  fallbackMessage = "Something went wrong. Please try again."
): ClientError {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  if (SERVICE_BUSY_PATTERN.test(raw)) {
    return {
      code: "SERVICE_BUSY",
      status: 503,
      message:
        "Our service is temporarily busy. Please try again in a few minutes.",
    };
  }
  return { code: "GENERATION_FAILED", status: 500, message: fallbackMessage };
}

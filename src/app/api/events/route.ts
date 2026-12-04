import { createClient } from "@/lib/supabase/server";
import { privateJson } from "@/lib/api-response";
import { checkRateLimit } from "@/lib/rate-limit";
import { clientPlatform } from "@/lib/client-platform";
import { recordProblem } from "@/lib/report-error";
import { PROBLEM_EVENTS, cleanDetail, featureOf } from "@/lib/problem-events";

/**
 * Browser-reported problems (failed runs, credit dead ends, sign-in errors),
 * forwarded by trackEvent() so we can see why first sessions fail. Works signed
 * out too (sign-in failures); attaches the user when there is a session.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { event?: unknown; path?: unknown; params?: unknown } | null;
  const event = typeof body?.event === "string" ? body.event : "";
  if (!PROBLEM_EVENTS.has(event)) return privateJson({ error: "Unknown event" }, { status: 400 });

  // Reuses the per-IP API limiter (300/min) under its own key: loose enough for carrier NAT
  // (many Sri Lankan mobile users share one IP), still caps a junk flood.
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  if (!(await checkRateLimit(`events:${ip}`, "API_IP_RATE_LIMITER"))) {
    return privateJson({ error: "Too many events" }, { status: 429 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const detail = cleanDetail(body?.params);
  await recordProblem({
    source: "client",
    event,
    feature: featureOf(typeof detail.feature === "string" ? detail.feature : event),
    userId: user?.id ?? null,
    client: clientPlatform(request.headers.get("user-agent")),
    path: typeof body?.path === "string" ? body.path : null,
    detail,
  });
  return privateJson({ ok: true });
}

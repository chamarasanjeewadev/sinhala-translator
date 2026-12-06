import { createAdminClient } from "@/lib/supabase/admin";
import { privateJson } from "@/lib/api-response";
import { checkRateLimit } from "@/lib/rate-limit";
import { reportError } from "@/lib/report-error";
import { memberFrom } from "@/lib/feature-requests-auth";
import { isUuid } from "@/lib/feature-requests";

// PUT = vote, DELETE = take the vote back. Both are idempotent: one vote per account per request.
// shortcut: throwaway free accounts can still pad a count; judge a big jump by who voted, not the total.

async function setVote(request: Request, params: Promise<{ id: string }>, on: boolean) {
  const member = await memberFrom(request);
  if (member instanceof Response) return member;
  if (!(await checkRateLimit(`feature-vote:${member.userId}`, "TRANSLATE_RATE_LIMITER"))) {
    return privateJson({ error: "Too many requests. Please wait a minute.", code: "RATE_LIMITED" }, { status: 429 });
  }

  const { id } = await params;
  if (!isUuid(id)) return privateJson({ error: "Not found", code: "NOT_FOUND" }, { status: 404 });
  try {
    const admin = createAdminClient();
    const { data: row, error } = await admin.from("feature_requests").select("status").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!row || row.status === "hidden") return privateJson({ error: "Not found", code: "NOT_FOUND" }, { status: 404 });

    const { error: voteError } = on
      ? await admin.from("feature_votes").upsert({ request_id: id, user_id: member.userId }, { onConflict: "request_id,user_id", ignoreDuplicates: true })
      : await admin.from("feature_votes").delete().eq("request_id", id).eq("user_id", member.userId);
    if (voteError) throw voteError;
    return privateJson({ ok: true });
  } catch (err) {
    reportError(err, { route: "feature-requests:vote", userId: member.userId });
    return privateJson({ error: "Could not save your vote" }, { status: 500 });
  }
}

export const PUT = (request: Request, ctx: { params: Promise<{ id: string }> }) => setVote(request, ctx.params, true);
export const DELETE = (request: Request, ctx: { params: Promise<{ id: string }> }) => setVote(request, ctx.params, false);

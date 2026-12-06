import { createClientFromRequest } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/admin";
import { privateJson } from "@/lib/api-response";
import { checkRateLimit } from "@/lib/rate-limit";
import { reportError, toClientError } from "@/lib/report-error";
import { notifyOwner, userEmail } from "@/lib/telegram";
import { memberFrom } from "@/lib/feature-requests-auth";
import { FEATURE_MAX_PER_USER, parseFeatureRequest, type FeatureBoard, type FeatureStatus } from "@/lib/feature-requests";

// The board is for signed-in users only (their suggestions are public to each other),
// so a signed-out caller just gets an empty board and a login prompt on the page.

const BOARD_LIMIT = 300;

export async function GET(request: Request) {
  const { supabase, bearerToken } = await createClientFromRequest(request);
  const {
    data: { user },
  } = await supabase.auth.getUser(bearerToken);
  if (!user) return privateJson({ signedIn: false, isAdmin: false, items: [] } satisfies FeatureBoard);

  try {
    const admin = createAdminClient();
    const { data: profile } = await admin.from("profiles").select("is_admin").eq("id", user.id).single();
    const isAdmin = !!profile?.is_admin;

    // shortcut: newest BOARD_LIMIT only (hidden ones excluded for members, so spam can't push real ones out);
    // page it or archive shipped/declined requests before the board gets that big.
    let query = admin
      .from("feature_requests")
      .select("id, key, title, description, status, created_at, feature_votes(count)")
      .order("created_at", { ascending: false })
      .limit(BOARD_LIMIT);
    if (!isAdmin) query = query.neq("status", "hidden"); // the owner sees hidden ones, to un-hide
    const [{ data: rows, error }, { data: mine, error: mineError }] = await Promise.all([
      query,
      admin.from("feature_votes").select("request_id").eq("user_id", user.id),
    ]);
    if (error) throw error;
    if (mineError) throw mineError;

    const voted = new Set((mine ?? []).map((v) => v.request_id as string));
    const items = (rows ?? [])
      .map((r) => ({
        id: r.id as string,
        key: (r.key as string | null) ?? null,
        title: r.title as string,
        description: (r.description as string | null) ?? null,
        status: r.status as FeatureStatus,
        votes: (r.feature_votes as { count: number }[] | null)?.[0]?.count ?? 0,
        votedByMe: voted.has(r.id as string),
      }))
      .sort((a, b) => b.votes - a.votes); // stable: ties stay newest-first
    return privateJson({ signedIn: true, isAdmin, items } satisfies FeatureBoard);
  } catch (err) {
    reportError(err, { route: "feature-requests:list", userId: user.id });
    return privateJson({ error: "Could not load the board" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const member = await memberFrom(request);
  if (member instanceof Response) return member;

  if (!(await checkRateLimit(`feature-requests:${member.userId}`, "TRANSLATE_RATE_LIMITER"))) {
    return privateJson({ error: "Too many requests. Please wait a minute.", code: "RATE_LIMITED" }, { status: 429 });
  }
  const parsed = parseFeatureRequest(await request.json().catch(() => null));
  if (!parsed) return privateJson({ error: "Please check the title and details.", code: "BAD_REQUEST" }, { status: 400 });

  try {
    const admin = createAdminClient();
    const { count, error: countError } = await admin
      .from("feature_requests")
      .select("id", { count: "exact", head: true })
      .eq("created_by", member.userId);
    if (countError) throw countError;
    // shortcut: read-then-insert, so parallel requests can slip past the cap; the rate limiter bounds it.
    if (!member.isAdmin && (count ?? 0) >= FEATURE_MAX_PER_USER) {
      return privateJson({ error: "Suggestion limit reached.", code: "FEATURE_LIMIT" }, { status: 429 });
    }

    const { data: created, error } = await admin
      .from("feature_requests")
      .insert({ ...parsed, created_by: member.userId })
      .select("id")
      .single();
    if (error) throw error;
    const { error: voteError } = await admin.from("feature_votes").insert({ request_id: created.id, user_id: member.userId });
    if (voteError) {
      await admin.from("feature_requests").delete().eq("id", created.id); // don't leave a 0-vote orphan
      throw voteError;
    }

    await notifyOwner(`New feature request: "${parsed.title}"\nfrom ${await userEmail(admin, member.userId)}`);
    return privateJson({ ok: true, id: created.id });
  } catch (err) {
    reportError(err, { route: "feature-requests:create", userId: member.userId });
    const { message, code, status } = toClientError(err, "Could not add your suggestion. Please try again.");
    return privateJson({ error: message, code }, { status });
  }
}

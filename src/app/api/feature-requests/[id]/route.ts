import { createAdminClient } from "@/lib/supabase/admin";
import { privateJson } from "@/lib/api-response";
import { reportError } from "@/lib/report-error";
import { memberFrom } from "@/lib/feature-requests-auth";
import { isFeatureStatus, isUuid } from "@/lib/feature-requests";

// Admin only: set a request's status ("hidden" takes spam off the board).
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const member = await memberFrom(request);
  if (member instanceof Response) return member;
  if (!member.isAdmin) return privateJson({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });

  const { id } = await params;
  if (!isUuid(id)) return privateJson({ error: "Not found", code: "NOT_FOUND" }, { status: 404 });
  const body = (await request.json().catch(() => null)) as { status?: unknown } | null;
  if (!isFeatureStatus(body?.status)) return privateJson({ error: "Invalid status", code: "BAD_REQUEST" }, { status: 400 });

  try {
    const { data, error } = await createAdminClient()
      .from("feature_requests")
      .update({ status: body.status })
      .eq("id", id)
      .select("id");
    if (error) throw error;
    if (!data?.length) return privateJson({ error: "Not found", code: "NOT_FOUND" }, { status: 404 });
    return privateJson({ ok: true });
  } catch (err) {
    reportError(err, { route: "feature-requests:status", userId: member.userId });
    return privateJson({ error: "Could not update the status" }, { status: 500 });
  }
}

import { createClientFromRequest } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/admin";
import { privateJson } from "@/lib/api-response";

/** The signed-in, not-blocked caller of a feature-request route, or the error response to return. */
export async function memberFrom(request: Request): Promise<{ userId: string; isAdmin: boolean } | Response> {
  const { supabase, bearerToken } = await createClientFromRequest(request);
  const {
    data: { user },
  } = await supabase.auth.getUser(bearerToken);
  if (!user) return privateJson({ error: "Unauthorized", code: "UNAUTHORIZED" }, { status: 401 });

  const { data: profile } = await createAdminClient().from("profiles").select("is_admin, is_blocked").eq("id", user.id).single();
  if (!profile || profile.is_blocked) return privateJson({ error: "Account suspended" }, { status: 403 });
  return { userId: user.id, isAdmin: !!profile.is_admin };
}

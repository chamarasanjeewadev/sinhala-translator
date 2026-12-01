import type { SupabaseClient } from "@supabase/supabase-js";
import { isOAuthAccessToken } from "./oauth-token";

/** The signed-in website user, or null, also when the cookie session was built from an OAuth-issued token. */
export async function getWebUser(supabase: SupabaseClient) {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return session && !isOAuthAccessToken(session.access_token) ? user : null;
}

/**
 * True when a Supabase access token was issued through our OAuth server (it carries a client_id claim).
 * Those tokens (ChatGPT and friends) are only for /api/mcp; the website and its API routes refuse them.
 * Only reads the payload, so call it on a token that was already verified, or where failing closed is fine.
 */
export function isOAuthAccessToken(jwt: string): boolean {
  try {
    const payload = JSON.parse(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return payload === null || typeof payload !== "object" || "client_id" in payload;
  } catch {
    return true; // unreadable: refuse
  }
}

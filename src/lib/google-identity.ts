/**
 * One-time nonce pair for Google Identity Services sign-in. Google embeds the hashed value in the ID token it
 * issues; Supabase hashes the raw value we hand it and compares, so a token replayed from elsewhere is rejected.
 */
export async function newNonce(): Promise<{ raw: string; hashed: string }> {
  const raw = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  const hashed = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return { raw, hashed };
}

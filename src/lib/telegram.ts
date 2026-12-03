// Owner alerts (payments, feedback) to a Telegram chat via a bot.
// Inert when TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID are unset. Never throws:
// an alert must not fail a webhook or a user's request.
export async function notifyOwner(text: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Plain text (no parse_mode) so user-written feedback can't break formatting.
      body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4000), disable_web_page_preview: true }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) console.error("Telegram alert failed:", res.status, (await res.text()).slice(0, 200));
  } catch (err) {
    console.error("Telegram alert failed:", err);
  }
}

/** Email for a user id, for alert text. Takes any Supabase client with profile read access. */
export async function userEmail(
  db: { from: (t: string) => any }, // eslint-disable-line @typescript-eslint/no-explicit-any
  userId: string
): Promise<string> {
  try {
    const { data } = await db.from("profiles").select("email").eq("id", userId).maybeSingle();
    return data?.email ?? userId;
  } catch {
    return userId; // an alert lookup must never fail a webhook
  }
}

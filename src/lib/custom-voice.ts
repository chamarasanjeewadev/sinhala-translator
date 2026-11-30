import { createAdminClient } from "@/lib/supabase/admin";

// tts_custom_voices is service-role only (see the 2026-11 own-voice migration):
// one row per user holding the Gemini voice_… id of their replicated voice.

export async function getCustomVoiceId(userId: string): Promise<string | null> {
  const { data, error } = await createAdminClient()
    .from("tts_custom_voices")
    .select("voice_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data?.voice_id ?? null;
}

/**
 * Creating a voice uses one of Google's 200 project-wide slots and is a biometric
 * copy, so it is limited to admins and accounts that have bought credits.
 */
export async function canCreateCustomVoice(userId: string, isAdmin: boolean): Promise<boolean> {
  if (isAdmin) return true;
  const { data, error } = await createAdminClient()
    .from("credit_transactions")
    .select("id")
    .eq("user_id", userId)
    .eq("type", "purchase")
    .limit(1);
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

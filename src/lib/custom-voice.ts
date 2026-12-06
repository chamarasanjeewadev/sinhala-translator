import { createAdminClient } from "@/lib/supabase/admin";
import { OWN_VOICE_PAUSED } from "@/lib/text-to-speech";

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
 * copy, so it is limited to admins and accounts that have paid money. `purchases`
 * (Stripe + Apple IAP) is used, not credit_transactions type=purchase, because the
 * ledger also logs free promo codes and $0 checkouts as "purchase".
 */
export async function canCreateCustomVoice(userId: string, isAdmin: boolean): Promise<boolean> {
  if (OWN_VOICE_PAUSED) return false; // off for everyone, admins too: Google rejects the recordings
  if (isAdmin) return true;
  const { data, error } = await createAdminClient()
    .from("purchases")
    .select("id")
    .eq("user_id", userId)
    .gt("amount_cents", 0)
    .limit(1);
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

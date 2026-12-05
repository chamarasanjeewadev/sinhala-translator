import { createClientFromRequest } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/admin";
import { privateJson } from "@/lib/api-response";
import { notifyOwner } from "@/lib/telegram";
import { formatColomboTime } from "@/lib/credit-history";

const CLAIMS_PER_DAY = 5;
const MIN_MESSAGE = 5;
const MAX_MESSAGE = 2000;

/**
 * A signed-in user reports a problem with their credits, optionally about one of
 * their own credit_transactions rows. Stored in credit_claims (service role only)
 * and sent to the owner on Telegram; justified claims get the credits back.
 */
export async function POST(request: Request) {
  const { supabase, bearerToken } = await createClientFromRequest(request);
  const {
    data: { user },
  } = await supabase.auth.getUser(bearerToken);
  if (!user) {
    return privateJson({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { transactionId?: unknown; message?: unknown };
  try {
    body = await request.json();
  } catch {
    return privateJson({ error: "Invalid request body" }, { status: 400 });
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (message.length < MIN_MESSAGE || message.length > MAX_MESSAGE) {
    return privateJson({ error: "Please describe the problem", code: "CLAIM_INVALID" }, { status: 400 });
  }

  const admin = createAdminClient();

  let charge: { id: string; amount: number; description: string | null; created_at: string } | null = null;
  if (body.transactionId != null) {
    if (typeof body.transactionId !== "string") {
      return privateJson({ error: "Invalid transactionId" }, { status: 400 });
    }
    const { data } = await admin
      .from("credit_transactions")
      .select("id, amount, description, created_at")
      .eq("id", body.transactionId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!data) {
      return privateJson({ error: "Charge not found" }, { status: 404 });
    }
    charge = data;
  }

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count, error: countError } = await admin
    .from("credit_claims")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .gte("created_at", since);
  if (countError) {
    console.error("credit_claims count failed:", countError);
    return privateJson({ error: "Failed to send claim" }, { status: 500 });
  }
  if ((count ?? 0) >= CLAIMS_PER_DAY) {
    return privateJson({ error: "Too many claims today", code: "CLAIM_LIMIT" }, { status: 429 });
  }

  const { data: claim, error } = await admin
    .from("credit_claims")
    .insert({ user_id: user.id, transaction_id: charge?.id ?? null, message })
    .select("id")
    .single();
  if (error || !claim) {
    console.error("credit_claims insert failed:", error);
    return privateJson({ error: "Failed to send claim" }, { status: 500 });
  }

  await notifyOwner(
    [
      "💳 HelaVoice CREDIT CLAIM — check, and give the credits back if justified",
      `User: ${user.email ?? user.id}`,
      charge
        ? `Charge: ${charge.description ?? "(no description)"} · ${charge.amount} credits · ${formatColomboTime(charge.created_at)}`
        : "Charge: not linked to one entry",
      `Claim: ${message}`,
      `Claim id: ${claim.id} (put it in the grant reason)`,
    ].join("\n")
  );

  return privateJson({ id: claim.id });
}

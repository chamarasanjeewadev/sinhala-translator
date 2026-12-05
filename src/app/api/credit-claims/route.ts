import { createClientFromRequest } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/admin";
import { privateJson } from "@/lib/api-response";
import { notifyOwner } from "@/lib/telegram";
import { formatColomboTime, groupCreditHistory, type CreditEntry } from "@/lib/credit-history";

const MIN_MESSAGE = 5;
const MAX_MESSAGE = 2000;
const TX_COLUMNS = "id, amount, type, description, balance_after, created_at";

/**
 * A signed-in user reports a problem with their credits, optionally about one entry
 * of their credit history. Stored in credit_claims (service role only, at most 5 per
 * user per 24 hours) and sent to the owner on Telegram; justified claims get the
 * credits back.
 */
export async function POST(request: Request) {
  const { supabase, bearerToken } = await createClientFromRequest(request);
  const {
    data: { user },
  } = await supabase.auth.getUser(bearerToken);
  if (!user) {
    return privateJson({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { transactionId?: unknown; message?: unknown } | null;
  try {
    body = await request.json();
  } catch {
    return privateJson({ error: "Invalid request body" }, { status: 400 });
  }

  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (message.length < MIN_MESSAGE || message.length > MAX_MESSAGE) {
    return privateJson({ error: "Please describe the problem", code: "CLAIM_INVALID" }, { status: 400 });
  }

  const admin = createAdminClient();

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("is_blocked")
    .eq("id", user.id)
    .single();
  if (profileError) {
    console.error("credit claim profile lookup failed:", profileError);
    return privateJson({ error: "Failed to send claim" }, { status: 500 });
  }
  if (profile.is_blocked) {
    return privateJson({ error: "Account suspended", code: "ACCOUNT_BLOCKED" }, { status: 403 });
  }

  // The history page groups a chunked job into one entry whose id is its first row;
  // group the same way here so the owner sees the whole job's charge. Only rows of the
  // same type can join it, so other activity doesn't count toward the row limit.
  let charge: CreditEntry | null = null;
  const transactionId = body?.transactionId;
  if (transactionId != null) {
    if (typeof transactionId !== "string") {
      return privateJson({ error: "Invalid transactionId" }, { status: 400 });
    }
    const { data: first } = await admin
      .from("credit_transactions")
      .select(TX_COLUMNS)
      .eq("id", transactionId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!first) {
      return privateJson({ error: "Charge not found" }, { status: 404 });
    }
    const { data: following } = await admin
      .from("credit_transactions")
      .select(TX_COLUMNS)
      .eq("user_id", user.id)
      .eq("type", first.type)
      .gte("created_at", first.created_at)
      .order("created_at", { ascending: true })
      // shortcut: a job of more than 1000 chunks (~33 h of audio) is understated; page through if that ever happens.
      .limit(1000);
    charge =
      groupCreditHistory([...(following ?? [])].reverse()).find((e) => e.id === first.id) ??
      groupCreditHistory([first])[0];
  }

  const { data: claimId, error } = await admin.rpc("file_credit_claim", {
    p_user_id: user.id,
    p_transaction_id: charge?.id ?? null,
    p_message: message,
  });
  if (error) {
    console.error("file_credit_claim failed:", error);
    return privateJson({ error: "Failed to send claim" }, { status: 500 });
  }
  if (!claimId) {
    return privateJson({ error: "Too many claims today", code: "CLAIM_LIMIT" }, { status: 429 });
  }

  await notifyOwner(
    [
      "💳 HelaVoice CREDIT CLAIM — check, and give the credits back if justified",
      `User: ${user.email ?? user.id}`,
      charge
        ? `Charge: ${charge.description ?? charge.type}${charge.parts > 1 ? ` (+${charge.parts - 1} more parts)` : ""} · ${charge.amount} credits in total · ${formatColomboTime(charge.created_at)}`
        : "Charge: not linked to one entry",
      `Claim id: ${claimId} (put it in the grant reason)`,
      // Last and quoted, so the user's text can't pass for one of the lines above.
      "User wrote:",
      ...message.split("\n").map((line) => `> ${line}`),
    ].join("\n")
  );

  return privateJson({ id: claimId });
}

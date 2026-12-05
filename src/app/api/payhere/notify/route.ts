import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { CREDIT_PACKAGES } from "@/lib/constants";
import { PAYHERE_ENABLED, PAYHERE_MODE, parseOrderId, verifyNotify } from "@/lib/payhere";
import { notifyOwner, userEmail } from "@/lib/telegram";

// PayHere server callback (form-urlencoded). Status codes: 2 success,
// 0 pending, -1 cancelled, -2 failed, -3 chargeback.
export async function POST(request: Request) {
  // Flag off (NEXT_PUBLIC_PAYHERE_MODE): the route doesn't exist as far as callers can tell.
  if (!PAYHERE_ENABLED) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const merchantId = process.env.PAYHERE_MERCHANT_ID;
  const secret = process.env.PAYHERE_MERCHANT_SECRET;
  if (!merchantId || !secret) {
    return NextResponse.json({ error: "PayHere not configured" }, { status: 503 });
  }

  const f: Record<string, string> = {};
  try {
    (await request.formData()).forEach((v, k) => {
      if (typeof v === "string") f[k] = v;
    });
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  if (!verifyNotify(f, merchantId, secret)) {
    console.error("PayHere notify: bad signature", { order_id: f.order_id });
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  const test = PAYHERE_MODE !== "live" ? " SANDBOX" : "";
  const summary = `order ${f.order_id} · payment ${f.payment_id} · ${f.payhere_amount} ${f.payhere_currency}`;

  if (f.status_code === "-3") {
    await notifyOwner(`⚠️ PayHere chargeback${test}: ${summary}. Credits were not taken back; check the account.`);
    return NextResponse.json({ received: true });
  }
  if (f.status_code !== "2") {
    console.warn("PayHere notify: not paid", { status: f.status_code, order_id: f.order_id });
    return NextResponse.json({ received: true });
  }

  const order = parseOrderId(f.order_id);
  const pkg = order && CREDIT_PACKAGES.find((p) => p.id === order.packageId);
  // A price change between checkout and payment lands here too: the owner settles it by hand.
  if (!order || !pkg?.priceLkr || f.payhere_currency !== "LKR" || Number(f.payhere_amount) !== pkg.priceLkr) {
    console.error("PayHere notify: order/amount mismatch", { order_id: f.order_id, amount: f.payhere_amount });
    await notifyOwner(`⚠️ PayHere payment${test} needs a manual check (no credits added): ${summary}`);
    return NextResponse.json({ received: true });
  }

  const supabase = createAdminClient();
  const key = `ph_${f.order_id}`; // same idempotency key pattern as rc_ for Apple IAP
  const { data, error } = await supabase.rpc("add_credits", {
    p_user_id: order.userId,
    p_amount: pkg.credits,
    p_stripe_session_id: key,
    p_description: `PayHere${test.toLowerCase()} purchase: ${pkg.name} (${pkg.credits} credits)`,
  });
  // Paid but not credited: tell the owner (Sentry is off in prod) and 500 like the IAP webhook.
  if (error || !data?.success) {
    console.error("PayHere notify: add_credits failed", error ?? data?.error_message);
    await notifyOwner(`🚨 PayHere payment${test} NOT credited (add_credits failed): ${summary}`);
    return NextResponse.json({ error: "Failed to add credits" }, { status: 500 });
  }

  // No money moves in sandbox: keep test payments out of the purchases ledger and revenue reports.
  if (test) return NextResponse.json({ received: true });

  const { data: inserted, error: purchaseError } = await supabase
    .from("purchases")
    .upsert(
      {
        user_id: order.userId,
        package_id: pkg.id,
        package_name: pkg.name,
        credits: pkg.credits,
        amount_cents: Math.round(Number(f.payhere_amount) * 100),
        currency: "lkr",
        provider: "payhere",
        provider_transaction_id: key,
      },
      { onConflict: "provider_transaction_id", ignoreDuplicates: true }
    )
    .select("id");
  if (purchaseError) {
    console.error("PayHere notify: purchase record failed", purchaseError);
    await notifyOwner(`⚠️ PayHere payment credited but not recorded in purchases: ${summary}`);
    return NextResponse.json({ error: "Failed to record purchase" }, { status: 500 });
  }
  if (inserted?.length) {
    await notifyOwner(
      `💰 HelaVoice payment (PayHere ${f.method ?? ""})\n` +
        `Rs ${f.payhere_amount} · ${pkg.credits} credits (${pkg.name})\n` +
        `User: ${await userEmail(supabase, order.userId)}`
    );
  }
  return NextResponse.json({ received: true });
}

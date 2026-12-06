import { privateJson } from "@/lib/api-response";
import { CREDIT_PACKAGES } from "@/lib/constants";
import { INSTANT_QR_PACKS, QR_PAY_ENABLED, claimOutcome, normalizeReference } from "@/lib/qr-pay";
import { checkRateLimit } from "@/lib/rate-limit";
import { recordProblem, reportError } from "@/lib/report-error";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClientFromRequest } from "@/lib/supabase/request";
import { notifyOwner, userEmail } from "@/lib/telegram";

// A buyer who paid a bank QR claims the pack with the reference from their bank app.
// Every response carries a pricing.qr* key for the dialog (except the flag-off 404).
export async function POST(request: Request) {
  // Flag off (NEXT_PUBLIC_QR_PAY): the route doesn't exist as far as callers can tell.
  if (!QR_PAY_ENABLED) return privateJson({ error: "Not found" }, { status: 404 });
  const { supabase, bearerToken } = await createClientFromRequest(request);
  const {
    data: { user },
  } = await supabase.auth.getUser(bearerToken);
  if (!user) return privateJson({ key: "qrSignIn" }, { status: 401 });
  if (!(await checkRateLimit(`qrpay:${user.id}`, "TRANSLATE_RATE_LIMITER"))) {
    return privateJson({ key: "qrTooMany" }, { status: 429 });
  }

  const body = (await request.json().catch(() => null)) as { packageId?: unknown; reference?: unknown } | null;
  // Credits, amount and name come from our pack list only: the RPC trusts whatever it is given.
  const pkg = CREDIT_PACKAGES.find((p) => p.id === body?.packageId);
  const typed = typeof body?.reference === "string" ? body.reference.trim() : "";
  // A tampered body (no pack, nothing typed) is refused without an alert.
  if (!pkg?.priceLkr || !typed) return privateJson({ key: "qrBadReference" }, { status: 400 });
  const ref = normalizeReference(typed);
  // Collapsed to one line so typed text can't fake lines of an alert.
  const typedLine = typed.replace(/[\s\p{C}]+/gu, " ").slice(0, 60);

  const admin = createAdminClient();
  // notifyOwner never throws, so a Telegram outage can't change the response.
  const tellOwner = async (head: string) =>
    notifyOwner(
      `${head}\n` +
        `Rs ${pkg.priceLkr} · ${pkg.name} (${pkg.credits} credits)\n` +
        `Ref: ${ref ?? `"${typedLine}" (typed; not a reference we accept)`}\n` +
        `User: ${await userEmail(admin, user.id)}\n` +
        `https://admin.helavoice.lk/qr-payments`
    );
  // The buyer may have paid, so every refusal is stored (Sentry is off in prod) and the owner is
  // alerted, but an account looping on refusals must not flood Telegram: one alert a minute per
  // account, ten site-wide.
  const refuse = async (key: string, status: number) => {
    await recordProblem({
      source: "server",
      event: "qr_claim_refused",
      feature: "qr_pay",
      userId: user.id,
      path: "/api/qr-pay/claim",
      detail: { key, packageId: pkg.id, amountLkr: pkg.priceLkr, reference: ref ?? typedLine },
    });
    if (
      (await checkRateLimit(`u:${user.id}`, "QR_ALERT_RATE_LIMITER")) &&
      (await checkRateLimit("all", "QR_ALERT_ALL_RATE_LIMITER"))
    ) {
      await tellOwner(`⚠️ QR claim REFUSED (${key}) — buyer may have paid`);
    }
    return privateJson({ key }, { status });
  };
  // The bank's real reference format may differ from ours: the owner sees what was typed.
  if (!ref) return refuse("qrBadReference", 400);

  let rpc: { success: boolean; status?: string; error_code?: string };
  try {
    const { data, error } = await admin.rpc("claim_qr_payment", {
      p_user_id: user.id,
      p_package_id: pkg.id,
      p_package_name: pkg.name,
      p_credits: pkg.credits,
      p_amount_lkr: pkg.priceLkr,
      p_reference: ref,
      p_instant: INSTANT_QR_PACKS.has(pkg.id),
    });
    if (error || !data) throw error ?? new Error("claim_qr_payment returned no data");
    rpc = data;
  } catch (err) {
    reportError(err, { route: "qr-pay/claim", userId: user.id, packageId: pkg.id });
    return refuse("qrError", 500);
  }

  const { http, key } = claimOutcome(rpc);
  if (http === 500) {
    // e.g. profile_not_found: nothing was claimed, but the owner should see it.
    reportError(new Error(`claim_qr_payment: ${rpc.error_code}`), { route: "qr-pay/claim", userId: user.id, packageId: pkg.id });
  }
  if (http >= 300) return refuse(key, http);

  await tellOwner(
    `💳 QR payment ${rpc.status === "granted" ? "— credits ADDED, please check" : "— WAITING for your approval"}`
  );
  return privateJson({ status: rpc.status, key }, { status: http });
}

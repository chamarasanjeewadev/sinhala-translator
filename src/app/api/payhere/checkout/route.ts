import { createClientFromRequest } from "@/lib/supabase/request";
import { privateJson } from "@/lib/api-response";
import { CREDIT_PACKAGES } from "@/lib/constants";
import { defaultLocale, locales, type Locale } from "@/lib/i18n/config";
import { localePath } from "@/lib/i18n/utils";
import {
  PAYHERE_CHECKOUT_URL,
  PAYHERE_ENABLED,
  checkoutHash,
  lkrAmount,
  makeOrderId,
} from "@/lib/payhere";

// Returns the signed form fields; the browser posts them to PayHere itself,
// because PayHere checks the Referer against the domain the secret belongs to.
export async function POST(request: Request) {
  // Flag off (NEXT_PUBLIC_PAYHERE_MODE): the route doesn't exist as far as callers can tell.
  if (!PAYHERE_ENABLED) return privateJson({ error: "Not found" }, { status: 404 });
  const { supabase, bearerToken } = await createClientFromRequest(request);
  const {
    data: { user },
  } = await supabase.auth.getUser(bearerToken);
  if (!user) return privateJson({ error: "Unauthorized" }, { status: 401 });

  let body: { packageId?: string; locale?: string };
  try {
    body = await request.json();
  } catch {
    return privateJson({ error: "Invalid request body" }, { status: 400 });
  }

  const pkg = CREDIT_PACKAGES.find((p) => p.id === body.packageId);
  const merchantId = process.env.PAYHERE_MERCHANT_ID;
  const secret = process.env.PAYHERE_MERCHANT_SECRET;
  if (!pkg?.priceLkr) return privateJson({ error: "Invalid package selected" }, { status: 400 });
  if (!merchantId || !secret) {
    return privateJson({ error: "Rupee card payments are not available yet." }, { status: 503 });
  }

  const locale: Locale = locales.includes(body.locale as Locale) ? (body.locale as Locale) : defaultLocale;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const orderId = makeOrderId(pkg.id, user.id);
  const amount = lkrAmount(pkg.priceLkr);
  const fullName: string = user.user_metadata?.full_name || user.user_metadata?.name || "";
  const [firstName = "", ...rest] = fullName.trim().split(/\s+/);

  const fields = {
    merchant_id: merchantId,
    return_url: `${appUrl}${localePath("/dashboard", locale)}?payment=success`,
    cancel_url: `${appUrl}${localePath("/pricing", locale)}?payment=cancelled`,
    // Dev only: PayHere can't reach localhost, so a tunnel URL goes here.
    notify_url: process.env.PAYHERE_NOTIFY_URL || `${appUrl}/api/payhere/notify`,
    order_id: orderId,
    items: `${pkg.credits} HelaVoice credits (${pkg.name})`,
    currency: "LKR",
    amount,
    first_name: firstName,
    last_name: rest.join(" "),
    email: user.email ?? "",
    phone: "",
    address: "",
    city: "",
    country: "",
    hash: checkoutHash(merchantId, orderId, amount, "LKR", secret),
  };

  return privateJson({ action: PAYHERE_CHECKOUT_URL, fields });
}

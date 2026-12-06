import { Suspense } from "react";
import { Loader2 } from "lucide-react";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { CreditsContent } from "./credits-content";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/** Latest ledger rows shown; older activity is left off the page. */
const HISTORY_LIMIT = 300;

function CreditsLoading() {
  return (
    <div className="min-h-screen bg-transparent flex items-center justify-center">
      <Loader2 className="w-12 h-12 text-leaf animate-spin" />
    </div>
  );
}

async function CreditsServer() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return redirect("/login");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("credits")
    .eq("id", user.id)
    .single();

  // RLS: users can read their own credit_transactions rows. One extra row tells
  // whether older activity exists.
  const { data: rows } = await supabase
    .from("credit_transactions")
    .select("id, amount, type, description, balance_after, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(HISTORY_LIMIT + 1);

  return (
    <CreditsContent
      credits={profile?.credits ?? 0}
      rows={(rows ?? []).slice(0, HISTORY_LIMIT)}
      truncated={(rows?.length ?? 0) > HISTORY_LIMIT}
    />
  );
}

export default function CreditsPage() {
  return (
    <Suspense fallback={<CreditsLoading />}>
      <CreditsServer />
    </Suspense>
  );
}

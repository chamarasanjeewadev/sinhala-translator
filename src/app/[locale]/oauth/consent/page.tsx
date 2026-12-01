import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { locales, type Locale } from "@/lib/i18n/config";
import { localePath } from "@/lib/i18n/utils";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAuthorizationId, KNOWN_APP_HOSTS, redirectHost } from "@/lib/api/oauth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

// Supabase Auth's OAuth 2.1 server sends the user here (Authentication > OAuth Server > Authorization Path)
// with ?authorization_id=…; we show who is asking and the user approves or denies.

export const metadata: Metadata = { title: "Connect an app", robots: { index: false, follow: false } };

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ authorization_id?: string }>;
};

const consentPath = (id: string) => `/oauth/consent?authorization_id=${encodeURIComponent(id)}`;

// Admin and manager accounts never connect apps: an OAuth token is a full login for that account.
async function isBackOffice(userId: string) {
  const { data } = await createAdminClient().from("profiles").select("role, is_admin").eq("id", userId).maybeSingle();
  return !data || data.role !== null || data.is_admin === true; // no profile: refuse
}

async function decide(formData: FormData) {
  "use server";
  const id = String(formData.get("authorization_id") ?? "");
  if (!isAuthorizationId(id)) redirect("/oauth/consent");
  const approve = formData.get("decision") === "approve";
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || (await isBackOffice(user.id))) redirect(consentPath(id));
  // The form fields are user input: re-read the request and re-check where the code would go.
  const { data: details } = await supabase.auth.oauth.getAuthorizationDetails(id);
  if (!details || typeof details !== "object" || !("authorization_id" in details) || !redirectHost(details.redirect_uri)) {
    redirect(consentPath(id));
  }
  const { data } = approve
    ? await supabase.auth.oauth.approveAuthorization(id, { skipBrowserRedirect: true })
    : await supabase.auth.oauth.denyAuthorization(id, { skipBrowserRedirect: true });
  if (!data?.redirect_url || !redirectHost(data.redirect_url)) redirect(consentPath(id));
  redirect(data.redirect_url);
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center px-4 py-16">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{children}</CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}

export default async function OAuthConsentPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!locales.includes(locale as Locale)) notFound();
  const { authorization_id: id } = await searchParams;
  if (!id || !isAuthorizationId(id)) return <Notice title="Nothing to approve">Start connecting from the app you want to link, such as ChatGPT.</Notice>;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`${localePath("/login", locale as Locale)}?oauth=${encodeURIComponent(id)}`);

  if (await isBackOffice(user.id)) {
    return <Notice title="This account can't connect apps">Team accounts can&apos;t be connected to outside apps. Use a regular HelaVoice account.</Notice>;
  }

  const { data } = await supabase.auth.oauth.getAuthorizationDetails(id);
  if (!data || typeof data !== "object") {
    return <Notice title="This request has expired">Go back to the app and start connecting HelaVoice again.</Notice>;
  }
  // Already approved for this app earlier: Supabase hands back the redirect straight away.
  if (!("authorization_id" in data)) {
    if (redirectHost(data.redirect_url)) redirect(data.redirect_url);
    return <Notice title="This app can't be connected">It asked to send you to an address that isn&apos;t secure.</Notice>;
  }
  const host = redirectHost(data.redirect_uri);
  if (!host) {
    return <Notice title="This app can't be connected">It asked to send you to an address that isn&apos;t secure.</Notice>;
  }
  const name = (data.client.name || "An app").slice(0, 60);

  return (
    <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center px-4 py-16">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-2xl">Connect {name} to HelaVoice?</CardTitle>
          <CardDescription>
            Signed in as <span className="font-semibold text-foreground">{user.email}</span>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div>
            <p className="mb-2 text-sm font-semibold">If you approve, {name} can:</p>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              <li>transcribe Sinhala audio and turn Sinhala text into speech, using your HelaVoice credits</li>
              <li>see your credit balance and the email address of your account</li>
            </ul>
          </div>
          <p className="rounded-lg border bg-muted/50 p-3 text-sm">
            You&apos;ll be sent back to <span className="font-semibold">{host}</span>. Only approve if you started
            connecting this app yourself.
            {!KNOWN_APP_HOSTS.has(host) && (
              <span className="mt-2 block font-semibold text-amber-700">
                We don&apos;t recognise this app. Anyone can register an app name, so check the address above.
              </span>
            )}
          </p>
          <form action={decide} className="flex gap-3">
            <input type="hidden" name="authorization_id" value={data.authorization_id} />
            <Button type="submit" name="decision" value="deny" variant="outline" className="flex-1">
              Deny
            </Button>
            <Button type="submit" name="decision" value="approve" className="flex-1">
              Approve
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

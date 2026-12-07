"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { createClient } from "@/lib/supabase/client";
import { useDictionary } from "@/lib/i18n/dictionary-context";
import { useLocale } from "@/lib/i18n/locale-context";
import { localePath, t } from "@/lib/i18n/utils";
import { CREDIT_PACKAGES } from "@/lib/constants";
import { trackEvent } from "@/lib/analytics";
import { errorText } from "@/lib/problem-events";
import { safeNext } from "@/lib/return-to";
import { GoogleSignInButton } from "@/components/google-sign-in-button";

interface AuthFormProps {
  mode: "login" | "signup";
  packageId?: string;
  /** Live signup grant; null when the free tier is off. Only used in signup mode. */
  freeCredits?: number | null;
}

export function AuthForm({
  mode: initialMode,
  packageId,
  freeCredits,
}: AuthFormProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [mode, setMode] = useState<"login" | "signup" | "forgot">(
    initialMode === "login" && searchParams.get("forgot")
      ? "forgot"
      : initialMode,
  );
  const supabase = createClient();
  const dict = useDictionary();
  const locale = useLocale();
  const d = dict.auth;

  const pkg = packageId
    ? CREDIT_PACKAGES.find((p) => p.id === packageId)
    : null;
  // Sent here from the OAuth consent page (e.g. connecting ChatGPT); we only ever rebuild our own path from it.
  const oauthId = searchParams.get("oauth");
  // Where to go after auth: a full path with its locale prefix, used as-is by the callback and the router.
  // Consent and purchase flows win; otherwise back to the page the visitor came from (`?next=`), else the dashboard.
  const postAuthPath = oauthId
    ? localePath(`/oauth/consent?authorization_id=${encodeURIComponent(oauthId)}`, locale)
    : pkg
      ? localePath(`/pricing?buy=${pkg.id}`, locale)
      : (safeNext(searchParams.get("next")) ?? localePath("/dashboard", locale));
  // A plain login (heading for the dashboard) keeps the bare callback URL it always had, so it never depends on
  // Supabase's redirect allowlist accepting a query string; only return-to-tool, purchase and consent flows add ?next=.
  const callbackUrl = (origin: string) =>
    postAuthPath === localePath("/dashboard", locale)
      ? `${origin}/auth/callback`
      : `${origin}/auth/callback?next=${encodeURIComponent(postAuthPath)}`;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(
    // auth/callback lands here on a failed code exchange, e.g. a confirmation
    // link opened on a different device than the one that signed up.
    searchParams.get("error") === "auth_failed" ? d.authLinkFailed : null,
  );
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setLoading(true);

    try {
      if (mode === "forgot") {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(localePath("/reset-password", locale))}`,
        });
        if (error) throw error;
        setMessage(d.resetEmailSent);
      } else if (mode === "signup") {
        const { error } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: callbackUrl(window.location.origin) },
        });
        if (error) throw error;
        trackEvent("sign_up_submitted", { method: "email" });
        setMessage(d.checkEmail);
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (error) throw error;
        router.push(postAuthPath);
        router.refresh();
      }
    } catch (err) {
      trackEvent("auth_failed", { method: "email", mode, code: (err as { code?: string }).code ?? "unknown", message: errorText(err) });
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: callbackUrl(window.location.origin) },
    });
    if (error) {
      trackEvent("auth_failed", { method: "google", mode, code: error.code ?? "unknown", message: errorText(error) });
      setError(error.message);
    }
  };

  // Google's button hands back an ID token on our own page (no redirect through /auth/callback), so this does the
  // callback's work: start the session, report a brand-new account to GA4, then go where the visitor was headed.
  const handleGoogleCredential = async (token: string, nonce: string) => {
    setError(null);
    setLoading(true);
    const { data, error } = await supabase.auth.signInWithIdToken({ provider: "google", token, nonce });
    if (error) {
      trackEvent("auth_failed", { method: "google", mode, code: error.code ?? "unknown", message: errorText(error) });
      setError(error.message);
      setLoading(false);
      return;
    }
    if (Date.now() - Date.parse(data.user.created_at) < 10 * 60 * 1000) trackEvent("sign_up", { method: "google" });
    router.push(postAuthPath);
    router.refresh();
  };

  return (
    <Card className="w-full max-w-md mx-auto">
      <CardHeader>
        <CardTitle>
          {mode === "forgot"
            ? d.resetTitle
            : mode === "login"
              ? d.logInTitle
              : d.createAccountTitle}
        </CardTitle>
        <CardDescription>
          {mode === "forgot"
            ? d.resetDesc
            : pkg
              ? `${mode === "login" ? "Log in to purchase" : "Sign up to purchase"} the ${pkg.name} pack (${pkg.priceDisplay})`
              : mode === "login"
                ? d.logInDesc
                : freeCredits
                  ? t(d.signUpDesc, { count: freeCredits })
                  : d.signUpDescNoBonus}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="space-y-4">
          {mode !== "forgot" && (
            <>
              <GoogleSignInButton
                clientId={process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID}
                locale={locale}
                onCredential={handleGoogleCredential}
              >
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={handleGoogleSignIn}
                >
                  <svg className="mr-2 h-4 w-4" viewBox="0 0 24 24">
                    <path
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
                      fill="#4285F4"
                    />
                    <path
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                      fill="#34A853"
                    />
                    <path
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                      fill="#FBBC05"
                    />
                    <path
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                      fill="#EA4335"
                    />
                  </svg>
                  {d.continueWithGoogle}
                </Button>
              </GoogleSignInButton>

              <div className="relative">
                <Separator />
                <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-card px-2 text-xs text-muted-foreground">
                  {d.or}
                </span>
              </div>
            </>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">{d.email}</Label>
              <Input
                id="email"
                type="email"
                placeholder={d.emailPlaceholder}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            {mode !== "forgot" && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="password">{d.password}</Label>
                  {mode === "login" && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode("forgot");
                        setError(null);
                        setMessage(null);
                      }}
                      className="text-xs text-muted-foreground underline hover:text-foreground"
                    >
                      {d.forgotPassword}
                    </button>
                  )}
                </div>
                <Input
                  id="password"
                  type="password"
                  placeholder={d.passwordPlaceholder}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={6}
                />
              </div>
            )}

            {error && <p className="text-sm text-destructive">{error}</p>}
            {message && <p className="text-sm text-green-600">{message}</p>}

            <Button type="submit" className="w-full" disabled={loading}>
              {loading
                ? d.loading
                : mode === "forgot"
                  ? d.sendResetLink
                  : mode === "login"
                    ? d.signIn
                    : d.createAccount}
            </Button>
            {mode === "forgot" && (
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setError(null);
                  setMessage(null);
                }}
                className="w-full text-center text-sm text-muted-foreground underline hover:text-foreground"
              >
                {d.backToLogin}
              </button>
            )}
          </form>
        </div>
      </CardContent>
    </Card>
  );
}

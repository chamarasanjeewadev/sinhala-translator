"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Script from "next/script";
import { newNonce } from "@/lib/google-identity";

// Only the Google Identity Services calls used here.
type GsiWindow = Window & {
  google?: {
    accounts: {
      id: {
        initialize(config: {
          client_id: string;
          nonce: string;
          callback: (response: { credential: string }) => void;
        }): void;
        renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
      };
    };
  };
};

/**
 * Google's own "Continue with Google" button. A click opens Google's sign-in popup on our page, so the consent
 * screen names helavoice.lk instead of the Supabase project host a redirect login shows, and the ID token goes
 * straight to `onCredential`. `children` (the redirect button) shows when there is no client ID or Google's
 * script cannot load, e.g. behind an ad blocker.
 */
export function GoogleSignInButton({
  clientId,
  locale,
  onCredential,
  children,
}: {
  clientId?: string;
  locale: string;
  onCredential: (idToken: string, nonce: string) => void;
  children: ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  const latest = useRef(onCredential);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");

  // Google keeps the callback from initialize(), so it must reach the newest handler, not the first render's.
  useEffect(() => {
    latest.current = onCredential;
  });

  // next/script calls onReady only for the mount that loaded the script; a remount while it is still loading (or after
  // it failed) gets onLoad only, so both run this. A failed load reaches onLoad too, with window.google missing.
  const check = () => setStatus((window as GsiWindow).google?.accounts.id ? "ready" : "failed");

  useEffect(() => {
    if (!clientId || status !== "loading") return;
    if ((window as GsiWindow).google?.accounts.id) return setStatus("ready"); // an earlier mount already loaded it
    const timer = setTimeout(() => setStatus("failed"), 8000); // hung request: show the redirect button; check() undoes it if Google arrives later
    return () => clearTimeout(timer);
  }, [clientId, status]);

  useEffect(() => {
    const el = container.current;
    const gsi = (window as GsiWindow).google?.accounts.id;
    if (!clientId || status !== "ready" || !el || !gsi) return;
    let cancelled = false;
    newNonce()
      .then(({ raw, hashed }) => {
        if (cancelled) return;
        gsi.initialize({
          client_id: clientId,
          nonce: hashed,
          callback: ({ credential }) => latest.current(credential, raw),
        });
        // Google caps the button at 400px wide.
        gsi.renderButton(el, {
          type: "standard",
          theme: "outline",
          size: "large",
          text: "continue_with",
          logo_alignment: "left",
          width: Math.min(400, Math.max(200, el.offsetWidth)),
          locale,
        });
      })
      .catch(() => setStatus("failed")); // e.g. no crypto.subtle off HTTPS: fall back rather than leave a gap
    return () => {
      cancelled = true;
    };
  }, [clientId, status, locale]);

  if (!clientId || status === "failed") return <>{children}</>;
  return (
    <>
      <Script
        src="https://accounts.google.com/gsi/client"
        strategy="afterInteractive"
        onLoad={check}
        onReady={check}
        onError={() => setStatus("failed")}
      />
      <div ref={container} className="flex h-10 justify-center" />
    </>
  );
}

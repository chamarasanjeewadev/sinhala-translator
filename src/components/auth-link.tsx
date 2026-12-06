"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { safeNext } from "@/lib/return-to";
import { hasSnapshotSource, saveSnapshot } from "@/lib/tool-snapshot";

type Props = Omit<ComponentProps<typeof Link>, "href"> & {
  /** The login or signup path with its locale prefix, e.g. "/si/login". */
  href: string;
  /** Send the visitor back to this page after auth. Off for pages where the dashboard is the better landing. */
  returnHere?: boolean;
};

/** Where the visitor is now (query included, dropped if it is too long to carry), or null. Browser only. */
function hereAsNext(): string | null {
  return safeNext(location.pathname + location.search) ?? safeNext(location.pathname);
}

/**
 * Link to login/signup that remembers where the visitor was. If a tool page registered a snapshot
 * (see lib/tool-snapshot), their work is saved first so it can be put back after they sign in.
 */
export function AuthLink({ href, returnHere = true, onClick, ...props }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const [target, setTarget] = useState(href);
  const leaving = useRef(false);

  const withNext = () => {
    const next = returnHere ? hereAsNext() : null;
    return next ? `${href}?next=${encodeURIComponent(next)}` : href;
  };

  // Needs window.location, so the href gains its ?next= after mount and on navigation (the click re-reads it).
  useEffect(() => setTarget(withNext()), [href, returnHere, pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Link
      href={target}
      onClick={(e) => {
        onClick?.(e);
        const plain = e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
        // Work is only saved when the visitor will actually come back to this page to find it.
        if (e.defaultPrevented || !plain || !returnHere || !hasSnapshotSource()) return;
        e.preventDefault();
        if (leaving.current) return;
        leaving.current = true;
        const to = withNext();
        // Don't let a stuck storage write keep the visitor from logging in.
        void Promise.race([saveSnapshot(), new Promise((r) => setTimeout(r, 1500))]).finally(() => {
          leaving.current = false;
          router.push(to);
        });
      }}
      {...props}
    />
  );
}

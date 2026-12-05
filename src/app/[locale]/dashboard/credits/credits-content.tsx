"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, X } from "lucide-react";
import { LocaleLink } from "@/components/locale-link";
import { Button } from "@/components/ui/button";
import { useDictionary } from "@/lib/i18n/dictionary-context";
import { t } from "@/lib/i18n/utils";
import {
  formatColomboTime,
  dropCutOffJobs,
  groupCreditHistory,
  type CreditEntry,
  type CreditTransaction,
} from "@/lib/credit-history";

interface CreditsContentProps {
  credits: number;
  rows: CreditTransaction[];
  truncated: boolean;
}

const amountText = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

export function CreditsContent({ credits, rows, truncated }: CreditsContentProps) {
  const d = useDictionary().credits;
  const grouped = groupCreditHistory(rows);
  // At the row limit jobs that started earlier are cut in half; leave them out rather than show a wrong total.
  const entries = truncated ? dropCutOffJobs(grouped) : grouped;
  const label = (type: string): string => d.types[type] ?? d.types.other;

  const [formOpen, setFormOpen] = useState(false);
  const [claimFor, setClaimFor] = useState<CreditEntry | null>(null);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const claimRef = useRef<HTMLElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const openButtonRef = useRef<HTMLButtonElement>(null);

  // Keyboard and screen-reader users land in the form when it opens, and back on
  // its button after sending (the form is gone by then).
  useEffect(() => {
    if (formOpen) messageRef.current?.focus({ preventScroll: true });
  }, [formOpen, claimFor]);
  useEffect(() => {
    if (sent) openButtonRef.current?.focus();
  }, [sent]);

  function openClaim(entry: CreditEntry | null) {
    setClaimFor(entry);
    setFormOpen(true);
    setSent(false);
    setError(null);
    claimRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (message.trim().length < 5) {
      setError(d.claimTooShort);
      return;
    }
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/credit-claims", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactionId: claimFor?.id, message }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { code?: string };
        setError(
          data.code === "CLAIM_LIMIT"
            ? d.claimLimit
            : data.code === "ACCOUNT_BLOCKED"
              ? d.claimBlocked
              : d.claimFailed
        );
        return;
      }
      setSent(true);
      setFormOpen(false);
      setMessage("");
      setClaimFor(null);
    } catch {
      setError(d.claimFailed);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="min-h-screen bg-transparent text-ink">
      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-10">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold mb-1">{d.pageTitle}</h1>
            <p className="text-sm text-ink/65">{d.pageSubtitle}</p>
          </div>
          <div className="flex items-center gap-3">
            <span className={`text-sm font-semibold ${credits > 0 ? "text-ink" : "text-destructive"}`}>
              {t(d.balance, { credits })}
            </span>
            <LocaleLink
              href="/pricing"
              className="inline-flex items-center whitespace-nowrap rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-ink-2"
            >
              {d.buy}
            </LocaleLink>
          </div>
        </div>

        {/* Claim */}
        <section ref={claimRef} className="mb-10 scroll-mt-24 rounded-2xl border border-ink/10 bg-white/60 p-6">
          <h2 className="text-base font-semibold mb-1">{d.claimTitle}</h2>
          <p className="text-sm text-ink/75">{d.claimPromise}</p>

          {/* Always mounted, so screen readers announce the text when it appears. */}
          <p role="status" className={sent ? "mt-4 flex items-start gap-2 text-sm text-ink/80" : "sr-only"}>
            {sent && (
              <>
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-leaf" />
                {d.claimSent}
              </>
            )}
          </p>

          {formOpen ? (
            <form onSubmit={submit} className="mt-4 space-y-3">
              {claimFor && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-ink/10 bg-sheet px-3 py-2 text-sm">
                  <span>
                    {d.claimCharge}: <b>{label(claimFor.type)}</b> · {amountText(claimFor.amount)} ·{" "}
                    {formatColomboTime(claimFor.created_at)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setClaimFor(null)}
                    aria-label={d.claimClear}
                    className="rounded-full p-1 text-ink/55 hover:bg-ink/[0.06] hover:text-ink"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}
              <label htmlFor="claim-message" className="block text-sm font-medium">
                {d.claimLabel}
              </label>
              <textarea
                ref={messageRef}
                id="claim-message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                maxLength={2000}
                rows={4}
                placeholder={d.claimPlaceholder}
                className="border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 flex w-full rounded-md border bg-transparent px-3 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 md:text-sm"
              />
              {error && (
                <p role="alert" className="text-sm text-red-600">
                  {error}
                </p>
              )}
              <Button type="submit" disabled={sending}>
                {sending && <Loader2 className="h-4 w-4 animate-spin" />}
                {sending ? d.claimSending : d.claimSubmit}
              </Button>
            </form>
          ) : (
            <Button ref={openButtonRef} variant="outline" className="mt-4" onClick={() => openClaim(null)}>
              {d.claimOpen}
            </Button>
          )}
        </section>

        {/* History */}
        <section>
          <h2 className="text-base font-semibold mb-3">{d.historyTitle}</h2>
          {entries.length === 0 ? (
            <p className="text-sm text-ink/55">{d.historyEmpty}</p>
          ) : (
            <ul className="divide-y divide-ink/10 rounded-2xl border border-ink/10 bg-white/60">
              {entries.map((entry) => (
                <li key={entry.id} className="flex items-center gap-4 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{label(entry.type)}</p>
                    <p className="truncate text-xs text-ink/55">
                      {formatColomboTime(entry.created_at)}
                      {entry.parts > 1
                        ? ` · ${t(d.parts, { count: entry.parts })}`
                        : entry.description
                          ? ` · ${entry.description}`
                          : ""}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className={`text-sm font-semibold tabular-nums ${entry.amount > 0 ? "text-leaf" : "text-ink"}`}>
                      {amountText(entry.amount)}
                    </p>
                    {entry.balance_after != null && (
                      <p className="text-xs tabular-nums text-ink/55">
                        {t(d.balanceAfter, { credits: entry.balance_after })}
                      </p>
                    )}
                  </div>
                  <div className="w-20 text-right">
                    {entry.amount < 0 && (
                      <button
                        type="button"
                        onClick={() => openClaim(entry)}
                        aria-label={`${d.report}: ${label(entry.type)} ${formatColomboTime(entry.created_at)}`}
                        className="text-xs font-medium text-ink/65 underline-offset-2 hover:text-ink hover:underline"
                      >
                        {d.report}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {truncated && <p className="mt-3 text-xs text-ink/55">{d.historyLimit}</p>}
        </section>
      </div>
    </div>
  );
}

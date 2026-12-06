"use client";

import { useEffect, useRef, useState } from "react";
import { AuthLink } from "@/components/auth-link";
import { ChevronUp, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  FEATURE_DESC_MAX,
  FEATURE_MAX_PER_USER,
  FEATURE_STATUSES,
  FEATURE_TITLE,
  type FeatureBoard,
  type FeatureItem,
  type FeatureStatus,
} from "@/lib/feature-requests";

export type FeatureLabels = Record<
  | "loginPrompt" | "logIn" | "signUp" | "formTitle" | "titleLabel" | "titlePlaceholder" | "descLabel" | "descPlaceholder"
  | "submit" | "submitting" | "added" | "limitReached" | "listTitle" | "votesOne" | "votesMany" | "vote" | "voted"
  | "empty" | "loading" | "failed" | "adminStatus",
  string
> & { statuses: Record<FeatureStatus, string> };

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7cc3dd]";
const field = `w-full rounded-xl border border-ink/15 bg-white/80 px-3 py-2 text-sm text-ink placeholder:text-ink/40 ${focus}`;

export function FeatureBoardView({ labels: l, loginHref, signupHref }: { labels: FeatureLabels; loginHref: string; signupHref: string }) {
  const [board, setBoard] = useState<FeatureBoard | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);

  const load = () =>
    fetch("/api/feature-requests")
      .then((r) => (r.ok ? (r.json() as Promise<FeatureBoard>) : Promise.reject(new Error(String(r.status)))))
      .then(setBoard)
      .catch(() => setLoadFailed(true));

  useEffect(() => {
    void load();
  }, []);

  const patchItem = (id: string, change: (item: FeatureItem) => FeatureItem) =>
    setBoard((b) => b && { ...b, items: b.items.map((i) => (i.id === id ? change(i) : i)) });

  const pending = useRef(new Set<string>()); // a fast double-click must not send PUT and DELETE together

  const toggleVote = async (item: FeatureItem) => {
    if (pending.current.has(item.id)) return;
    pending.current.add(item.id);
    const on = !item.votedByMe;
    patchItem(item.id, (i) => ({ ...i, votedByMe: on, votes: i.votes + (on ? 1 : -1) }));
    try {
      const res = await fetch(`/api/feature-requests/${item.id}/vote`, { method: on ? "PUT" : "DELETE" });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      patchItem(item.id, (i) => ({ ...i, votedByMe: !on, votes: i.votes + (on ? -1 : 1) }));
      toast.error(l.failed);
    } finally {
      pending.current.delete(item.id);
    }
  };

  const setStatus = async (item: FeatureItem, status: FeatureStatus) => {
    const before = item.status;
    patchItem(item.id, (i) => ({ ...i, status }));
    try {
      const res = await fetch(`/api/feature-requests/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      patchItem(item.id, (i) => ({ ...i, status: before }));
      toast.error(l.failed);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const res = await fetch("/api/feature-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, description }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { code?: string } | null;
        return void toast.error(data?.code === "FEATURE_LIMIT" ? l.limitReached.replace("{max}", String(FEATURE_MAX_PER_USER)) : l.failed);
      }
      toast.success(l.added);
      setTitle("");
      setDescription("");
      await load();
    } catch {
      toast.error(l.failed);
    } finally {
      setSaving(false);
    }
  };

  // A failed reload after a submit keeps the board on screen; only the first load shows the error.
  if (!board && loadFailed) return <p className="text-center text-sm text-ink/70">{l.failed}</p>;
  if (!board) return <p className="flex items-center justify-center gap-2 text-sm text-ink/60"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />{l.loading}</p>;

  if (!board.signedIn) {
    return (
      <div className="rounded-2xl border border-ink/10 bg-white/60 p-6 text-center">
        <p className="text-sm text-ink/75">{l.loginPrompt}</p>
        <div className="mt-4 flex justify-center gap-3">
          <AuthLink href={loginHref} className={`hero-primary-button rounded-full px-5 py-2 text-sm font-semibold text-white ${focus}`}>{l.logIn}</AuthLink>
          <AuthLink href={signupHref} className={`rounded-full bg-white/70 px-5 py-2 text-sm font-semibold text-ink ring-1 ring-ink/10 hover:bg-white ${focus}`}>{l.signUp}</AuthLink>
        </div>
      </div>
    );
  }

  const votesText = (n: number) => (n === 1 ? l.votesOne : l.votesMany).replace("{n}", String(n));

  return (
    <div className="space-y-8">
      <form onSubmit={submit} className="space-y-3 rounded-2xl border border-ink/10 bg-white/60 p-5">
        <h2 className="text-sm font-semibold">{l.formTitle}</h2>
        <label className="block text-xs font-medium text-ink/70">
          {l.titleLabel}
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            minLength={FEATURE_TITLE.min}
            maxLength={FEATURE_TITLE.max}
            required
            placeholder={l.titlePlaceholder}
            className={`${field} mt-1`}
          />
        </label>
        <label className="block text-xs font-medium text-ink/70">
          {l.descLabel}
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={FEATURE_DESC_MAX}
            rows={3}
            placeholder={l.descPlaceholder}
            className={`${field} mt-1`}
          />
        </label>
        <button
          type="submit"
          disabled={saving || title.trim().length < FEATURE_TITLE.min}
          className={`hero-primary-button inline-flex items-center gap-2 rounded-full px-5 py-2 text-sm font-semibold text-white disabled:pointer-events-none disabled:opacity-40 ${focus}`}
        >
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
          {saving ? l.submitting : l.submit}
        </button>
      </form>

      <section aria-labelledby="board-title">
        <h2 id="board-title" className="mb-3 text-sm font-semibold">{l.listTitle}</h2>
        {board.items.length === 0 ? (
          <p className="text-sm text-ink/60">{l.empty}</p>
        ) : (
          <ul className="space-y-3">
            {board.items.map((item) => (
              <li key={item.id} className={`flex gap-4 rounded-2xl border border-ink/10 bg-white/60 p-4 ${item.status === "hidden" ? "opacity-50" : ""}`}>
                <button
                  type="button"
                  onClick={() => toggleVote(item)}
                  aria-pressed={item.votedByMe}
                  aria-label={`${l.vote}: ${item.title}`} // state comes from aria-pressed, not the label
                  className={`flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-xl text-xs font-bold transition-colors ${focus} ${
                    item.votedByMe ? "bg-leaf text-white" : "bg-white/80 text-ink ring-1 ring-ink/15 hover:bg-white"
                  }`}
                >
                  <ChevronUp className="h-4 w-4" aria-hidden />
                  <span className="tabular-nums">{item.votes}</span>
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <h3 className="text-sm font-semibold">{item.title}</h3>
                    {item.status !== "open" && (
                      <span className="rounded-full bg-mint/70 px-2 py-0.5 text-[11px] font-semibold text-leaf">{l.statuses[item.status]}</span>
                    )}
                  </div>
                  {item.description && <p className="mt-1 whitespace-pre-line break-words text-sm leading-relaxed text-ink/65">{item.description}</p>}
                  <p className="mt-2 text-xs text-ink/55">{votesText(item.votes)}</p>
                  {board.isAdmin && (
                    <label className="mt-2 flex items-center gap-2 text-xs text-ink/60">
                      {l.adminStatus}
                      <select
                        value={item.status}
                        onChange={(e) => setStatus(item, e.target.value as FeatureStatus)}
                        className={`rounded-lg border border-ink/15 bg-white/80 px-2 py-1 text-xs text-ink ${focus}`}
                      >
                        {FEATURE_STATUSES.map((s) => (
                          <option key={s} value={s}>{l.statuses[s]}</option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

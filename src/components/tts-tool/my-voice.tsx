"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Loader2, Mic, Square, Trash2, UserRound } from "lucide-react";
import { toast } from "sonner";
import {
  CUSTOM_VOICE_CONSENT_MAX_SECONDS,
  CUSTOM_VOICE_CONSENT_TEXT,
  CUSTOM_VOICE_SOURCE_SECONDS,
} from "@/lib/text-to-speech";
import { toReplicationWav } from "@/lib/voice-clip";

export type MyVoiceLabels = Record<
  | "title" | "subtitle" | "card" | "cardSub" | "create" | "redo" | "remove" | "removeConfirm" | "removed"
  | "help" | "step1" | "passage" | "step2" | "record" | "stop" | "recordAgain" | "processing" | "agree"
  | "save" | "saving" | "cancel" | "created" | "gone" | "tooShort" | "micError" | "rejected" | "notAllowed" | "capacity"
  | "loginNeeded" | "failed" | "buyCredits" | "paused" | "pausedVote" | "rejectedMinor" | "rejectedMismatch",
  string
>;

export type MyVoiceStatus = { signedIn: boolean; customVoice: boolean; canCreateVoice: boolean; voicePaused: boolean };

// ms/mime: what the browser recorded, sent along so a rejected clip can be traced (the audio itself is never kept).
type Clip = { wav: Blob; seconds: number; url: string; ms: number; mime: string };

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7cc3dd]";
const pill = `inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${focus}`;
const ghost = `${pill} bg-white/60 text-ink hover:bg-white/80`;

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Record one clip from the microphone (auto-stops at maxSeconds) and hand it back as 24 kHz WAV. */
function ClipRecorder({
  l, minSeconds, maxSeconds, clip, onClip, disabled,
}: {
  l: MyVoiceLabels;
  minSeconds: number;
  maxSeconds: number;
  clip: Clip | null;
  onClip: (clip: Clip) => void;
  disabled?: boolean;
}) {
  const [state, setState] = useState<"idle" | "recording" | "processing">("idle");
  const [elapsed, setElapsed] = useState(0);
  const recRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const release = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };
  // Leaving the page mid-recording must free the mic and not run the finish handler.
  useEffect(() => () => {
    const rec = recRef.current;
    if (rec) {
      rec.onstop = null;
      if (rec.state === "recording") rec.stop();
    }
    release();
  }, []);

  const start = async () => {
    if (streamRef.current) return; // a second tap while the permission prompt is open
    let stream: MediaStream;
    let rec: MediaRecorder;
    try {
      streamRef.current = stream = await navigator.mediaDevices.getUserMedia({
        // Google asks for an unmodified recording; browser echo/noise/gain processing alters the voice.
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
      });
      rec = new MediaRecorder(stream);
    } catch {
      release();
      return void toast.error(l.micError);
    }
    const parts: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size > 0 && parts.push(e.data);
    const t0 = Date.now();
    rec.onstop = async () => {
      release();
      setState("processing");
      try {
        const out = await toReplicationWav(new Blob(parts, { type: rec.mimeType }));
        if (out.seconds < minSeconds) toast.error(l.tooShort.replace("{min}", String(minSeconds)));
        else onClip({ ...out, url: URL.createObjectURL(out.wav), ms: Date.now() - t0, mime: rec.mimeType });
      } catch {
        toast.error(l.failed);
      } finally {
        setState("idle");
      }
    };
    recRef.current = rec;
    rec.start();
    setElapsed(0);
    setState("recording");
    timerRef.current = setInterval(() => {
      const s = (Date.now() - t0) / 1000;
      setElapsed(s);
      if (s >= maxSeconds && rec.state === "recording") rec.stop();
    }, 200);
  };

  const stop = () => recRef.current?.state === "recording" && recRef.current.stop();

  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      {state === "recording" ? (
        <button type="button" onClick={stop} className={`${pill} bg-[#ba1a1a] text-white`}>
          <Square className="h-3.5 w-3.5 fill-current" aria-hidden />
          {l.stop} · {clock(elapsed)} / {clock(maxSeconds)}
        </button>
      ) : (
        <button type="button" onClick={start} disabled={disabled || state === "processing"} className={ghost}>
          {state === "processing" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Mic className="h-3.5 w-3.5" aria-hidden />}
          {state === "processing" ? l.processing : clip ? l.recordAgain : l.record}
        </button>
      )}
      {clip && state === "idle" && (
        <>
          <audio src={clip.url} controls className="h-9 max-w-full" />
          <span className="text-xs tabular-nums text-ink/60">{clock(clip.seconds)}</span>
        </>
      )}
    </div>
  );
}

export function MyVoice({
  labels: l, status, selected, pricingHref, voteHref, onSelect, onChanged, onRemoved, onNeedLogin,
}: {
  labels: MyVoiceLabels;
  status: MyVoiceStatus | null;
  selected: boolean;
  pricingHref: string;
  voteHref: string;
  onSelect: () => void;
  onChanged: () => void; // re-read status after create / delete
  onRemoved: () => void; // the user deleted the voice they had selected
  onNeedLogin: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<Clip | null>(null);
  const [consent, setConsent] = useState<Clip | null>(null);
  const [agree, setAgree] = useState(false);
  const [saving, setSaving] = useState(false);

  const replace = (set: typeof setSource) => (next: Clip) =>
    set((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return next;
    });

  const reset = () => {
    [source, consent].forEach((c) => c && URL.revokeObjectURL(c.url));
    setSource(null);
    setConsent(null);
    setAgree(false);
    setOpen(false);
  };

  const submit = async () => {
    if (!source || !consent || !agree || saving) return;
    setSaving(true);
    try {
      const body = new FormData();
      body.append("source", source.wav, "source.wav");
      body.append("consent", consent.wav, "consent.wav");
      body.append("meta", JSON.stringify({ source: { ms: source.ms, mime: source.mime }, consent: { ms: consent.ms, mime: consent.mime } }));
      const res = await fetch("/api/text-to-speech/voice", { method: "POST", body });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { code?: string } | null;
        const byCode: Record<string, string> = {
          VOICE_REJECTED: l.rejected,
          VOICE_REJECTED_MINOR: l.rejectedMinor,
          VOICE_REJECTED_MISMATCH: l.rejectedMismatch,
          VOICE_PAUSED: l.paused,
          VOICE_NOT_ALLOWED: l.notAllowed,
          VOICE_CAPACITY: l.capacity,
        };
        return void toast.error((data?.code && byCode[data.code]) || l.failed);
      }
      toast.success(l.created);
      reset();
      onChanged();
      onSelect();
    } catch {
      toast.error(l.failed);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(l.removeConfirm)) return;
    try {
      const res = await fetch("/api/text-to-speech/voice", { method: "DELETE" });
      if (!res.ok) return void toast.error(l.failed);
      toast.success(l.removed);
      if (selected) onRemoved();
      onChanged();
    } catch {
      toast.error(l.failed);
    }
  };

  if (!status) return null;

  const { min, max } = CUSTOM_VOICE_SOURCE_SECONDS;
  return (
    <div className="mt-5 border-t border-ink/10 pt-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className="text-sm font-semibold">{l.title}</p>
        <p className="text-xs text-ink/55">{l.subtitle}</p>
      </div>

      {status.customVoice ? (
        <div className="mt-3 flex flex-wrap items-center gap-2.5">
          <div role="radiogroup" aria-label={l.title} className="min-w-[14rem] sm:w-[calc(25%-0.4rem)]">
            <button
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={onSelect}
              className={`flex w-full items-center gap-3 rounded-2xl py-3 pl-3 pr-3 text-left transition-all ${focus} ${
                selected ? "bg-white/60 ring-2 ring-[#7cc3dd] shadow-[0_0_28px_rgba(192,132,252,0.25)]" : "bg-white/60 ring-1 ring-ink/10 hover:bg-white/80"
              }`}
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-white shadow-lg" style={{ background: "linear-gradient(135deg, #15201b, #2f7d5b)" }}>
                <UserRound className="h-5 w-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{l.card}</span>
                <span className="block truncate text-xs text-ink/60">{l.cardSub}</span>
              </span>
              {selected && <Check className="h-4 w-4 shrink-0 text-[#e0b9ff]" aria-hidden />}
            </button>
          </div>
          {status.canCreateVoice && (
            <button type="button" onClick={() => setOpen(true)} className={ghost}>
              <Mic className="h-3.5 w-3.5" aria-hidden />
              {l.redo}
            </button>
          )}
          <button type="button" onClick={remove} className={ghost}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
            {l.remove}
          </button>
        </div>
      ) : status.voicePaused ? (
        <p className="mt-3 text-xs leading-relaxed text-ink/70">
          {l.paused}{" "}
          <Link href={voteHref} className="font-semibold underline underline-offset-2">
            {l.pausedVote}
          </Link>
        </p>
      ) : !status.signedIn ? (
        <button type="button" onClick={onNeedLogin} className={`${ghost} mt-3`}>
          <Mic className="h-3.5 w-3.5" aria-hidden />
          {l.loginNeeded}
        </button>
      ) : !status.canCreateVoice ? (
        <p className="mt-3 text-xs text-ink/70">
          {l.notAllowed}{" "}
          <Link href={pricingHref} className="font-semibold underline underline-offset-2">
            {l.buyCredits}
          </Link>
        </p>
      ) : (
        !open && (
          <button type="button" onClick={() => setOpen(true)} className={`${pill} hero-primary-button mt-3 text-white`}>
            <Mic className="h-3.5 w-3.5" aria-hidden />
            {l.create}
          </button>
        )
      )}

      {open && status.canCreateVoice && (
        <div className="mt-3 space-y-5 rounded-2xl bg-white/60 p-4 ring-1 ring-ink/10">
          <p className="text-xs leading-relaxed text-ink/65">{l.help}</p>

          <div>
            <p className="text-sm font-semibold">{l.step1.replace("{min}", String(min)).replace("{max}", String(max))}</p>
            <p lang="si" className="sinhala-text mt-2 rounded-xl bg-mint/40 p-3 text-lg leading-relaxed">{l.passage}</p>
            <ClipRecorder l={l} minSeconds={min} maxSeconds={max} clip={source} onClip={replace(setSource)} disabled={saving} />
          </div>

          <div>
            <p className="text-sm font-semibold">{l.step2}</p>
            <p lang="en" className="mt-2 rounded-xl bg-mint/40 p-3 text-base leading-relaxed">{CUSTOM_VOICE_CONSENT_TEXT}</p>
            <ClipRecorder l={l} minSeconds={3} maxSeconds={CUSTOM_VOICE_CONSENT_MAX_SECONDS} clip={consent} onClip={replace(setConsent)} disabled={saving} />
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-relaxed text-ink/75">
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#2f7d5b]" />
            <span>{l.agree}</span>
          </label>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={submit}
              disabled={!source || !consent || !agree || saving}
              className={`${pill} hero-primary-button text-white disabled:pointer-events-none disabled:opacity-40`}
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
              {saving ? l.saving : l.save}
            </button>
            {!saving && (
              <button type="button" onClick={reset} className={ghost}>
                {l.cancel}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

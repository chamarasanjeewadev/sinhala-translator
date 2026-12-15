"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { PromoCodeForm } from "@/components/promo-code-form";
import { trackEvent } from "@/lib/analytics";
import { errorText } from "@/lib/problem-events";
import { useSearchParams, useRouter } from "next/navigation";
import Image from "next/image";
import {
  Mic,
  Search,
  FileText,
  Trash2,
  Copy,
  Check,
  X,
  LogOut,
  Upload,
  Loader2,
  AlertCircle,
  Eye,
  Pencil,
  Globe,
  Star,
  House,
  Captions,
  BookOpen,
  Tag,
  CircleHelp,
  ArrowUpRight,
  Sparkles,
  Wallet,
  ListMusic,
  LayoutGrid,
  LifeBuoy,
} from "lucide-react";
import { toast } from "sonner";
import { ToolsMenu } from "@/components/navbar";
import { TOOLS, IconTile, CostBadge, costNote, CHUNK_MINUTES } from "@/components/tool-catalog";
import { PaywallBuy, usePaywallPack } from "@/components/paywall-buy";
import { OnboardingTour, tourSeen, type TourStep } from "@/components/onboarding-tour";
import { LocaleLink } from "@/components/locale-link";
import { LanguageSwitcher } from "@/components/language-switcher";
import { MarkdownView } from "@/components/markdown-view";
import { MarkdownEditorPane } from "@/components/markdown-editor-pane";
import { ExportMenu, type ExportMenuLabels } from "@/components/export-menu";
import type { ExportSource } from "@/lib/transcript-export";
import { useDictionary } from "@/lib/i18n/dictionary-context";
import { apiErrorMessage } from "@/lib/client-error";
import { useLocale } from "@/lib/i18n/locale-context";
import { localePath, t as fill } from "@/lib/i18n/utils";
import { createClient } from "@/lib/supabase/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Transcription, AnalyzeResponse, ChunkTranscribeResponse, TranslateResponse } from "@/lib/types";
import { AudioRecorder } from "@/components/audio-recorder";
import { AudioUploader } from "@/components/audio-uploader";
import { getAudioDuration, blobToBase64 } from "@/lib/audio-utils";
import { extractAudioChunks } from "@/lib/video-audio";

interface DashboardContentProps {
  initialCredits: number;
  initialTranscriptions: Transcription[];
}

type TranscribeState =
  | "idle"
  | "analyzing"
  | "ready"
  | "processing"
  | "partial";

// GA4 purchase from the Stripe success redirect, once per checkout session
// (GA4 also dedupes on transaction_id). $0 promo checkouts are tracked apart.
type PurchaseStatus = {
  status?: string;
  amountTotal?: number | null;
  currency?: string | null;
  packageId?: string | null;
};

function trackPurchase(sessionId: string | null) {
  if (!sessionId) return;
  const key = `hv_purchase_tracked_${sessionId}`;
  try {
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
  } catch {
    // storage blocked: GA4's transaction_id dedupe still applies
  }
  fetch(`/api/stripe/session-status?session_id=${encodeURIComponent(sessionId)}`)
    .then((res) => (res.ok ? (res.json() as Promise<PurchaseStatus>) : null))
    .then(
      (data: PurchaseStatus | null) => {
        if (!data) return;
        const value = (data.amountTotal ?? 0) / 100;
        if (data.status === "paid" && value > 0) {
          trackEvent("purchase", {
            transaction_id: sessionId,
            value,
            currency: (data.currency ?? "usd").toUpperCase(),
            package_id: data.packageId,
          });
        } else if (data.status === "paid" || data.status === "no_payment_required") {
          trackEvent("promo_checkout", { package_id: data.packageId });
        }
      }
    )
    .catch(() => {});
}

function formatDuration(seconds: number | null): string {
  if (!seconds) return "—";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function formatDurationFull(seconds: number): string {
  const min = Math.floor(seconds / 60);
  const sec = Math.round(seconds % 60);
  return `${min}:${sec.toString().padStart(2, "0")}`;
}

function calcTranslationCredits(text: string): number {
  return Math.max(1, Math.ceil(text.length / 1000));
}

const PAYWALL_BUTTON =
  "inline-flex h-11 items-center justify-center rounded-full bg-ink px-5 text-sm font-semibold text-white transition-colors hover:bg-ink-2";

/**
 * A run that stopped early and the chunk to continue from. `unsaved` = the text is billed but the save
 * failed, so the next run only retries the save (`id` is missing when nothing was ever saved).
 */
type PartialRun = { id?: string; text: string; nextChunk: number; creditsUsed: number; unsaved?: boolean };

export function DashboardContent({
  initialCredits,
  initialTranscriptions,
}: DashboardContentProps) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const dict = useDictionary();
  const locale = useLocale();
  const d = dict.dashboard;
  const nav = dict.navbar;
  const supabaseRef = useRef<SupabaseClient | null>(null);

  function getSupabase() {
    if (!supabaseRef.current) {
      supabaseRef.current = createClient();
    }
    return supabaseRef.current;
  }

  const handleSignOut = async () => {
    const supabase = getSupabase();
    await supabase.auth.signOut();
    router.push(localePath("/", locale));
    router.refresh();
  };

  // ── Core data state ──
  const [credits, setCredits] = useState(initialCredits);
  const [transcriptions, setTranscriptions] = useState(initialTranscriptions);

  // ── Tools hub + onboarding tour ──
  const hubTools = TOOLS.filter((t) => t.key !== "transcribe");
  const [tourOpen, setTourOpen] = useState(false);
  const tourUserRef = useRef<string | null>(null);
  const tour = d.tour;
  const tourSteps: TourStep[] = [
    { title: tour.welcomeTitle, body: tour.welcomeBody, icon: Sparkles, tone: "lilac" },
    { target: "credits", title: tour.creditsTitle, body: tour.creditsBody, icon: Wallet, tone: "mint" },
    { target: "buy", title: tour.buyTitle, body: tour.buyBody, icon: Wallet, tone: "peach" },
    { target: "mode", title: tour.modeTitle, body: tour.modeBody, icon: Upload, tone: "sky" },
    { target: "record", title: tour.recordTitle, body: tour.recordBody, icon: Mic, tone: "mint" },
    { target: "tools", title: tour.toolsTitle, body: tour.toolsBody, icon: LayoutGrid, tone: "lilac" },
    ...hubTools.map((t) => ({
      target: `tool-${t.key}`,
      title: nav[t.key],
      body: d.toolDesc[t.key],
      icon: t.icon,
      tone: t.tone,
    })),
    { target: "list", title: tour.listTitle, body: tour.listBody, icon: ListMusic, tone: "sky" },
    { target: "help", title: tour.helpTitle, body: tour.helpBody, icon: CircleHelp, tone: "pink" },
  ];

  // Auto-start once per user, only for new accounts (created in the last 7 days)
  // or anyone who hasn't transcribed anything yet.
  useEffect(() => {
    let cancelled = false;
    getSupabase()
      .auth.getUser()
      .then(({ data: { user } }) => {
        if (cancelled || !user) return;
        tourUserRef.current = user.id;
        if (tourSeen.get(user.id)) return;
        const isNew = Date.now() - new Date(user.created_at).getTime() < 7 * 24 * 3600 * 1000;
        if (isNew || initialTranscriptions.length === 0) {
          window.setTimeout(() => !cancelled && setTourOpen(true), 700);
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, []);

  const closeTour = useCallback(() => {
    setTourOpen(false);
    if (tourUserRef.current) tourSeen.set(tourUserRef.current);
  }, []);

  // ── UI state ──
  const [filter, setFilter] = useState<"all" | "today" | "week">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [showSearch, setShowSearch] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // ── View / Edit modal state ──
  const [viewTranscription, setViewTranscription] =
    useState<Transcription | null>(null);
  const [editTranscription, setEditTranscription] =
    useState<Transcription | null>(null);
  const [editText, setEditText] = useState("");
  const [editEnglishText, setEditEnglishText] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  // ── Translation state ──
  const [translateTarget, setTranslateTarget] = useState<Transcription | null>(null);
  const [translatingId, setTranslatingId] = useState<string | null>(null);
  const [feedbackTranscriptionId, setFeedbackTranscriptionId] = useState<string | null>(null);
  // When set, the Edit modal was opened right after a transcription finished;
  // closing it (via any path) should then prompt for feedback on this id.
  const pendingFeedbackIdRef = useRef<string | null>(null);
  const [feedbackRating, setFeedbackRating] = useState<number>(0);
  const [feedbackComment, setFeedbackComment] = useState("");
  const [wouldRecommend, setWouldRecommend] = useState<boolean | null>(null);
  const [recommendationReason, setRecommendationReason] = useState("");
  const [hasIssue, setHasIssue] = useState(false);
  const [issueText, setIssueText] = useState("");
  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState(false);

  // ── Transcription workspace state ──
  const [mode, setMode] = useState<"record" | "upload">("record");
  const [transcribeState, setTranscribeState] =
    useState<TranscribeState>("idle");
  const [audioSource, setAudioSource] = useState<Blob | null>(null);
  const [analyzeResult, setAnalyzeResult] = useState<AnalyzeResponse | null>(
    null
  );
  const [currentChunk, setCurrentChunk] = useState(0);
  const [totalChunks, setTotalChunks] = useState(0);
  const [accumulatedText, setAccumulatedText] = useState("");
  const [conversationMode, setConversationMode] = useState(false);
  const [withTimestamps, setWithTimestamps] = useState(false);
  const [partialRun, setPartialRun] = useState<PartialRun | null>(null);
  const paywall = usePaywallPack();
  const creditsUsedRef = useRef(0);
  const cancelledRef = useRef(false);

  const fetchCredits = useCallback(async () => {
    const res = await fetch("/api/credits");
    if (res.ok) {
      const data: { credits: number } = await res.json();
      setCredits(data.credits);
    }
  }, []);

  // ── Payment success ──
  useEffect(() => {
    if (searchParams.get("payment") !== "success") return;
    toast.success(d.paymentSuccess);
    trackPurchase(searchParams.get("session_id"));
    // Stripe webhooks are async — the credits DB update arrives seconds after
    // the checkout redirect. Poll a few times so the UI catches up.
    fetchCredits();
    const timers = [
      setTimeout(fetchCredits, 3000),
      setTimeout(fetchCredits, 7000),
      setTimeout(fetchCredits, 12000),
    ];
    return () => timers.forEach(clearTimeout);
  }, [searchParams, d.paymentSuccess, fetchCredits]);

  const fetchTranscriptions = useCallback(async (): Promise<
    Transcription[] | null
  > => {
    const res = await fetch("/api/transcriptions");
    if (res.ok) {
      const data: { transcriptions: Transcription[] } = await res.json();
      setTranscriptions(data.transcriptions);
      return data.transcriptions;
    }
    return null;
  }, []);

  // ── Transcription workspace handlers ──
  const resetState = useCallback(() => {
    setTranscribeState("idle");
    setAudioSource(null);
    setAnalyzeResult(null);
    setCurrentChunk(0);
    setTotalChunks(0);
    setAccumulatedText("");
    setPartialRun(null);
    setConversationMode(false);
    setWithTimestamps(false);
    creditsUsedRef.current = 0;
    cancelledRef.current = false;
  }, []);

  const openResult = useCallback(
    async (transcriptionId: string) => {
      resetState();

      // Open the Edit modal on the fresh transcription so the user can review /
      // edit / translate it. Feedback is deferred until that modal is closed.
      const list = await fetchTranscriptions();
      const fresh = list?.find((t) => t.id === transcriptionId);
      if (fresh) {
        setEditTranscription(fresh);
        setEditText(fresh.transcription_text);
        setEditEnglishText(fresh.english_translation ?? "");
        pendingFeedbackIdRef.current = transcriptionId;
      } else {
        // Fallback: couldn't load the saved transcription — ask for feedback directly.
        setFeedbackTranscriptionId(transcriptionId);
      }
    },
    [fetchTranscriptions, resetState]
  );

  // Single close path for the Edit modal. When the modal was opened right after a
  // transcription finished, closing it (Save / Cancel / ✕ / backdrop) prompts feedback.
  const closeEditModal = useCallback(() => {
    setEditTranscription(null);
    const pending = pendingFeedbackIdRef.current;
    if (pending) {
      setFeedbackTranscriptionId(pending);
      pendingFeedbackIdRef.current = null;
    }
  }, []);

  const resetFeedbackState = useCallback(() => {
    setFeedbackTranscriptionId(null);
    setFeedbackRating(0);
    setFeedbackComment("");
    setWouldRecommend(null);
    setRecommendationReason("");
    setHasIssue(false);
    setIssueText("");
    setIsSubmittingFeedback(false);
  }, []);

  const handleSubmitFeedback = useCallback(async () => {
    if (!feedbackTranscriptionId || feedbackRating < 1 || wouldRecommend === null) {
      toast.error(d.feedbackValidation);
      return;
    }

    if (hasIssue && issueText.trim() === "") {
      toast.error(d.feedbackIssueRequired);
      return;
    }

    if (!wouldRecommend && recommendationReason.trim() === "") {
      toast.error(d.feedbackWhyRequired);
      return;
    }

    setIsSubmittingFeedback(true);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcriptionId: feedbackTranscriptionId,
          rating: feedbackRating,
          feedback: feedbackComment.trim(),
          wouldRecommend,
          notRecommendReason: wouldRecommend ? null : recommendationReason.trim(),
          issue: hasIssue ? issueText.trim() : null,
        }),
      });

      if (!res.ok) {
        const data: { error?: string } = await res.json();
        toast.error(data.error || d.feedbackSubmitFailed);
        return;
      }

      toast.success(hasIssue ? d.feedbackIssueThanks : d.feedbackThanks);
      resetFeedbackState();
    } catch {
      toast.error(d.feedbackSubmitFailed);
    } finally {
      setIsSubmittingFeedback(false);
    }
  }, [
    d.feedbackIssueRequired,
    d.feedbackIssueThanks,
    d.feedbackSubmitFailed,
    d.feedbackThanks,
    d.feedbackValidation,
    d.feedbackWhyRequired,
    feedbackComment,
    hasIssue,
    issueText,
    feedbackRating,
    feedbackTranscriptionId,
    recommendationReason,
    resetFeedbackState,
    wouldRecommend,
  ]);

  const analyzeAudio = useCallback(
    async (source: Blob) => {
      setAudioSource(source);
      setTranscribeState("analyzing");

      try {
        const duration = await getAudioDuration(source);

        const res = await fetch("/api/transcribe/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ durationSeconds: duration }),
        });

        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
          trackEvent("transcription_failed", { stage: "analyze", status: res.status, code: data.code });
          toast.error(apiErrorMessage(data, d, d.transcriptionFailed));
          setTranscribeState("idle");
          return;
        }

        const result: AnalyzeResponse = await res.json();
        if (!result.canProceed) {
          trackEvent("credits_blocked", {
            feature: "transcription",
            stage: "analyze",
            needed: result.requiredCredits,
            available: result.currentCredits,
          });
        }
        setAnalyzeResult(result);
        setCredits(result.currentCredits);
        setTranscribeState("ready");
      } catch (err) {
        trackEvent("transcription_failed", { stage: "decode", message: errorText(err), type: source.type });
        toast.error(d.transcriptionFailed);
        setTranscribeState("idle");
      }
    },
    [d.transcriptionFailed]
  );

  const handleRecordingComplete = useCallback(
    (blob: Blob) => {
      analyzeAudio(blob);
    },
    [analyzeAudio]
  );

  const handleFileSelected = useCallback(
    (file: File) => {
      analyzeAudio(file);
    },
    [analyzeAudio]
  );

  // Runs as far as the balance reaches. Called again with `resume` to continue a partial run.
  const runTranscription = useCallback(async (resume: PartialRun | null) => {
    if (!audioSource || !analyzeResult) return;
    const firstChunk = resume?.nextChunk ?? 0;
    const lastChunk = resume?.unsaved ? firstChunk : firstChunk + credits; // exclusive: 1 credit per chunk

    const stoppedState = resume ? "partial" : "idle"; // a failed continue keeps the file, so it can be retried
    setTranscribeState("processing");
    cancelledRef.current = false;

    try {
      // One chunk past the balance tells us whether any audio is left over.
      const allChunks = await extractAudioChunks(audioSource, lastChunk + 1);
      const chunks = allChunks.slice(0, lastChunk);
      setTotalChunks(chunks.length);

      // Read from the list: the saved part may have been edited since.
      let fullText = resume && !resume.unsaved ? (transcriptions.find((t) => t.id === resume.id)?.transcription_text ?? resume.text) : (resume?.text ?? "");
      let usedCredits = resume?.creditsUsed ?? 0;
      let lastCreditsRemaining = credits;
      let isPartial = allChunks.length > chunks.length;
      let nextChunk = firstChunk;
      let failure: Record<string, string | number | undefined> | null = null;

      for (let i = firstChunk; i < chunks.length; i++) {
        if (cancelledRef.current) return;

        setCurrentChunk(i + 1);

        const base64 = await blobToBase64(chunks[i].blob);

        // In conversation mode, hand the previous transcript tail and the
        // speaker labels used so far to the server so Gemini keeps speaker
        // numbering consistent across chunks.
        const previousTail =
          conversationMode && fullText ? fullText.slice(-500) : undefined;
        const knownSpeakers = conversationMode
          ? [
              ...new Set(
                [...fullText.matchAll(/Speaker (\d+):/g)].map(
                  (m) => `Speaker ${m[1]}`
                )
              ),
            ]
          : undefined;

        let res: Response;
        try {
          res = await fetch("/api/transcribe/chunk", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              audio: base64,
              chunkIndex: i,
              totalChunks: chunks.length,
              chunkDurationSec: chunks[i].durationSec,
              conversation: conversationMode,
              timestamps: withTimestamps,
              previousTail,
              knownSpeakers,
            }),
          });
        } catch {
          // Network drop mid-run: earlier chunks are already billed, so save
          // them as a partial transcript instead of throwing them away.
          // With no text yet, the "nothing transcribed" branch below shows the toast.
          failure = { stage: "chunk_network", chunk: i };
          if (fullText) {
            toast.error(d.transcriptionFailed);
            isPartial = true;
          }
          break;
        }

        if (res.status === 402) {
          isPartial = true;
          trackEvent("credits_blocked", { feature: "transcription", stage: "mid_run" });
          toast.error(d.insufficientCredits);
          break;
        }

        if (!res.ok) {
          // A gateway timeout returns HTML, not JSON — don't let that throw away the partial.
          const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
          failure = { stage: "chunk", chunk: i, status: res.status, code: data.code };
          toast.error(apiErrorMessage(data, d, d.transcriptionFailed));
          if (fullText) {
            isPartial = true;
          }
          break;
        }

        const data = (await res.json().catch(() => null)) as ChunkTranscribeResponse | null;
        if (!data) {
          // Truncated body (connection cut mid-response): keep what's already billed.
          failure = { stage: "chunk_truncated", chunk: i };
          if (fullText) {
            toast.error(d.transcriptionFailed);
            isPartial = true;
          }
          break;
        }
        const separator = conversationMode || withTimestamps ? "\n" : " ";
        fullText += (fullText && data.text ? separator : "") + data.text;
        usedCredits++;
        nextChunk = i + 1;
        lastCreditsRemaining = data.creditsRemaining;
        setAccumulatedText(fullText);
        creditsUsedRef.current = usedCredits;
      }

      if (cancelledRef.current) return;
      if (failure) trackEvent("transcription_failed", { ...failure, chunks: chunks.length, saved_partial: !!fullText });

      if (fullText) {
        const saveRes = await fetch("/api/transcribe/save", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: fullText,
            durationSeconds: analyzeResult.durationSeconds,
            creditsUsed: usedCredits,
            isPartial,
            hasTimestamps: withTimestamps,
            isConversation: conversationMode,
            transcriptionId: resume?.id,
          }),
        }).catch(() => null);

        if (!saveRes?.ok) {
          const data = ((await saveRes?.json().catch(() => null)) ?? {}) as { error?: string; code?: string };
          trackEvent("transcription_failed", { stage: "save", status: saveRes?.status, code: data.code });
          // Already billed: keep the text so trying again saves it instead of transcribing it twice.
          setCredits(lastCreditsRemaining);
          setPartialRun({ id: resume?.id, text: fullText, nextChunk, creditsUsed: usedCredits, unsaved: true });
          toast.error(apiErrorMessage(data, d, d.transcriptionFailed));
          setTranscribeState("partial");
          return;
        }

        const saveData: { transcriptionId: string } = await saveRes.json();

        trackEvent("transcription_complete", {
          seconds: Math.round(analyzeResult.durationSeconds),
          partial: isPartial,
          source: audioSource instanceof File ? "upload" : "record",
        });
        setCredits(lastCreditsRemaining);
        if (isPartial) {
          setPartialRun({ id: saveData.transcriptionId, text: fullText, nextChunk, creditsUsed: usedCredits });
          setTranscribeState("partial");
          void fetchTranscriptions();
        } else {
          toast.success(d.transcriptionComplete);
          void openResult(saveData.transcriptionId);
        }
      } else {
        // No chunk done = out of credits at chunk 1, already logged as credits_blocked.
        if (!failure && usedCredits > 0) trackEvent("transcription_failed", { stage: "empty", chunks: chunks.length });
        toast.error(d.transcriptionFailed);
        setTranscribeState(stoppedState);
      }
    } catch (err) {
      trackEvent("transcription_failed", { stage: "process", message: errorText(err) });
      toast.error(d.transcriptionFailed);
      setTranscribeState(stoppedState);
    }
  }, [audioSource, analyzeResult, credits, transcriptions, conversationMode, withTimestamps, d.insufficientCredits, d.transcriptionFailed, d.transcriptionComplete, fetchTranscriptions, openResult]);

  // ── List action handlers ──
  const handleCopy = async (text: string, id: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    toast.success(d.copied);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const exportLabels: ExportMenuLabels = {
    download: d.download,
    pdf: d.exportPdf,
    word: d.exportWord,
    text: d.exportText,
    markdown: d.exportMarkdown,
    pdfHint: d.exportPdfHint,
    failed: d.exportFailed,
  };

  const exportSource = (t: Transcription): ExportSource => ({
    id: t.id,
    title: t.title,
    createdAt: t.created_at,
    sinhala: t.transcription_text,
    english: t.english_translation,
    labels: { sinhala: d.sinhala, english: d.english },
  });

  const handleDelete = async (id: string) => {
    if (!confirm(d.deleteConfirm)) return;

    const res = await fetch(`/api/transcriptions?id=${id}`, {
      method: "DELETE",
    });

    if (res.ok) {
      setTranscriptions((prev) => prev.filter((t) => t.id !== id));
      toast.success(d.deleted);
    } else {
      toast.error(d.deleteFailed);
    }
  };

  // ── Edit handlers ──
  const openEdit = (t: Transcription) => {
    setEditTranscription(t);
    setEditText(t.transcription_text);
    setEditEnglishText(t.english_translation ?? "");
  };

  const handleSaveEdit = async () => {
    if (!editTranscription) return;
    setIsSaving(true);

    const body: { text?: string; englishTranslation?: string } = {};
    if (editText !== editTranscription.transcription_text) body.text = editText;
    if (editEnglishText !== (editTranscription.english_translation ?? ""))
      body.englishTranslation = editEnglishText;

    if (Object.keys(body).length === 0) {
      setIsSaving(false);
      closeEditModal();
      return;
    }

    const res = await fetch(`/api/transcriptions?id=${editTranscription.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    setIsSaving(false);
    if (res.ok) {
      setTranscriptions((prev) =>
        prev.map((t) =>
          t.id === editTranscription.id
            ? {
                ...t,
                transcription_text: body.text ?? t.transcription_text,
                english_translation:
                  body.englishTranslation !== undefined
                    ? body.englishTranslation
                    : t.english_translation,
              }
            : t
        )
      );
      toast.success(d.saveSuccess);
      closeEditModal();
    } else {
      toast.error(d.saveFailed);
    }
  };

  // ── Translation handler ──
  const handleTranslate = async () => {
    if (!translateTarget) return;
    const target = translateTarget;
    setTranslateTarget(null);
    setTranslatingId(target.id);

    try {
      const res = await fetch("/api/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcriptionId: target.id,
          text: target.transcription_text,
        }),
      });

      if (res.status === 402) {
        const data: { error: string; creditsNeeded?: number; creditsAvailable?: number } =
          await res.json();
        toast.error(
          data.error ||
            d.insufficientCreditsForTranslation
              .replace("{needed}", String(data.creditsNeeded ?? "?"))
              .replace("{available}", String(data.creditsAvailable ?? credits))
        );
        return;
      }

      if (!res.ok) {
        toast.error(d.translationFailed);
        return;
      }

      const data: TranslateResponse = await res.json();
      setCredits(data.creditsRemaining);
      setTranscriptions((prev) =>
        prev.map((t) =>
          t.id === target.id
            ? { ...t, english_translation: data.translation }
            : t
        )
      );
      // Reflect the result in the Edit modal if it's showing this record
      if (editTranscription?.id === target.id) {
        setEditEnglishText(data.translation);
        setEditTranscription({
          ...editTranscription,
          english_translation: data.translation,
        });
      }
      toast.success(d.translationSaved);
    } catch {
      toast.error(d.translationFailed);
    } finally {
      setTranslatingId(null);
    }
  };

  // ── Filtering + grouping ──
  const filteredTranscriptions = transcriptions.filter((t) => {
    if (
      searchQuery &&
      !t.transcription_text.toLowerCase().includes(searchQuery.toLowerCase())
    ) {
      return false;
    }

    if (filter === "today") {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      return new Date(t.created_at) >= today;
    } else if (filter === "week") {
      const weekAgo = new Date();
      weekAgo.setDate(weekAgo.getDate() - 7);
      return new Date(t.created_at) >= weekAgo;
    }

    return true;
  });

  const groupedTranscriptions = filteredTranscriptions.reduce(
    (acc, t) => {
      const date = new Date(t.created_at);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const yesterday = new Date(today);
      yesterday.setDate(yesterday.getDate() - 1);

      let dateKey: string;
      if (date >= today) {
        dateKey = d.filterToday;
      } else if (date >= yesterday) {
        dateKey = "Yesterday";
      } else {
        dateKey = date.toLocaleDateString("en-US", {
          month: "long",
          day: "numeric",
          year:
            date.getFullYear() !== today.getFullYear() ? "numeric" : undefined,
        });
      }

      if (!acc[dateKey]) {
        acc[dateKey] = [];
      }
      acc[dateKey].push(t);
      return acc;
    },
    {} as Record<string, Transcription[]>
  );

  const noCredits = credits <= 0;
  const shortBy = analyzeResult ? analyzeResult.requiredCredits - credits : 0;
  // At least 1: decoded chunks can run slightly past the length the file reports.
  const creditsForRest = analyzeResult && partialRun ? Math.max(1, analyzeResult.requiredCredits - partialRun.nextChunk) : 0;
  const flatTranscriptions = Object.entries(groupedTranscriptions);
  const progressPercent =
    totalChunks > 0 ? Math.round((currentChunk / totalChunks) * 100) : 0;

  return (
    <div className="min-h-screen bg-paper-2 text-ink pb-16">
      {/* ── Glassmorphic Navbar ── */}
      <header className="glass-panel shadow-ambient sticky top-0 z-40">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-4 whitespace-nowrap">
          {/* Left: Brand + Nav */}
          <div className="flex items-center gap-6">
            <LocaleLink href="/" className="flex items-center gap-2.5">
              <Image
                src="/logo.png"
                alt="HelaVoice.lk"
                width={32}
                height={32}
                className="w-8 h-8 rounded-xl object-cover"
              />
              <span className="text-base font-bold hidden sm:block font-display text-ink">
                HelaVoice.lk
              </span>
            </LocaleLink>

            <nav className="hidden lg:flex items-center gap-1">
              <LocaleLink
                href="/"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium text-muted-ink hover:text-ink hover:bg-lilac transition-colors"
              >
                <House className="w-4 h-4" />
                {d.home}
              </LocaleLink>
              <LocaleLink
                href="/dashboard/subtitles"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium text-muted-ink hover:text-ink hover:bg-lilac transition-colors"
              >
                <Captions className="w-4 h-4" />
                {nav.subtitles}
              </LocaleLink>
              <ToolsMenu signedIn />
              <LocaleLink
                href="/blog"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium text-muted-ink hover:text-ink hover:bg-lilac transition-colors"
              >
                <BookOpen className="w-4 h-4" />
                {nav.blog}
              </LocaleLink>
              <LocaleLink
                href="/pricing"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium text-muted-ink hover:text-ink hover:bg-lilac transition-colors"
              >
                <Tag className="w-4 h-4" />
                {nav.pricing}
              </LocaleLink>
            </nav>
          </div>

          {/* Right: Credits + Language + Sign Out */}
          <div className="flex items-center gap-2 sm:gap-3">
            {/* Credits pill */}
            <LocaleLink
              href="/dashboard/credits"
              data-tour="credits"
              title={dict.navbar.creditHistory}
              className="bg-sheet rounded-full px-3 py-1.5 flex items-center gap-2 shadow-[0_10px_30px_rgba(21,32,27,0.06)] transition-colors hover:bg-paper-3"
            >
              <div className="w-6 h-6 rounded-lg bg-ink flex items-center justify-center shrink-0">
                <FileText className="w-3 h-3 text-white" />
              </div>
              <div className="leading-tight">
                <div className="text-[11px] text-muted-ink">{d.creditsLabel}</div>
                <div className="text-sm font-bold text-ink">{credits}</div>
              </div>
            </LocaleLink>

            <LocaleLink
              href="/pricing"
              data-tour="buy"
              className="inline-flex items-center whitespace-nowrap bg-ink text-white px-3 py-1.5 sm:px-4 sm:py-2 rounded-full text-xs sm:text-sm font-semibold transition-colors hover:bg-ink-2"
            >
              {d.buyCredits}
            </LocaleLink>

            <div className="[&_button]:text-muted-ink [&_button]:hover:text-ink">
              <LanguageSwitcher />
            </div>

            <button
              type="button"
              data-tour="help"
              onClick={() => setTourOpen(true)}
              title={d.takeTour}
              aria-label={d.takeTour}
              className="w-9 h-9 flex items-center justify-center rounded-full text-muted-ink hover:text-ink hover:bg-lilac transition-colors"
            >
              <CircleHelp className="w-5 h-5" />
            </button>

            <button
              onClick={handleSignOut}
              className="flex items-center gap-1.5 px-3 py-2 rounded-full text-sm text-muted-ink hover:text-ink hover:bg-lilac transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">{nav.signOut}</span>
            </button>
          </div>
        </div>
      </header>

      {/* ── Hero / Transcription Workspace ── */}
      <section className="bg-paper pt-12 pb-14">
        <div className="max-w-3xl mx-auto px-4 sm:px-6">
          {/* ── Idle ── */}
          {transcribeState === "idle" && (
            <>
              <div className="text-center mb-8">
                <h1 className="font-display text-3xl md:text-4xl font-bold text-ink mb-3">
                  {d.transcribeTitle}
                </h1>
                <p className="text-muted-ink text-base">{d.transcribeDesc}</p>
              </div>

              <div
                role="tablist"
                aria-label={d.inputMethod}
                data-tour="mode"
                className="flex gap-1 p-1 mb-6 max-w-sm mx-auto rounded-full bg-lilac"
              >
                <button
                  role="tab"
                  aria-selected={mode === "record"}
                  onClick={() => setMode("record")}
                  className={`flex-1 flex items-center justify-center gap-2 py-1.5 px-4 rounded-full text-sm font-semibold transition-all ${
                    mode === "record"
                      ? "bg-white text-ink shadow-sm"
                      : "text-muted-ink hover:text-ink"
                  }`}
                >
                  <IconTile icon={Mic} tone="mint" size="sm" className="rounded-full" />
                  {d.record}
                </button>
                <button
                  role="tab"
                  aria-selected={mode === "upload"}
                  onClick={() => setMode("upload")}
                  className={`flex-1 flex items-center justify-center gap-2 py-1.5 px-4 rounded-full text-sm font-semibold transition-all ${
                    mode === "upload"
                      ? "bg-white text-ink shadow-sm"
                      : "text-muted-ink hover:text-ink"
                  }`}
                >
                  <IconTile icon={Upload} tone="sky" size="sm" className="rounded-full" />
                  {d.upload}
                </button>
              </div>

              <div data-tour="record">
              {mode === "record" ? (
                <AudioRecorder
                  onRecordingComplete={handleRecordingComplete}
                  disabled={noCredits}
                />
              ) : (
                <AudioUploader
                  onFileSelected={handleFileSelected}
                  disabled={noCredits}
                />
              )}
              </div>

              {noCredits && (
                <div className="mt-6 rounded-2xl border border-ink/10 bg-white px-5 py-5 text-center">
                  <p className="font-semibold text-ink">{d.outOfCredits}</p>
                  <p className="mt-1 text-sm text-muted-ink">
                    {fill(d.outOfCreditsBody, {
                      credits: paywall.pack.credits,
                      price: paywall.price,
                      minutes: paywall.pack.credits * CHUNK_MINUTES,
                    })}
                  </p>
                  <div className="mt-4 flex justify-center">
                    <PaywallBuy
                      className="inline-flex h-11 items-center justify-center rounded-full bg-ink px-6 text-sm font-semibold text-white transition-colors hover:bg-ink-2"
                      onPaid={fetchCredits}
                    />
                  </div>
                </div>
              )}

              <div className="mt-4 flex justify-center">
                <PromoCodeForm onRedeemed={setCredits} />
              </div>
            </>
          )}

          {/* ── Analyzing ── */}
          {transcribeState === "analyzing" && (
            <div className="flex flex-col items-center justify-center py-20 gap-4">
              <Loader2 className="w-8 h-8 text-ink animate-spin" />
              <p className="text-muted-ink text-base font-medium">{d.analyzing}</p>
            </div>
          )}

          {/* ── Ready ── */}
          {transcribeState === "ready" && analyzeResult && (
            <div>
              <div className="text-center mb-6">
                <h1 className="font-display text-3xl md:text-4xl font-bold text-ink mb-3">
                  {d.transcribeTitle}
                </h1>
              </div>

              <div className="bg-sheet rounded-2xl shadow-[0_10px_30px_rgba(21,32,27,0.06)] p-6 space-y-4 max-w-md mx-auto">
                <div className="flex items-center justify-between">
                  <span className="text-muted-ink text-sm">{d.audioDuration}</span>
                  <span className="text-ink font-mono font-bold text-sm">
                    {formatDurationFull(analyzeResult.durationSeconds)}
                  </span>
                </div>
                <div className="h-px bg-paper-2" />
                <div className="flex items-center justify-between">
                  <span className="text-muted-ink text-sm">
                    {d.creditsRequired}{" "}
                    <span className="text-xs">({d.perMinute})</span>
                  </span>
                  <span className="text-ink font-bold text-sm">
                    {analyzeResult.requiredCredits}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-ink text-sm">{d.creditsAvailable}</span>
                  <span className="text-ink font-bold text-sm">
                    {credits}
                  </span>
                </div>

                <div className="h-px bg-paper-2" />
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-ink text-sm font-semibold">
                      {d.conversationMode}
                    </p>
                    <p className="text-muted-ink text-xs mt-0.5">
                      {d.conversationModeDesc}
                    </p>
                  </div>
                  <ModeSwitch
                    label={d.conversationMode}
                    checked={conversationMode}
                    onChange={setConversationMode}
                  />
                </div>
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-ink text-sm font-semibold">
                      {d.timestampsToggle}
                    </p>
                    <p className="text-muted-ink text-xs mt-0.5">
                      {d.timestampsToggleDesc}
                    </p>
                  </div>
                  <ModeSwitch
                    label={d.timestampsToggle}
                    checked={withTimestamps}
                    onChange={setWithTimestamps}
                  />
                </div>

                {shortBy > 0 && (
                  <div className="space-y-3 rounded-xl bg-mint/70 px-4 py-4">
                    <p className="text-sm font-semibold text-ink">
                      {credits > 0 ? fill(d.creditsCoverFirst, { minutes: credits * CHUNK_MINUTES }) : d.outOfCredits}
                    </p>
                    <PaywallBuy need={shortBy} className={PAYWALL_BUTTON} onPaid={fetchCredits} keepPage />
                  </div>
                )}
              </div>

              <div className="flex gap-3 mt-6 max-w-md mx-auto">
                <button
                  onClick={() => {
                    setTranscribeState("idle");
                    setAudioSource(null);
                    setAnalyzeResult(null);
                  }}
                  className="flex-1 py-3 rounded-full font-semibold bg-lilac text-muted-ink hover:bg-paper-3 transition-colors text-sm"
                >
                  {d.cancel}
                </button>
                <button
                  onClick={() => runTranscription(null)}
                  disabled={credits < 1}
                  className="flex-1 bg-gradient-to-r from-ink to-ink-2 text-white py-3 rounded-full font-semibold text-sm transition-opacity hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed shadow-[0_10px_30px_rgba(21,32,27,0.06)]"
                >
                  {shortBy > 0 && credits > 0
                    ? fill(d.transcribeFirst, { minutes: credits * CHUNK_MINUTES })
                    : d.confirmTranscription}
                </button>
              </div>
            </div>
          )}

          {/* ── Stopped early: saved, and can continue ── */}
          {transcribeState === "partial" && partialRun && analyzeResult && (
            <div className="max-w-md mx-auto space-y-4">
              <h1 className="font-display text-2xl md:text-3xl font-bold text-ink text-center">
                {fill(d.partialTitle, {
                  done: partialRun.nextChunk * CHUNK_MINUTES,
                  total: Math.ceil(analyzeResult.durationSeconds / 60),
                })}
              </h1>
              <div className="bg-sheet rounded-2xl shadow-[0_10px_30px_rgba(21,32,27,0.06)] p-4 max-h-48 overflow-y-auto">
                <p className="text-sm text-ink leading-relaxed sinhala-text whitespace-pre-wrap">{partialRun.text}</p>
              </div>
              <p role="status" className="text-sm text-muted-ink text-center">{partialRun.unsaved ? d.saveFailedKept : fill(d.partialBody, { credits: creditsForRest })}</p>
              {!partialRun.unsaved && creditsForRest > credits && (
                <div className="rounded-xl bg-mint/70 px-4 py-4">
                  <PaywallBuy need={creditsForRest - credits} className={PAYWALL_BUTTON} onPaid={fetchCredits} keepPage />
                </div>
              )}
              <div className="flex gap-3">
                {partialRun.id && !partialRun.unsaved && (
                  <button
                    onClick={() => void openResult(partialRun.id!)}
                    className="flex-1 py-3 rounded-full font-semibold bg-lilac text-muted-ink hover:bg-paper-3 transition-colors text-sm"
                  >
                    {d.openPartial}
                  </button>
                )}
                {(credits > 0 || partialRun.unsaved) && (
                  <button
                    onClick={() => runTranscription(partialRun)}
                    className="flex-1 bg-gradient-to-r from-ink to-ink-2 text-white py-3 rounded-full font-semibold text-sm transition-opacity hover:opacity-90"
                  >
                    {partialRun.unsaved ? d.saveAgain : d.continueTranscription}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* ── Processing ── */}
          {transcribeState === "processing" && (
            <div className="max-w-md mx-auto py-8 space-y-6">
              <div>
                <div className="flex items-center justify-between text-sm mb-2">
                  <span className="text-muted-ink">
                    {d.processingChunk
                      .replace("{current}", String(currentChunk))
                      .replace("{total}", String(totalChunks))}
                  </span>
                  <span className="text-muted-ink font-mono tabular-nums">
                    {progressPercent}%
                  </span>
                </div>
                <div className="w-full bg-lilac rounded-full h-2">
                  <div
                    className="bg-gradient-to-r from-ink to-ink-2 h-2 rounded-full transition-all duration-500"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
              </div>

              {accumulatedText && (
                <div className="bg-sheet rounded-2xl shadow-[0_10px_30px_rgba(21,32,27,0.06)] p-4 max-h-48 overflow-y-auto">
                  <p className="text-sm text-ink leading-relaxed sinhala-text whitespace-pre-wrap">
                    {accumulatedText}
                  </p>
                </div>
              )}

              <div className="flex items-center justify-center gap-2 text-muted-ink">
                <Loader2 className="w-5 h-5 animate-spin text-ink" />
                <span className="text-sm font-medium">{d.transcribing}</span>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* ── Tools hub ── */}
      <section data-tour="tools" className="max-w-5xl mx-auto px-4 sm:px-6 pt-10">
        <div className="flex items-end justify-between gap-4 mb-4">
          <div>
            <h2 className="font-display text-lg font-bold text-ink flex items-center gap-2">
              <LayoutGrid className="w-5 h-5 text-[#7c3aed]" />
              {d.yourTools}
            </h2>
            <p className="text-sm text-muted-ink">{d.yourToolsDesc}</p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {hubTools.map((t) => (
            <LocaleLink
              key={t.key}
              href={t.appHref ?? t.href}
              data-tour={`tool-${t.key}`}
              className="group relative flex lg:flex-col items-start gap-3 rounded-2xl bg-white/80 border border-white p-4 shadow-[0_10px_30px_rgba(21,32,27,0.05)] transition-all hover:-translate-y-0.5 hover:bg-white hover:shadow-[0_16px_40px_rgba(21,32,27,0.09)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-ink"
            >
              <IconTile icon={t.icon} tone={t.tone} size="lg" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 font-semibold text-sm text-ink">
                  {nav[t.key]}
                  <CostBadge cost={t.cost} labels={nav} />
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted-ink line-clamp-3">{d.toolDesc[t.key]}</p>
                <p className="mt-1.5 text-xs font-medium text-ink/70">{costNote(nav, t.key)}</p>
              </div>
              <ArrowUpRight className="absolute right-3 top-3 w-4 h-4 text-muted-ink transition-colors group-hover:text-ink" />
            </LocaleLink>
          ))}
        </div>
      </section>

      {/* ── Recording List ── */}
      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-10">
        <div className="flex items-center justify-between mb-6 gap-4">
          <div className="flex items-center gap-3">
            <h2 data-tour="list" className="font-display text-lg font-bold text-ink flex items-center gap-2">
              <ListMusic className="w-5 h-5 text-[#0891b2]" />
              {d.recordingList}
            </h2>

            <div className="flex gap-1.5">
              {(["all", "today", "week"] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                    filter === f
                      ? "bg-ink text-white"
                      : "bg-sheet text-muted-ink hover:bg-lilac"
                  }`}
                >
                  {f === "all"
                    ? d.filterAll
                    : f === "today"
                      ? d.filterToday
                      : d.filterWeek}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {showSearch ? (
              <div className="relative flex items-center">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-ink" />
                <input
                  type="text"
                  autoFocus
                  placeholder={d.searchPlaceholder}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="bg-paper-2 focus:bg-paper-3 rounded-full pl-9 pr-9 py-2 text-sm text-ink placeholder:text-muted-ink focus:outline-none transition-colors w-48"
                />
                <button
                  onClick={() => {
                    setShowSearch(false);
                    setSearchQuery("");
                  }}
                  aria-label={d.clearSearch}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 bg-lilac hover:bg-paper-3 rounded-full flex items-center justify-center text-muted-ink transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <button
                onClick={() => setShowSearch(true)}
                aria-label={d.searchPlaceholder}
                className="w-9 h-9 bg-sheet hover:bg-lilac rounded-full flex items-center justify-center transition-colors shadow-[0_10px_30px_rgba(21,32,27,0.06)]"
              >
                <Search className="w-4 h-4 text-muted-ink" />
              </button>
            )}
          </div>
        </div>

        {/* Transcription list */}
        {filteredTranscriptions.length === 0 ? (
          <div className="bg-sheet rounded-2xl shadow-[0_10px_30px_rgba(21,32,27,0.06)] px-8 py-16 text-center">
            <div className="w-16 h-16 bg-lilac rounded-2xl flex items-center justify-center mx-auto mb-5">
              <Mic className="w-8 h-8 text-ink" />
            </div>
            <h3 className="font-display text-lg font-bold text-ink mb-2">
              {d.noTranscriptions}
            </h3>
            <p className="text-sm text-muted-ink max-w-xs mx-auto leading-relaxed">
              {d.noTranscriptionsDesc}
            </p>
          </div>
        ) : (
          <div className="bg-sheet rounded-2xl shadow-[0_10px_30px_rgba(21,32,27,0.06)] overflow-hidden">
            {flatTranscriptions.map(([date, items], groupIndex) => (
              <div key={date}>
                <div className="px-5 py-2.5 bg-paper-2">
                  <span className="text-xs font-semibold text-muted-ink uppercase tracking-widest">
                    {date}
                  </span>
                </div>

                {items.map((t, itemIndex) => {
                  const globalIndex =
                    flatTranscriptions
                      .slice(0, groupIndex)
                      .reduce((sum, [, g]) => sum + g.length, 0) + itemIndex;
                  const isEven = globalIndex % 2 === 0;

                  return (
                    <div
                      key={t.id}
                      className={`flex flex-wrap lg:flex-nowrap items-center gap-x-4 gap-y-2 px-4 sm:px-5 py-4 transition-colors hover:bg-lilac ${
                        isEven ? "bg-sheet" : "bg-paper-2"
                      }`}
                    >
                      {/* Left: text + metadata (own line below lg) */}
                      <div className="w-full lg:w-auto lg:flex-1 min-w-0">
                        <p className="text-sm text-ink line-clamp-1 font-medium sinhala-text leading-snug">
                          {t.transcription_text}
                        </p>
                        <p className="text-xs text-muted-ink mt-0.5 flex items-center gap-1 flex-wrap">
                          {new Date(t.created_at).toLocaleTimeString("en-US", {
                            hour: "numeric",
                            minute: "2-digit",
                            hour12: true,
                          })}
                          {t.english_translation && (
                            <span className="inline-flex items-center bg-[#d6f5e3] text-[#0d6832] text-[10px] font-semibold px-2 py-0.5 rounded-full">
                              EN
                            </span>
                          )}
                          {t.is_partial && (
                            <span className="inline-flex items-center bg-[#ffdad6] text-[#ba1a1a] text-[10px] font-semibold px-2 py-0.5 rounded-full">
                              {d.partial}
                            </span>
                          )}
                          {t.is_conversation && (
                            <span className="inline-flex items-center bg-lilac text-ink text-[10px] font-semibold px-2 py-0.5 rounded-full">
                              {d.badgeConversation}
                            </span>
                          )}
                          {t.has_timestamps && (
                            <span className="inline-flex items-center bg-[#fff3d6] text-[#8a5a00] text-[10px] font-semibold px-2 py-0.5 rounded-full">
                              {d.badgeTimestamps}
                            </span>
                          )}
                        </p>
                      </div>

                      {/* Center: duration */}
                      <div className="shrink-0 text-xs text-muted-ink font-mono tabular-nums lg:w-14 lg:text-center">
                        {formatDuration(t.audio_duration_seconds)}
                      </div>

                      {/* Right: action buttons */}
                      <div className="ml-auto flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => setViewTranscription(t)}
                          title={d.view}
                          className="flex items-center gap-1.5 bg-lilac hover:bg-paper-3 text-ink rounded-full px-3 py-1.5 text-xs font-semibold transition-colors"
                        >
                          <Eye className="w-4 h-4 text-[#0891b2]" />
                          <span className="hidden lg:inline">{d.view}</span>
                        </button>

                        <button
                          onClick={() => openEdit(t)}
                          title={d.edit}
                          className="flex items-center gap-1.5 bg-lilac hover:bg-paper-3 text-ink rounded-full px-3 py-1.5 text-xs font-semibold transition-colors"
                        >
                          <Pencil className="w-4 h-4 text-[#7c3aed]" />
                          <span className="hidden lg:inline">{d.edit}</span>
                        </button>

                        {/* Translate button */}
                        {translatingId === t.id ? (
                          <button
                            disabled
                            className="flex items-center gap-1.5 bg-lilac text-ink rounded-full px-3 py-1.5 text-xs font-semibold opacity-60 cursor-not-allowed"
                          >
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span className="hidden lg:inline">{d.translating}</span>
                          </button>
                        ) : (
                          <button
                            onClick={() => setTranslateTarget(t)}
                            title={t.english_translation ? d.retranslate : d.translate}
                            className="flex items-center gap-1.5 bg-lilac hover:bg-paper-3 text-ink rounded-full px-3 py-1.5 text-xs font-semibold transition-colors"
                          >
                            <Globe className="w-4 h-4 text-[#ea8a00]" />
                            <span className="hidden lg:inline">
                              {t.english_translation ? d.retranslate : d.translate}
                            </span>
                          </button>
                        )}

                        <button
                          onClick={() => handleCopy(t.transcription_text, t.id)}
                          title={d.copy}
                          className="flex items-center gap-1.5 bg-lilac hover:bg-paper-3 text-ink rounded-full px-3 py-1.5 text-xs font-semibold transition-colors"
                        >
                          {copiedId === t.id ? (
                            <Check className="w-3.5 h-3.5 text-green-600" />
                          ) : (
                            <Copy className="w-4 h-4 text-[#16a34a]" />
                          )}
                          <span className="hidden lg:inline">{d.copy}</span>
                        </button>

                        <ExportMenu
                          source={() => exportSource(t)}
                          labels={exportLabels}
                          compact
                          onExported={(format) => trackEvent("transcript_export", { format, where: "list" })}
                        />

                        <button
                          onClick={() => handleDelete(t.id)}
                          title={d.delete}
                          className="flex items-center gap-1.5 bg-[#ffdad6] hover:bg-[#ffb4ab] text-[#ba1a1a] rounded-full px-3 py-1.5 text-xs font-semibold transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                          <span className="hidden lg:inline">{d.delete}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </main>

      {/* ── View Modal ── */}
      {viewTranscription && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(21,32,27,0.55)", backdropFilter: "blur(4px)" }}
          onClick={() => setViewTranscription(null)}
        >
          <div
            className="bg-sheet rounded-3xl shadow-[0_24px_64px_rgba(21,32,27,0.18)] w-full max-w-2xl max-h-[80vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-paper-2">
              <div>
                <h2 className="font-display text-lg font-bold text-ink">
                  {d.viewTitle}
                </h2>
                <p className="text-xs text-muted-ink mt-0.5">
                  {new Date(viewTranscription.created_at).toLocaleString("en-US", {
                    month: "long",
                    day: "numeric",
                    year: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                    hour12: true,
                  })}
                </p>
              </div>
              <div className="flex items-center gap-2">
              <ExportMenu
                source={() => exportSource(viewTranscription)}
                labels={exportLabels}
                onExported={(format) => trackEvent("transcript_export", { format, where: "viewer" })}
              />
              <button
                onClick={() => setViewTranscription(null)}
                className="w-9 h-9 rounded-full bg-paper-2 hover:bg-lilac flex items-center justify-center transition-colors"
              >
                <X className="w-4 h-4 text-muted-ink" />
              </button>
              </div>
            </div>

            {/* Body — Sinhala + English side by side */}
            <div
              className={`flex-1 overflow-y-auto px-6 py-5 grid grid-cols-1 gap-6 ${
                viewTranscription.english_translation
                  ? "sm:grid-cols-2 sm:gap-8 sm:divide-x divide-paper-2"
                  : ""
              }`}
            >
              {/* Sinhala */}
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-xs font-semibold text-muted-ink uppercase tracking-widest">
                    {d.sinhala}
                  </h3>
                  <button
                    onClick={() =>
                      handleCopy(
                        viewTranscription.transcription_text,
                        viewTranscription.id + "-si"
                      )
                    }
                    title={d.copy}
                    className="flex items-center gap-1.5 bg-lilac hover:bg-paper-3 text-ink rounded-full px-3 py-1.5 text-xs font-semibold transition-colors"
                  >
                    {copiedId === viewTranscription.id + "-si" ? (
                      <Check className="w-3.5 h-3.5 text-green-600" />
                    ) : (
                      <Copy className="w-4 h-4 text-[#16a34a]" />
                    )}
                    {d.copy}
                  </button>
                </div>
                <MarkdownView className="sinhala-text text-base">
                  {viewTranscription.transcription_text}
                </MarkdownView>
              </div>

              {/* English — only if translated */}
              {viewTranscription.english_translation && (
                <div className="sm:pl-8">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-semibold text-muted-ink uppercase tracking-widest">
                      {d.english}
                    </h3>
                    <button
                      onClick={() =>
                        handleCopy(
                          viewTranscription.english_translation!,
                          viewTranscription.id + "-en"
                        )
                      }
                      title={d.copy}
                      className="flex items-center gap-1.5 bg-lilac hover:bg-paper-3 text-ink rounded-full px-3 py-1.5 text-xs font-semibold transition-colors"
                    >
                      {copiedId === viewTranscription.id + "-en" ? (
                        <Check className="w-3.5 h-3.5 text-green-600" />
                      ) : (
                        <Copy className="w-4 h-4 text-[#16a34a]" />
                      )}
                      {d.copy}
                    </button>
                  </div>
                  <MarkdownView className="text-base">
                    {viewTranscription.english_translation}
                  </MarkdownView>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-6 py-3 border-t border-paper-2 flex items-center justify-between">
              <span className="text-xs text-muted-ink">
                {d.charCount.replace(
                  "{count}",
                  String(viewTranscription.transcription_text.length)
                )}
              </span>
              {viewTranscription.audio_duration_seconds && (
                <span className="text-xs text-muted-ink font-mono">
                  {formatDuration(viewTranscription.audio_duration_seconds)}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Edit Modal ── */}
      {editTranscription && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(21,32,27,0.55)", backdropFilter: "blur(4px)" }}
          onClick={() => !isSaving && closeEditModal()}
        >
          <div
            className="bg-sheet rounded-3xl shadow-[0_24px_64px_rgba(21,32,27,0.18)] w-full max-w-5xl h-[92vh] sm:h-[88vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-paper-2">
              <h2 className="font-display text-lg font-bold text-ink">
                {d.editTitle}
              </h2>
              <button
                onClick={() => !isSaving && closeEditModal()}
                className="w-9 h-9 rounded-full bg-paper-2 hover:bg-lilac flex items-center justify-center transition-colors"
                disabled={isSaving}
              >
                <X className="w-4 h-4 text-muted-ink" />
              </button>
            </div>

            {/* Two-pane editor */}
            <div className="flex flex-col sm:flex-row flex-1 overflow-hidden divide-y sm:divide-y-0 sm:divide-x divide-paper-2 min-h-0">
              {/* Sinhala pane */}
              <div className="flex flex-col flex-1 overflow-hidden min-h-0">
                <div className="flex items-center justify-between px-4 pt-3 pb-1 shrink-0">
                  <span className="text-xs font-semibold text-muted-ink uppercase tracking-widest">
                    {d.sinhala}
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-muted-ink">
                      {d.charCount.replace("{count}", String(editText.length))}
                    </span>
                    <button
                      onClick={() => setEditText(editTranscription.transcription_text)}
                      className="text-xs text-muted-ink hover:text-ink underline"
                    >
                      Reset
                    </button>
                  </div>
                </div>
                <MarkdownEditorPane
                  value={editText}
                  onChange={setEditText}
                  textClassName="sinhala-text"
                  ariaLabel={d.sinhala}
                  autoFocus
                  singlish
                  singlishLabels={{
                    toggle: d.singlishToggle,
                    on: d.singlishOn,
                    off: d.singlishOff,
                    guideTitle: d.singlishGuideTitle,
                    guideHint: d.singlishGuideHint,
                    previewIdle: d.singlishPreviewIdle,
                  }}
                />
              </div>

              {/* English pane */}
              <div className="flex flex-col flex-1 overflow-hidden min-h-0">
                <div className="flex items-center justify-between px-4 pt-3 pb-1 shrink-0">
                  <span className="text-xs font-semibold text-muted-ink uppercase tracking-widest">
                    {d.english}
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-muted-ink">
                      {d.charCount.replace("{count}", String(editEnglishText.length))}
                    </span>
                    {editTranscription.english_translation && (
                      <button
                        onClick={() =>
                          setEditEnglishText(editTranscription.english_translation!)
                        }
                        className="text-xs text-muted-ink hover:text-ink underline"
                      >
                        {d.resetEnglish}
                      </button>
                    )}
                  </div>
                </div>
                {editTranscription.english_translation !== null ? (
                  <MarkdownEditorPane
                    value={editEnglishText}
                    onChange={setEditEnglishText}
                    ariaLabel={d.english}
                  />
                ) : (
                  <div className="flex-1 overflow-hidden p-3 pt-1">
                    <div className="flex items-center justify-center h-full min-h-[220px] px-6">
                      {translatingId === editTranscription.id ? (
                        <button
                          disabled
                          className="flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-semibold bg-lilac text-ink opacity-60 cursor-not-allowed"
                        >
                          <Loader2 className="w-4 h-4 animate-spin" />
                          {d.translating}
                        </button>
                      ) : (
                        <button
                          onClick={() => setTranslateTarget(editTranscription)}
                          className="flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-semibold bg-gradient-to-r from-ink to-ink-2 text-white hover:opacity-90 transition-opacity"
                        >
                          <Globe className="w-4 h-4" />
                          {d.translate}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-paper-2 flex items-center justify-end gap-3 shrink-0">
              <button
                onClick={closeEditModal}
                disabled={isSaving}
                className="px-5 py-2.5 rounded-full text-sm font-semibold bg-lilac text-muted-ink hover:bg-paper-3 transition-colors disabled:opacity-50"
              >
                {d.cancel}
              </button>
              <button
                onClick={handleSaveEdit}
                disabled={isSaving || editText.trim() === ""}
                className="flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-semibold bg-gradient-to-r from-ink to-ink-2 text-white hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                {d.save}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Translate Confirm Modal ── */}
      {translateTarget && (() => {
        const charCount = translateTarget.transcription_text.length;
        const creditsNeeded = calcTranslationCredits(translateTarget.transcription_text);
        const canAfford = credits >= creditsNeeded;
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            style={{ background: "rgba(21,32,27,0.55)", backdropFilter: "blur(4px)" }}
            onClick={() => setTranslateTarget(null)}
          >
            <div
              className="bg-sheet rounded-3xl shadow-[0_24px_64px_rgba(21,32,27,0.18)] w-full max-w-md overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="flex items-center justify-between px-6 py-4 border-b border-paper-2">
                <h2 className="font-display text-lg font-bold text-ink">
                  {d.translateConfirmTitle}
                </h2>
                <button
                  onClick={() => setTranslateTarget(null)}
                  className="w-9 h-9 rounded-full bg-paper-2 hover:bg-lilac flex items-center justify-center transition-colors"
                >
                  <X className="w-4 h-4 text-muted-ink" />
                </button>
              </div>

              {/* Body */}
              <div className="px-6 py-5 space-y-4">
                <p className="text-sm text-muted-ink">
                  {d.translateConfirmBody.replace("{chars}", String(charCount))}
                </p>
                <div className="bg-paper-2 rounded-2xl px-4 py-3 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-ink">{d.translateCost}</span>
                    <span className="text-sm font-bold text-ink">
                      {creditsNeeded}{" "}
                      {creditsNeeded === 1 ? dict.credits.credit : dict.credits.credits}
                    </span>
                  </div>
                  <div className="h-px bg-lilac" />
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-ink">{d.creditsAvailable}</span>
                    <span className="text-sm font-bold text-ink">{credits}</span>
                  </div>
                </div>
                {!canAfford && (
                  <div className="flex items-center gap-2 text-sm bg-[#ffdad6] text-[#ba1a1a] rounded-xl px-4 py-3">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span className="flex-1">
                      {d.insufficientCreditsForTranslation
                        .replace("{needed}", String(creditsNeeded))
                        .replace("{available}", String(credits))}
                    </span>
                  </div>
                )}
                {!canAfford && (
                  <PaywallBuy need={creditsNeeded - credits} className={PAYWALL_BUTTON} onPaid={fetchCredits} keepPage />
                )}
              </div>

              {/* Footer */}
              <div className="px-6 py-4 border-t border-paper-2 flex items-center justify-end gap-3">
                <button
                  onClick={() => setTranslateTarget(null)}
                  className="px-5 py-2.5 rounded-full text-sm font-semibold bg-lilac text-muted-ink hover:bg-paper-3 transition-colors"
                >
                  {d.cancel}
                </button>
                <button
                  onClick={handleTranslate}
                  disabled={!canAfford}
                  className="flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-semibold bg-gradient-to-r from-ink to-ink-2 text-white hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Globe className="w-4 h-4" />
                  {d.translate}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Feedback Modal ── */}
      {feedbackTranscriptionId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(21,32,27,0.55)", backdropFilter: "blur(4px)" }}
          onClick={() => !isSubmittingFeedback && resetFeedbackState()}
        >
          <div
            className="bg-sheet rounded-3xl shadow-[0_24px_64px_rgba(21,32,27,0.18)] w-full max-w-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-paper-2">
              <h2 className="font-display text-lg font-bold text-ink">
                {d.feedbackTitle}
              </h2>
              <button
                onClick={resetFeedbackState}
                disabled={isSubmittingFeedback}
                className="w-9 h-9 rounded-full bg-paper-2 hover:bg-lilac flex items-center justify-center transition-colors disabled:opacity-50"
              >
                <X className="w-4 h-4 text-muted-ink" />
              </button>
            </div>

            <div className="px-6 py-5 space-y-5">
              <p className="text-sm text-muted-ink">{d.feedbackPrompt}</p>

              <div className="rounded-2xl bg-paper px-4 py-3.5 space-y-3">
                <div className="flex gap-3">
                  <LifeBuoy className="w-4 h-4 mt-0.5 shrink-0 text-muted-ink" aria-hidden />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-ink">{d.feedbackIssueTitle}</p>
                    <p className="text-sm text-muted-ink leading-relaxed">{d.feedbackIssueBody}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setHasIssue((v) => !v)}
                  aria-expanded={hasIssue}
                  className={`px-4 py-2 rounded-full text-sm font-semibold transition-colors ${
                    hasIssue
                      ? "bg-[#ffdad6] text-[#ba1a1a]"
                      : "bg-lilac text-muted-ink hover:bg-paper-3"
                  }`}
                >
                  {d.feedbackIssueToggle}
                </button>
                {hasIssue && (
                  <textarea
                    value={issueText}
                    onChange={(e) => setIssueText(e.target.value)}
                    aria-label={d.feedbackIssueToggle}
                    className="w-full min-h-[100px] resize-y rounded-2xl bg-sheet focus:bg-paper-2 border-0 outline-none px-4 py-3 text-ink text-sm leading-relaxed transition-colors"
                    placeholder={d.feedbackIssuePlaceholder}
                    maxLength={2000}
                    autoFocus
                  />
                )}
              </div>

              <div>
                <p className="text-sm font-semibold text-ink mb-2">{d.feedbackRatingLabel}</p>
                <div className="flex items-center gap-2">
                  {[1, 2, 3, 4, 5].map((rating) => (
                    <button
                      key={rating}
                      onClick={() => setFeedbackRating(rating)}
                      className="w-9 h-9 rounded-full bg-paper-2 hover:bg-lilac flex items-center justify-center transition-colors"
                      title={`${rating}`}
                    >
                      <Star
                        className={`w-4 h-4 ${
                          rating <= feedbackRating
                            ? "text-[#f59e0b] fill-[#f59e0b]"
                            : "text-[#9aa5be]"
                        }`}
                      />
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-sm font-semibold text-ink mb-2">{d.feedbackRecommendLabel}</p>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setWouldRecommend(true)}
                    className={`px-4 py-2 rounded-full text-sm font-semibold transition-colors ${
                      wouldRecommend === true
                        ? "bg-[#d6f5e3] text-[#0d6832]"
                        : "bg-lilac text-muted-ink hover:bg-paper-3"
                    }`}
                  >
                    {d.feedbackRecommendYes}
                  </button>
                  <button
                    onClick={() => setWouldRecommend(false)}
                    className={`px-4 py-2 rounded-full text-sm font-semibold transition-colors ${
                      wouldRecommend === false
                        ? "bg-[#ffdad6] text-[#ba1a1a]"
                        : "bg-lilac text-muted-ink hover:bg-paper-3"
                    }`}
                  >
                    {d.feedbackRecommendNo}
                  </button>
                </div>
              </div>

              {wouldRecommend === false && (
                <div>
                  <p className="text-sm font-semibold text-ink mb-2">{d.feedbackWhyNoLabel}</p>
                  <textarea
                    value={recommendationReason}
                    onChange={(e) => setRecommendationReason(e.target.value)}
                    className="w-full min-h-[90px] resize-y rounded-2xl bg-paper focus:bg-paper-2 border-0 outline-none px-4 py-3 text-ink text-sm leading-relaxed transition-colors"
                    placeholder={d.feedbackWhyNoPlaceholder}
                    maxLength={500}
                  />
                </div>
              )}

              <div>
                <p className="text-sm font-semibold text-ink mb-2">{d.feedbackCommentLabel}</p>
                <textarea
                  value={feedbackComment}
                  onChange={(e) => setFeedbackComment(e.target.value)}
                  className="w-full min-h-[120px] resize-y rounded-2xl bg-paper focus:bg-paper-2 border-0 outline-none px-4 py-3 text-ink text-sm leading-relaxed transition-colors"
                  placeholder={d.feedbackCommentPlaceholder}
                  maxLength={1200}
                />
              </div>
            </div>

            <div className="px-6 py-4 border-t border-paper-2 flex items-center justify-end gap-3">
              <button
                onClick={resetFeedbackState}
                disabled={isSubmittingFeedback}
                className="px-5 py-2.5 rounded-full text-sm font-semibold bg-lilac text-muted-ink hover:bg-paper-3 transition-colors disabled:opacity-50"
              >
                {d.feedbackSkip}
              </button>
              <button
                onClick={handleSubmitFeedback}
                disabled={isSubmittingFeedback}
                className="flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-semibold bg-gradient-to-r from-ink to-ink-2 text-white hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isSubmittingFeedback && <Loader2 className="w-4 h-4 animate-spin" />}
                {d.feedbackSubmit}
              </button>
            </div>
          </div>
        </div>
      )}
      <OnboardingTour
        steps={tourSteps}
        open={tourOpen}
        onClose={closeTour}
        labels={{ next: tour.next, back: tour.back, skip: tour.skip, done: tour.done, stepOf: tour.stepOf }}
      />
    </div>
  );
}

function ModeSwitch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
        checked ? "bg-ink" : "bg-lilac"
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${
          checked ? "translate-x-5" : ""
        }`}
      />
    </button>
  );
}

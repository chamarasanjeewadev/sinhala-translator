"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ArrowLeft, Download, Languages, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { PaywallBuy } from "@/components/paywall-buy";
import { LocaleLink } from "@/components/locale-link";
import { VideoPreview } from "./video-preview";
import { SegmentList } from "./segment-list";
import { Timeline } from "./timeline";
import { StylePanel } from "./style-panel";
import { ExportDialog } from "./export-dialog";
import { useDictionary } from "@/lib/i18n/dictionary-context";
import { trackEvent } from "@/lib/analytics";
import { errorText } from "@/lib/problem-events";
import { apiErrorMessage } from "@/lib/client-error";
import { t } from "@/lib/i18n/utils";
import { takePendingVideo } from "@/lib/pending-video";
import { extractAudioChunks } from "@/lib/video-audio";
import { blobToBase64 } from "@/lib/audio-utils";
import { mergeChunkSegments } from "@/lib/subtitle-format";
import { mergeStyle } from "@/lib/subtitle-style";
import { hasSavedSubtitles, subtitleChunkCredits } from "@/lib/subtitle-billing";
import {
  SUBTITLE_CREDITS_PER_MINUTE,
  SUPPORTED_VIDEO_TYPES,
} from "@/lib/constants";
import type {
  SubtitleAnalyzeResponse,
  SubtitleChunkResponse,
  SubtitleProject,
  SubtitleSegment,
  SubtitleStyle,
} from "@/lib/types";

type GenState =
  | "idle"
  | "analyzing"
  | "confirm"
  | "extracting"
  | "generating"
  | "translating";

interface SubtitleEditorProps {
  project: SubtitleProject;
  initialCredits: number;
}

function sortSegments(segments: SubtitleSegment[]): SubtitleSegment[] {
  return [...segments].sort((a, b) => a.start - b.start);
}

export function SubtitleEditor({ project, initialCredits }: SubtitleEditorProps) {
  const dict = useDictionary();
  const d = dict.subtitles;

  const [segments, setSegments] = useState<SubtitleSegment[]>(
    sortSegments(project.segments ?? [])
  );
  const [style, setStyle] = useState<SubtitleStyle>(mergeStyle(project.style));
  const [title, setTitle] = useState(
    project.title ?? project.video_filename.replace(/\.[^.]+$/, "")
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [credits, setCredits] = useState(initialCredits);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [genState, setGenState] = useState<GenState>("idle");
  const [analyzeResult, setAnalyzeResult] =
    useState<SubtitleAnalyzeResponse | null>(null);
  const [chunkProgress, setChunkProgress] = useState({ current: 0, total: 0 });
  const [saving, setSaving] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [showTranslateConfirm, setShowTranslateConfirm] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const reselectRef = useRef<HTMLInputElement>(null);
  const cancelledRef = useRef(false);
  const skipNextAutosaveRef = useRef(true);

  const videoUrl = useMemo(
    () => (videoFile ? URL.createObjectURL(videoFile) : null),
    [videoFile]
  );
  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  // ── Video file intake ────────────────────────────────────────────────

  // The project prop is only as fresh as the page load: a tab opened before an
  // earlier run saved still shows no subtitles, and the chunk API can't tell
  // which project it bills. Re-read the project before any paid step and load
  // what was saved instead. Returns true when generation must not go ahead.
  const stopIfAlreadyGenerated = useCallback(async (): Promise<boolean> => {
    const res = await fetch(`/api/subtitle-projects?id=${project.id}`);
    if (!res.ok) {
      trackEvent("subtitles_failed", { stage: "refresh", status: res.status });
      toast.error(d.generationFailed);
      return true;
    }
    const { project: saved } = (await res.json()) as { project: SubtitleProject };
    if (!hasSavedSubtitles(saved)) return false;
    trackEvent("subtitles_duplicate_blocked", { credits: saved.credits_used, segments: saved.segments?.length ?? 0 });
    skipNextAutosaveRef.current = true;
    setSegments(sortSegments(saved.segments ?? []));
    setStyle(mergeStyle(saved.style));
    setTitle(saved.title ?? saved.video_filename.replace(/\.[^.]+$/, ""));
    return true;
  }, [project.id, d.generationFailed]);

  const analyzeAndMaybeGenerate = useCallback(
    async (file: File) => {
      setVideoFile(file);
      // Resumed project already has subtitles — nothing to generate.
      if (segments.length > 0 || project.credits_used > 0) return;

      setGenState("analyzing");
      try {
        if (await stopIfAlreadyGenerated()) {
          setGenState("idle");
          return;
        }
        const res = await fetch("/api/subtitles/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            durationSeconds: project.video_duration_seconds,
          }),
        });
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
          trackEvent("subtitles_failed", { stage: "analyze", status: res.status, code: data.code });
          toast.error(apiErrorMessage(data, d, d.generationFailed));
          setGenState("idle");
          return;
        }
        const result: SubtitleAnalyzeResponse = await res.json();
        if (!result.canProceed) {
          trackEvent("credits_blocked", { feature: "subtitles", stage: "analyze", needed: result.requiredCredits, available: result.currentCredits });
        }
        setAnalyzeResult(result);
        setCredits(result.currentCredits);
        setGenState("confirm");
      } catch (err) {
        trackEvent("subtitles_failed", { stage: "analyze_network", message: errorText(err) });
        toast.error(d.generationFailed);
        setGenState("idle");
      }
    },
    [segments.length, project.credits_used, project.video_duration_seconds, stopIfAlreadyGenerated, d.generationFailed]
  );

  const refreshCredits = useCallback(async () => {
    const res = await fetch("/api/credits").catch(() => null);
    if (!res?.ok) return;
    const { credits: now } = (await res.json()) as { credits: number };
    setCredits(now);
    setAnalyzeResult((r) => r && { ...r, currentCredits: now, canProceed: now >= r.requiredCredits });
  }, []);

  // On mount, pick up the file handed over from the project-list page.
  useEffect(() => {
    const file = takePendingVideo();
    if (file) analyzeAndMaybeGenerate(file);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleReselect = useCallback(
    (file: File) => {
      if (!SUPPORTED_VIDEO_TYPES.includes(file.type)) {
        toast.error(d.unsupportedFormat);
        return;
      }
      if (
        file.name !== project.video_filename ||
        (project.video_size_bytes != null &&
          file.size !== project.video_size_bytes)
      ) {
        toast.warning(d.fileMismatch);
      }
      analyzeAndMaybeGenerate(file);
    },
    [analyzeAndMaybeGenerate, project.video_filename, project.video_size_bytes, d.unsupportedFormat, d.fileMismatch]
  );

  // ── Generation ───────────────────────────────────────────────────────

  const persistProject = useCallback(
    async (updates: {
      segments?: SubtitleSegment[];
      style?: SubtitleStyle;
      title?: string;
      isPartial?: boolean;
    }) => {
      const res = await fetch(`/api/subtitle-projects?id=${project.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      });
      return res.ok;
    },
    [project.id]
  );

  const runGeneration = useCallback(async () => {
    if (!videoFile || !analyzeResult) return;

    cancelledRef.current = false;
    setGenState("extracting");

    try {
      // Again at confirm: another tab may have saved while the cost dialog was open.
      if (await stopIfAlreadyGenerated()) {
        setGenState("idle");
        return;
      }
      const chunks = await extractAudioChunks(videoFile);
      if (chunks.length === 0) {
        trackEvent("subtitles_failed", { stage: "no_audio", type: videoFile.type });
        toast.error(d.noAudioTrack);
        setGenState("idle");
        return;
      }

      setGenState("generating");
      setChunkProgress({ current: 0, total: chunks.length });

      const chunkArrays: SubtitleSegment[][] = [];
      let usedCredits = 0;
      let isPartial = false;
      // The server lets one run per project be charged; this id is the claim.
      const runId = crypto.randomUUID();

      for (let i = 0; i < chunks.length; i++) {
        if (cancelledRef.current) break;
        setChunkProgress({ current: i + 1, total: chunks.length });

        const base64 = await blobToBase64(chunks[i].blob);
        const res = await fetch("/api/subtitles/chunk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            audio: base64,
            chunkIndex: chunks[i].index,
            totalChunks: chunks.length,
            chunkDurationSec: chunks[i].durationSec,
            language: project.language,
            projectId: project.id,
            runId,
          }),
        });

        if (res.status === 409) {
          // Refused before charging: already generated, or another tab is generating it.
          toast.error(d.alreadyGenerated);
          if (!(await stopIfAlreadyGenerated())) {
            trackEvent("subtitles_duplicate_blocked", { stage: "in_progress", chunk: i });
          }
          setGenState("idle");
          return;
        }
        if (res.status === 402) {
          isPartial = true;
          trackEvent("credits_blocked", { feature: "subtitles", stage: "mid_run", chunk: i });
          toast.error(d.insufficientCredits);
          break;
        }
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
          trackEvent("subtitles_failed", { stage: "chunk", chunk: i, status: res.status, code: data.code });
          toast.error(apiErrorMessage(data, d, d.generationFailed));
          if (chunkArrays.length > 0) isPartial = true;
          else {
            setGenState("idle");
            return;
          }
          break;
        }

        const data: SubtitleChunkResponse = await res.json();
        chunkArrays.push(data.segments);
        usedCredits += subtitleChunkCredits(chunks[i].durationSec);
        setCredits(data.creditsRemaining);
        // The server already saved this chunk; an autosave here could land after the
        // next chunk's server append and drop it.
        skipNextAutosaveRef.current = true;
        setSegments(mergeChunkSegments(chunkArrays));
      }

      if (cancelledRef.current && chunkArrays.length === 0) {
        setGenState("idle");
        return;
      }
      if (cancelledRef.current) isPartial = true;

      const finalSegments = mergeChunkSegments(chunkArrays);
      setSegments(finalSegments);
      skipNextAutosaveRef.current = true;
      // credits_used is recorded by the server per chunk, not sent from here.
      const saved = await persistProject({ segments: finalSegments, isPartial });
      // shortcut: logged only, the user still sees the success toast; surface it in the UI if this shows up.
      if (!saved) trackEvent("subtitles_failed", { stage: "save", credits: usedCredits });
      setGenState("idle");
      trackEvent("subtitles_generated", { credits: usedCredits, partial: isPartial, segments: finalSegments.length });
      toast.success(isPartial ? d.generatedPartial : d.generated);
    } catch (err) {
      console.error("Subtitle generation failed:", err);
      // Mostly mediabunny audio extraction (unsupported codec, memory) or a dropped connection.
      trackEvent("subtitles_failed", { stage: "extract_or_network", message: errorText(err), type: videoFile.type });
      toast.error(d.generationFailed);
      setGenState("idle");
    }
  }, [videoFile, analyzeResult, project.id, project.language, persistProject, stopIfAlreadyGenerated, d.alreadyGenerated, d.noAudioTrack, d.insufficientCredits, d.generationFailed, d.generated, d.generatedPartial]);

  // ── Autosave (debounced) ─────────────────────────────────────────────

  useEffect(() => {
    if (skipNextAutosaveRef.current) {
      skipNextAutosaveRef.current = false;
      return;
    }
    const timer = setTimeout(async () => {
      setSaving(true);
      const ok = await persistProject({ segments, style, title });
      setSaving(false);
      if (!ok) toast.error(d.saveFailed);
    }, 2000);
    return () => clearTimeout(timer);
  }, [segments, style, title, persistProject, d.saveFailed]);

  // ── Segment editing ──────────────────────────────────────────────────

  const seekTo = useCallback((sec: number) => {
    if (videoRef.current) {
      videoRef.current.currentTime = sec;
    }
    setCurrentTime(sec);
  }, []);

  const handleSelect = useCallback(
    (id: string) => {
      setSelectedId(id);
      const seg = segments.find((s) => s.id === id);
      if (seg) seekTo(seg.start);
    },
    [segments, seekTo]
  );

  const handleUpdateText = useCallback((id: string, text: string) => {
    setSegments((prev) =>
      prev.map((s) => (s.id === id ? { ...s, text } : s))
    );
  }, []);

  const handleUpdateTiming = useCallback(
    (id: string, start: number, end: number) => {
      if (end <= start) return;
      setSegments((prev) =>
        sortSegments(
          prev.map((s) => (s.id === id ? { ...s, start, end } : s))
        )
      );
    },
    []
  );

  const handleDelete = useCallback((id: string) => {
    setSegments((prev) => prev.filter((s) => s.id !== id));
    setSelectedId((sel) => (sel === id ? null : sel));
  }, []);

  const handleAddBelow = useCallback(
    (afterId: string | null) => {
      const duration = project.video_duration_seconds;
      setSegments((prev) => {
        const index =
          afterId === null ? -1 : prev.findIndex((s) => s.id === afterId);
        const prevSeg = index >= 0 ? prev[index] : null;
        const nextSeg = index >= 0 ? prev[index + 1] : prev[0];
        const start = prevSeg ? prevSeg.end : 0;
        const end = Math.min(
          start + 2,
          nextSeg ? nextSeg.start : duration
        );
        if (end - start < 0.3) {
          toast.error(d.noRoomForSegment);
          return prev;
        }
        const newSeg: SubtitleSegment = {
          id: crypto.randomUUID(),
          start,
          end,
          text: "",
        };
        setSelectedId(newSeg.id);
        return sortSegments([...prev, newSeg]);
      });
    },
    [project.video_duration_seconds, d.noRoomForSegment]
  );

  // Keyboard nudge: ←/→ moves the selected segment by 0.1s
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!selectedId) return;
      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const delta = e.key === "ArrowLeft" ? -0.1 : 0.1;
      setSegments((prev) => {
        const index = prev.findIndex((s) => s.id === selectedId);
        if (index < 0) return prev;
        const seg = prev[index];
        const minStart = index > 0 ? prev[index - 1].end : 0;
        const maxEnd =
          index < prev.length - 1
            ? prev[index + 1].start
            : project.video_duration_seconds;
        const length = seg.end - seg.start;
        let start = Math.round((seg.start + delta) * 10) / 10;
        start = Math.max(minStart, Math.min(start, maxEnd - length));
        return prev.map((s, i) =>
          i === index ? { ...s, start, end: start + length } : s
        );
      });
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [selectedId, project.video_duration_seconds]);

  // ── Translation (Sinhala ↔ English) ─────────────────────────────────

  const translateCost = Math.max(
    1,
    Math.ceil(segments.reduce((sum, s) => sum + s.text.length, 0) / 1000)
  );

  const runTranslate = useCallback(async () => {
    setShowTranslateConfirm(false);
    setGenState("translating");
    try {
      const res = await fetch("/api/subtitles/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          segments: segments.map((s) => ({ id: s.id, text: s.text })),
          direction: project.language === "en" ? "en-si" : "si-en",
        }),
      });
      if (!res.ok) {
        const data: { error?: string; code?: string } = await res.json();
        toast.error(apiErrorMessage(data, d, d.translateFailed));
        return;
      }
      const data: {
        translations: { id: string; text: string }[];
        creditsRemaining: number;
      } = await res.json();
      const byId = new Map(data.translations.map((t) => [t.id, t.text]));
      setSegments((prev) =>
        prev.map((s) => ({ ...s, text: byId.get(s.id) ?? s.text }))
      );
      setCredits(data.creditsRemaining);
      toast.success(d.translated);
    } catch {
      toast.error(d.translateFailed);
    } finally {
      setGenState("idle");
    }
  }, [segments, project.language, d.translateFailed, d.translated]);

  // ── Derived ──────────────────────────────────────────────────────────

  const activeSegment = useMemo(
    () =>
      segments.find((s) => currentTime >= s.start && currentTime < s.end) ??
      null,
    [segments, currentTime]
  );

  // Highlight the playing segment in the list while the video runs
  useEffect(() => {
    if (activeSegment && videoRef.current && !videoRef.current.paused) {
      setSelectedId(activeSegment.id);
    }
  }, [activeSegment]);

  const busy = genState !== "idle" && genState !== "confirm";

  // ── Render ───────────────────────────────────────────────────────────

  return (
    <div className="flex min-h-[100dvh] flex-col bg-transparent text-ink lg:h-[100dvh] lg:overflow-hidden">
      {/* ── Toolbar ── */}
      <header className="flex shrink-0 items-center gap-2 border-b border-ink/10 bg-white/70 px-3 py-2 sm:px-4">
        <LocaleLink
          href="/dashboard/subtitles"
          className="rounded-full p-2 text-ink/65 transition-colors hover:bg-white/80 hover:text-ink"
          aria-label={d.backToProjects}
        >
          <ArrowLeft className="h-5 w-5" />
        </LocaleLink>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="min-w-0 flex-1 border-b border-transparent bg-transparent text-sm font-semibold outline-none focus:border-leaf sm:text-base"
          aria-label={d.projectTitle}
        />
        <span className="hidden text-xs text-ink/55 sm:inline">
          {saving ? d.saving : ""}
        </span>
        <span className="hidden rounded-full bg-white/60 px-3 py-1 text-xs font-medium text-ink/75 sm:inline">
          {t(d.creditsLeft, { credits })}
        </span>
        {segments.length > 0 && (
          <>
            <button
              onClick={() => setShowTranslateConfirm(true)}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/60 px-3 py-2 text-sm font-medium transition-colors hover:bg-white/80 disabled:opacity-50"
            >
              <Languages className="h-4 w-4" />
              <span className="hidden md:inline">
                {project.language === "en" ? d.translateToSinhala : d.translateToEnglish}
              </span>
            </button>
            <button
              onClick={() => setShowExport(true)}
              disabled={busy}
              className="hero-primary-button inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              {d.export}
            </button>
          </>
        )}
      </header>

      {/* ── Generation / translation status bar ── */}
      {(genState === "extracting" || genState === "generating") && (
        <div className="flex shrink-0 items-center gap-3 border-b border-leaf/30 bg-mint/70 px-4 py-2">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-leaf" />
          <p className="flex-1 truncate text-sm font-medium">
            {genState === "extracting"
              ? d.extracting
              : t(d.chunkProgress, {
                  current: chunkProgress.current,
                  total: chunkProgress.total,
                })}
            <span className="ml-2 text-ink/55">{d.keepTabOpen}</span>
          </p>
          <button
            onClick={() => {
              cancelledRef.current = true;
            }}
            className="p-1.5 text-ink/55 transition-colors hover:text-ink"
            aria-label={d.cancel}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {genState === "translating" && (
        <div className="flex shrink-0 items-center gap-3 border-b border-leaf/30 bg-mint/70 px-4 py-2">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-leaf" />
          <p className="text-sm font-medium">{d.translating}</p>
        </div>
      )}

      {/* ── Middle: subtitles | preview | style (CapCut-style, fills height) ── */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Subtitle list */}
        <div className="flex max-h-[38vh] shrink-0 flex-col border-ink/10 lg:max-h-none lg:min-h-0 lg:w-80 lg:border-r xl:w-96">
          <div className="shrink-0 px-4 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-ink/55">
            {d.title}
          </div>
          <div className="min-h-0 flex-1 overflow-hidden px-3 pb-3">
            <SegmentList
              segments={segments}
              selectedId={selectedId}
              onSelect={handleSelect}
              onUpdateText={handleUpdateText}
              onUpdateTiming={handleUpdateTiming}
              onDelete={handleDelete}
              onAddBelow={handleAddBelow}
            />
          </div>
        </div>

        {/* Preview */}
        <div className="flex min-h-[240px] flex-1 items-center justify-center bg-ink/5 p-3 lg:min-h-0 sm:p-5">
          {videoUrl ? (
            <VideoPreview
              videoRef={videoRef}
              videoUrl={videoUrl}
              activeText={activeSegment?.text ?? null}
              style={style}
              onTimeUpdate={setCurrentTime}
            />
          ) : (
            <div className="max-w-sm rounded-2xl border border-ink/10 bg-white/60 p-8 text-center">
              <p className="mb-1 text-sm text-ink/75">{d.reselectPrompt}</p>
              <p className="mb-4 truncate text-xs text-ink/55">
                {project.video_filename}
              </p>
              <button
                onClick={() => reselectRef.current?.click()}
                className="hero-primary-button rounded-xl px-5 py-2.5 text-sm font-semibold text-white"
              >
                {d.reselectButton}
              </button>
              <input
                ref={reselectRef}
                type="file"
                accept={SUPPORTED_VIDEO_TYPES.join(",")}
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleReselect(file);
                }}
              />
            </div>
          )}
        </div>

        {/* Style panel */}
        <div className="max-h-[38vh] shrink-0 overflow-y-auto border-t border-ink/10 p-3 lg:max-h-none lg:w-80 lg:border-l lg:border-t-0">
          <StylePanel
            style={style}
            onChange={(updates) => setStyle((s) => ({ ...s, ...updates }))}
          />
        </div>
      </div>

      {/* ── Timeline (always visible) ── */}
      <div className="shrink-0 border-t border-ink/10 bg-white/70 p-3">
        <Timeline
          segments={segments}
          durationSeconds={project.video_duration_seconds}
          currentTime={currentTime}
          selectedId={selectedId}
          onSeek={seekTo}
          onSelect={setSelectedId}
          onUpdateTiming={handleUpdateTiming}
        />
      </div>

      {/* Cost confirmation modal */}
      {genState === "confirm" && analyzeResult && (
        <div className="fixed inset-0 z-50 bg-ink/30 flex items-center justify-center p-4">
          <div className="rounded-2xl bg-white border border-ink/10 p-6 max-w-md w-full">
            <h2 className="text-lg font-semibold mb-2">{d.confirmTitle}</h2>
            <p className="text-sm text-ink/75 mb-1">
              {t(d.confirmCost, {
                credits: analyzeResult.requiredCredits,
                rate: SUBTITLE_CREDITS_PER_MINUTE,
              })}
            </p>
            <p className="text-sm text-ink/55 mb-5">
              {t(d.creditsLeft, { credits: analyzeResult.currentCredits })}
            </p>
            {analyzeResult.canProceed ? (
              <div className="flex gap-3">
                <button
                  onClick={runGeneration}
                  className="hero-primary-button flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold text-white"
                >
                  {d.generateButton}
                </button>
                <button
                  onClick={() => setGenState("idle")}
                  className="flex-1 rounded-xl px-4 py-2.5 text-sm font-medium bg-white/60 hover:bg-white/80 transition-colors"
                >
                  {d.cancel}
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <PaywallBuy
                  need={analyzeResult.requiredCredits - analyzeResult.currentCredits}
                  className="hero-primary-button rounded-xl px-4 py-2.5 text-sm font-semibold text-white"
                  onPaid={refreshCredits}
                  keepPage
                />
                <button
                  onClick={() => setGenState("idle")}
                  className="w-full rounded-xl px-4 py-2.5 text-sm font-medium bg-white/60 hover:bg-white/80 transition-colors"
                >
                  {d.cancel}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Translate confirmation modal */}
      {showTranslateConfirm && (
        <div className="fixed inset-0 z-50 bg-ink/30 flex items-center justify-center p-4">
          <div className="rounded-2xl bg-white border border-ink/10 p-6 max-w-md w-full">
            <h2 className="text-lg font-semibold mb-2">
              {project.language === "en" ? d.translateToSinhala : d.translateToEnglish}
            </h2>
            <p className="text-sm text-ink/75 mb-5">
              {t(d.translateCost, { credits: translateCost })}
            </p>
            <div className="flex gap-3">
              <button
                onClick={runTranslate}
                className="hero-primary-button flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold text-white"
              >
                {d.translateButton}
              </button>
              <button
                onClick={() => setShowTranslateConfirm(false)}
                className="flex-1 rounded-xl px-4 py-2.5 text-sm font-medium bg-white/60 hover:bg-white/80 transition-colors"
              >
                {d.cancel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Export dialog */}
      {showExport && (
        <ExportDialog
          videoFile={videoFile}
          segments={segments}
          style={style}
          title={title}
          onClose={() => setShowExport(false)}
        />
      )}
    </div>
  );
}

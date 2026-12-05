import { CHUNK_DURATION_SECONDS, SUBTITLE_CREDITS_PER_MINUTE } from "./constants";
import type { SubtitleProject } from "./types";

/**
 * Credits /api/subtitles/chunk charges for one chunk: 2 per started minute.
 * A missing, non-positive or over-long duration is billed as a full chunk,
 * so a 120.0007 s chunk costs 4 credits, not 6. Shared by the route and the
 * editor so the credits_used the editor records match what was charged.
 */
export function subtitleChunkCredits(durationSec: unknown): number {
  const sec =
    typeof durationSec === "number" &&
    durationSec > 0 &&
    durationSec <= CHUNK_DURATION_SECONDS
      ? durationSec
      : CHUNK_DURATION_SECONDS;
  return Math.ceil(sec / 60) * SUBTITLE_CREDITS_PER_MINUTE;
}

/** True when a project was already generated, so a new paid run must not be offered. */
export function hasSavedSubtitles(
  project: Pick<SubtitleProject, "segments" | "credits_used">
): boolean {
  return (project.segments?.length ?? 0) > 0 || project.credits_used > 0;
}

"use client";

export interface VideoCapabilities {
  /** WebCodecs decode+encode available — burned-in MP4 export possible */
  canExportVideo: boolean;
}

/**
 * Detect whether this browser can run the burned-in export pipeline
 * (WebCodecs). When false the editor still fully works — preview uses a
 * plain <video> element — but only SRT/VTT export is offered.
 */
export function getVideoCapabilities(): VideoCapabilities {
  const hasWebCodecs =
    typeof VideoDecoder !== "undefined" &&
    typeof VideoEncoder !== "undefined" &&
    typeof AudioDecoder !== "undefined";
  return { canExportVideo: hasWebCodecs };
}

/**
 * Which MP4 export failures we can explain. Chrome reports a File it can no longer
 * read (moved, renamed or changed after it was picked) as "TypeError: network error";
 * WebCodecs reports a video it cannot decode (or re-encode) as EncodingError.
 */
export function exportErrorKind(err: unknown): "unreadable" | "decode" | null {
  if (!(err instanceof Error)) return null;
  if (err.name === "NotReadableError" || (err.name === "TypeError" && /network error/i.test(err.message))) return "unreadable";
  if (err.name === "EncodingError") return "decode";
  return null;
}

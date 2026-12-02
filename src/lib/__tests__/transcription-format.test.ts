import { describe, expect, it } from "vitest";
import {
  normalizeStructuredTranscription,
  normalizeTranscriptionText,
} from "../transcription-format";

describe("transcript cleanup", () => {
  it("drops a chatty model preamble", () => {
    const raw = "Sure, here's the transcript of the audio recording:\n[0:00] Speaker 1: ආයුබෝවන්";
    expect(normalizeStructuredTranscription(raw)).toBe("[0:00] Speaker 1: ආයුබෝවන්");
  });

  it("keeps a real first line that only mentions audio", () => {
    expect(normalizeTranscriptionText("ඔව් මම audio එක දැම්මා")).toBe("ඔව් මම audio එක දැම්මා");
  });

  it("cuts a 2-line repetition loop after 3 rounds, ignoring advancing timestamps", () => {
    const loop = Array.from({ length: 40 }, (_, i) =>
      i % 2 === 0 ? `[42:${10 + i}] Speaker 1: ඔයාට වෙන කිසිම දෙයක් නැද්ද?` : `[42:${10 + i}] Speaker 2: නෑ.`
    );
    const out = normalizeStructuredTranscription(["[42:00] Speaker 1: හරි", ...loop].join("\n")).split("\n");
    expect(out.length).toBe(1 + 7);
  });

  it("cuts a single repeated line after 3", () => {
    expect(normalizeTranscriptionText(Array(10).fill("නෑ").join("\n"))).toBe("නෑ නෑ නෑ");
  });

  it("leaves normal varied speech alone", () => {
    const raw = "[0:01] Speaker 1: ඔව්\n[0:02] Speaker 2: නෑ\n[0:03] Speaker 1: ඔව්\n[0:04] Speaker 2: හරි";
    expect(normalizeStructuredTranscription(raw)).toBe(raw);
  });
});

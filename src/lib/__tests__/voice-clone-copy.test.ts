import { describe, expect, it } from "vitest";
import en from "../i18n/dictionaries/en.json";
import si from "../i18n/dictionaries/si.json";
import { TOOLS } from "@/components/tool-catalog";

// Values the /sinhala-voice-clone page fills in at render time (page.tsx `VARS`).
const FILLED = new Set(["min", "max", "chars", "maxChars"]);

function shape(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(shape);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)]));
  return typeof v;
}

function strings(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(strings);
  if (v && typeof v === "object") return Object.values(v).flatMap(strings);
  return [];
}

describe("voiceClone copy", () => {
  it("has the same key shape in en and si", () => {
    expect(shape(si.voiceClone)).toEqual(shape(en.voiceClone));
  });

  it("uses only placeholders the page fills in", () => {
    for (const dict of [en, si]) {
      for (const s of strings(dict.voiceClone)) {
        for (const [, name] of s.matchAll(/\{(\w+)\}/g)) expect(FILLED.has(name), `{${name}} in "${s}"`).toBe(true);
      }
    }
  });

  it("keeps the brand out of the page title (the [locale] layout appends it)", () => {
    expect(en.voiceClone.metaTitle).not.toMatch(/HelaVoice/i);
    expect(si.voiceClone.metaTitle).not.toMatch(/HelaVoice|හෙළවොයිස්/i);
  });

  // Every tool in the catalog is rendered from these keys (navbar, dashboard, pricing table).
  it("has navbar, cost note and dashboard copy for every tool in both languages", () => {
    for (const dict of [en, si]) {
      for (const tool of TOOLS) {
        const nav = dict.navbar as Record<string, unknown>;
        expect(nav[tool.key], `navbar.${tool.key}`).toBeTypeOf("string");
        expect((dict.navbar.costNote as Record<string, string>)[tool.key], `costNote.${tool.key}`).toBeTypeOf("string");
        if (tool.key !== "transcribe") {
          expect((dict.dashboard.toolDesc as Record<string, string>)[tool.key], `toolDesc.${tool.key}`).toBeTypeOf("string");
        }
      }
    }
  });
});

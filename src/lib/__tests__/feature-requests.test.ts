import { describe, expect, it } from "vitest";
import { FEATURE_DESC_MAX, FEATURE_STATUSES, isFeatureStatus, isUuid, parseFeatureRequest } from "../feature-requests";
import { VoiceRejectedError } from "../gemini-voices";
import { canCreateCustomVoice } from "../custom-voice";
import { OWN_VOICE_PAUSED } from "../text-to-speech";
import en from "../i18n/dictionaries/en.json";
import si from "../i18n/dictionaries/si.json";

describe("parseFeatureRequest", () => {
  it("trims, collapses spaces in the title and keeps the description", () => {
    expect(parseFeatureRequest({ title: "  Export   as .vtt ", description: " for YouTube " })).toEqual({
      title: "Export as .vtt",
      description: "for YouTube",
    });
  });

  it("treats a missing or blank description as null", () => {
    expect(parseFeatureRequest({ title: "Dark mode" })?.description).toBeNull();
    expect(parseFeatureRequest({ title: "Dark mode", description: "   " })?.description).toBeNull();
  });

  it("rejects bad shapes and out-of-range lengths", () => {
    for (const body of [null, "x", {}, { title: 5 }, { title: "ab" }, { title: "x".repeat(101) }, { title: "ok title", description: 7 }]) {
      expect(parseFeatureRequest(body)).toBeNull();
    }
    expect(parseFeatureRequest({ title: "ok title", description: "x".repeat(FEATURE_DESC_MAX + 1) })).toBeNull();
    expect(parseFeatureRequest({ title: "ok title", description: "x".repeat(FEATURE_DESC_MAX) })).not.toBeNull();
  });
});

describe("ids and statuses", () => {
  it("accepts only real UUIDs", () => {
    expect(isUuid("3f2c1b4e-8a7d-4e21-9c55-0a1b2c3d4e5f")).toBe(true);
    expect(isUuid("garbage")).toBe(false);
    expect(isUuid("1; drop table")).toBe(false);
  });

  it("knows every status and nothing else", () => {
    FEATURE_STATUSES.forEach((s) => expect(isFeatureStatus(s)).toBe(true));
    expect(isFeatureStatus("deleted")).toBe(false);
  });
});

describe("VoiceRejectedError", () => {
  it("gives Google's two verdicts their own code", () => {
    expect(new VoiceRejectedError("Reference audio appears to contain a minor's voice.").code).toBe("VOICE_REJECTED_MINOR");
    expect(new VoiceRejectedError("Voice mismatch detected. The speaker in the consent audio does not match").code).toBe("VOICE_REJECTED_MISMATCH");
    expect(new VoiceRejectedError("something else").code).toBe("VOICE_REJECTED");
  });
});

describe("feature board copy", () => {
  const keys = (o: unknown, prefix = ""): string[] =>
    o && typeof o === "object"
      ? Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]))
      : [];

  it("has the same keys in English and Sinhala, with no empty strings", () => {
    for (const section of ["featureRequests"] as const) {
      expect(keys(si[section]).sort()).toEqual(keys(en[section]).sort());
    }
    for (const dict of [en, si]) {
      for (const k of ["paused", "pausedVote", "rejectedMinor", "rejectedMismatch"] as const) expect(dict.textToSpeech.myVoice[k]).toBeTruthy();
      expect(dict.landing.footerFeatureRequests).toBeTruthy();
      expect(dict.voiceClone.pausedNotice).toBeTruthy();
      expect(dict.voiceClone.pausedLink).toBeTruthy();
    }
  });
});

describe("own voice pause", () => {
  it("is on, and nobody can create, admins included (neither path touches the database)", async () => {
    expect(OWN_VOICE_PAUSED).toBe(true);
    expect(await canCreateCustomVoice("any-user", true)).toBe(false);
    expect(await canCreateCustomVoice("any-user", false)).toBe(false);
  });
});

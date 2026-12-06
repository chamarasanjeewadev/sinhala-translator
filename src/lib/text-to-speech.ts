// Sinhala text-to-speech: limits, billing rule and voice list shared by the API
// route and the client tool. ~700 Sinhala characters ≈ 1 minute of speech
// (measured 10–12 chars/s on Gemini TTS: 705 chars → 56.8 s), so billing by
// characters keeps the free minute and the price predictable before any audio
// is generated.
export const TTS_FREE_CHARS = 700; // lifetime free allowance per account (≈ 1 minute)
export const TTS_CHARS_PER_CREDIT = 700; // then 1 credit per 700 chars started
// shortcut: one request, no chunking (≈ 2 min / 2 credits); chunk + stitch if users need longer.
export const TTS_MAX_CHARS = 1400;

// Gemini prebuilt voice names. Shown as "Name · style"; the style text lives in
// the dictionaries (textToSpeech.voiceStyles) so it can be localised.
export const TTS_VOICES = [
  "Kore",
  "Aoede",
  "Leda",
  "Sulafat",
  "Puck",
  "Charon",
  "Orus",
  "Achird",
  "Achernar",
  "Vindemiatrix",
  "Zephyr",
  "Erinome",
] as const;

export type TtsVoice = (typeof TTS_VOICES)[number];
export const DEFAULT_TTS_VOICE: TtsVoice = "Kore";

// Gender as tagged in Google's voice library (GET /v1beta/voices), cross-checked
// 2026-11-21 by median pitch of Sinhala samples: women 181–222 Hz, men 139–156 Hz.
export const TTS_VOICE_GENDER: Record<TtsVoice, "female" | "male"> = {
  Kore: "female",
  Aoede: "female",
  Leda: "female",
  Sulafat: "female",
  Puck: "male",
  Charon: "male",
  Orus: "male",
  Achird: "male",
  Achernar: "female",
  Vindemiatrix: "female",
  Zephyr: "female",
  Erinome: "female",
};

// "Your own voice" (Gemini voice replication). The POST body sends this marker
// instead of a preset name; the route swaps in the user's stored voice_… id.
export const CUSTOM_VOICE = "custom";
export const CUSTOM_VOICE_SOURCE_SECONDS = { min: 10, max: 30 } as const;
export const CUSTOM_VOICE_CONSENT_MAX_SECONDS = 15;
export const CUSTOM_VOICE_CONSENT_TEXT =
  "I am the owner of this voice and I consent to Google using this voice to create a synthetic voice model.";
// Paused 2026-12-06: Google's voice check rejects real adult recordings ("appears to contain a minor's
// voice", prod logs), so creating a voice is off for everyone, admins included (the admin bypass was
// removed 2026-12-06). Voices that already exist keep speaking, paid in credits only. Flip to false
// once a real recording passes on prod.
export const OWN_VOICE_PAUSED = true;
// Google caps a project at 200 stored voices; stop signups of new ones before that.
export const CUSTOM_VOICE_MAX_TOTAL = 180;

export function isTtsVoice(value: unknown): value is TtsVoice {
  return typeof value === "string" && (TTS_VOICES as readonly string[]).includes(value);
}

/** Split a request into free characters (from what's left of the allowance) and credits for the rest. */
export function ttsCharge(chars: number, freeUsed: number): { free: number; credits: number } {
  const freeLeft = Math.max(0, TTS_FREE_CHARS - freeUsed);
  const free = Math.min(chars, freeLeft);
  return { free, credits: Math.ceil((chars - free) / TTS_CHARS_PER_CREDIT) };
}

// The PayHere feature flag: "sandbox" | "live". Anything else (unset, "off") hides
// the currency switch and makes /api/payhere/* return 404. next.config.ts inlines it
// at BUILD time (client and server), so switching it means a rebuild, never a
// wrangler var. Kept apart from payhere.ts so client code doesn't pull in node:crypto.
export const PAYHERE_MODE = process.env.NEXT_PUBLIC_PAYHERE_MODE;

// Sandbox payments use PayHere's public test cards, so a sandbox build on a
// public URL would hand out free credits. shortcut: sandbox only runs against
// a localhost app URL; add a flag if a hosted staging site ever needs it.
export const PAYHERE_ENABLED =
  PAYHERE_MODE === "live" ||
  (PAYHERE_MODE === "sandbox" && (process.env.NEXT_PUBLIC_APP_URL ?? "").startsWith("http://localhost"));

import { CreditPackage } from "./types";

// priceLkr (PayHere): USD price at the CBSL rate 332.9505 (4 Dec 2026), rounded up to Rs 50; owner-approved method 2026-12-05.
export const CREDIT_PACKAGES: CreditPackage[] = [
  // Web-only entry pack (no App Store product). Rs 500 is a set price, not the CBSL conversion above.
  {
    id: "pack_mini",
    name: "Mini",
    credits: 15,
    price: 200,
    priceDisplay: "$2",
    priceLkr: 500,
  },
  {
    id: "pack_10",
    name: "Starter",
    credits: 60,
    price: 500,
    priceDisplay: "$5",
    priceLkr: 1700,
  },
  {
    id: "pack_50",
    name: "Popular",
    credits: 300,
    price: 2000,
    priceDisplay: "$20",
    priceLkr: 6700,
    popular: true,
  },
  {
    id: "pack_100",
    name: "Pro",
    credits: 700,
    price: 3000,
    priceDisplay: "$30",
    priceLkr: 10000,
  },
  {
    id: "pack_150",
    name: "Premium",
    // 1250 keeps the per-credit price falling as packs grow ($0.04 vs Pro's $0.043).
    credits: 1250,
    price: 5000,
    priceDisplay: "$50",
    priceLkr: 16650,
  },
];

// Apple In-App Purchase product ids (consumables) → credits granted.
// Purchases are verified by RevenueCat and credited via its webhook.
// priceUsdCents is the App Store list price, used for the purchases ledger
// when the RevenueCat event carries no price (e.g. sandbox purchases).
export const IAP_PRODUCTS: Record<
  string,
  { credits: number; name: string; priceUsdCents: number }
> = {
  "com.helavoice.app.credits.starter": {
    credits: 60,
    name: "Starter",
    priceUsdCents: 500,
  },
  "com.helavoice.app.credits.popular": {
    credits: 300,
    name: "Popular",
    priceUsdCents: 2000,
  },
  "com.helavoice.app.credits.pro": {
    credits: 700,
    name: "Pro",
    priceUsdCents: 3000,
  },
  "com.helavoice.app.credits.premium": {
    credits: 1250,
    name: "Premium",
    priceUsdCents: 5000,
  },
};

export const FREE_CREDITS = 10;
export const CREDIT_PER_MINUTE = 1;
export const SUBTITLE_CREDITS_PER_MINUTE = 2;
export const CHUNK_DURATION_SECONDS = 120; // 2 minutes per chunk - balance between performance and request size
export const TARGET_SAMPLE_RATE = 16000;
export const MAX_RETRIES = 2;
// Audio upload size: 25 MB unless an admin enables large uploads (app_settings
// large_upload_enabled / large_upload_mb), which can raise it up to the ceiling.
export const DEFAULT_AUDIO_SIZE_MB = 25;
export const MAX_AUDIO_SIZE_MB = 500; // hard ceiling the admin slider can reach
export const MAX_AUDIO_SIZE_BYTES = MAX_AUDIO_SIZE_MB * 1024 * 1024;

export const MAX_VIDEO_SIZE_MB = 500;
export const MAX_VIDEO_SIZE_BYTES = MAX_VIDEO_SIZE_MB * 1024 * 1024;
export const MAX_VIDEO_DURATION_SECONDS = 30 * 60;

export const SUPPORTED_VIDEO_TYPES = [
  "video/mp4",
  "video/webm",
  "video/quicktime",
];

// Server-side caps for saved subtitle projects (segments jsonb payload)
export const MAX_SUBTITLE_SEGMENTS = 5000;

export const SUPPORTED_AUDIO_TYPES = [
  "audio/webm",
  "audio/mp3",
  "audio/mpeg",
  "audio/wav",
  "audio/ogg",
  "audio/flac",
  "audio/mp4",
  "audio/x-m4a",
];

export const PROTECTED_ROUTES = ["/dashboard"];
export const AUTH_ROUTES = ["/login", "/signup"];

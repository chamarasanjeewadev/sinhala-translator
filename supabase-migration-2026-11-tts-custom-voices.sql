-- HelaVoice — "your own voice" for Sinhala text to speech (November 2026)
-- Idempotent. Safe to re-run.
--
-- tts_custom_voices: one row per user holding the Gemini voice_… id of the voice
-- replicated from their recording (the recordings themselves are never stored by
-- us). created_at doubles as the consent timestamp. Service-role only — RLS on,
-- deliberately no policies. Deleting the user removes the row; the voice at
-- Google then expires on its own after a year without use.

create table if not exists public.tts_custom_voices (
  user_id uuid primary key references auth.users(id) on delete cascade,
  voice_id text not null,
  created_at timestamptz not null default now()
);

alter table public.tts_custom_voices enable row level security;

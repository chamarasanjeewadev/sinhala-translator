-- HelaVoice — public API keys (November 2026)
-- Idempotent. Safe to re-run.
--
-- api_keys: one row per issued API key for the public HTTP API and MCP server.
-- Only a hash of the key is stored (key_hash, unique); key_prefix holds a short
-- non-secret prefix so users can recognise a key in the dashboard.
-- RLS is on with no policies, and anon/authenticated get no privileges:
-- access goes through the service role only, so users can never read key_hash.

create table if not exists public.api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  key_prefix text not null,
  key_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index if not exists idx_api_keys_user_id
  on public.api_keys (user_id);

alter table public.api_keys enable row level security;

revoke all on public.api_keys from anon, authenticated;

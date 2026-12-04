-- HelaVoice — problems users hit (December 2026).
-- Failed transcription/TTS/subtitle runs, rejected uploads, mic and sign-in errors,
-- credit dead ends (from the browser via POST /api/events) and server errors (from
-- reportError). Lets us see why first sessions fail; Sentry is off in production
-- and GA4 isn't connected. Holds no audio, no user text and no emails (masked).
-- Written by the web worker with the service role only. Idempotent.
create table if not exists public.problem_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id uuid references public.profiles(id) on delete set null,
  source text not null check (source in ('client', 'server')),
  event text not null,
  feature text not null,
  client text,
  path text,
  detail jsonb not null default '{}'::jsonb
);
create index if not exists problem_events_created_at_idx on public.problem_events (created_at desc);
create index if not exists problem_events_user_idx on public.problem_events (user_id, created_at);
alter table public.problem_events enable row level security;
revoke all on public.problem_events from anon, authenticated;
-- shortcut: no retention purge; add one if the table passes ~1M rows.

-- HelaVoice — feature requests + votes (December 2026)
-- Idempotent. Safe to re-run.
--
-- Signed-in users suggest features and vote once per request, so the owner can
-- build what the most people want. Service-role only: RLS on, deliberately no
-- policies — every read and write goes through /api/feature-requests.
-- status 'hidden' is the owner's way to take spam off the board.

create table if not exists public.feature_requests (
  id uuid primary key default gen_random_uuid(),
  key text unique, -- stable handle for seeded items (e.g. 'own-voice')
  title text not null check (char_length(title) between 3 and 100),
  description text check (char_length(description) <= 600),
  status text not null default 'open'
    check (status in ('open', 'planned', 'building', 'shipped', 'declined', 'hidden')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.feature_votes (
  request_id uuid not null references public.feature_requests(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (request_id, user_id)
);

create index if not exists feature_votes_user_idx on public.feature_votes (user_id);
create index if not exists feature_requests_created_by_idx on public.feature_requests (created_by);

alter table public.feature_requests enable row level security;
alter table public.feature_votes enable row level security;

insert into public.feature_requests (key, title, description)
values (
  'own-voice',
  'Speak Sinhala text in my own voice',
  'Record about 20 seconds and have any Sinhala text read aloud in your voice. Paused while we sort out Google''s voice check; your votes tell us whether to keep going.'
)
on conflict (key) do nothing;

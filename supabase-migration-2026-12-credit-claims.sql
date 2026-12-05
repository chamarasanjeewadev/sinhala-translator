-- HelaVoice — credit claims (December 2026).
-- A signed-in user reports a problem with their credits (e.g. charged twice) from
-- /dashboard/credits, optionally about one credit_transactions row. Justified claims get
-- 100% of the credits back: the owner grants them (admin_grant) with the claim id in the
-- reason and sets status. Written by the web worker with the service role only, after it
-- checks the user, the message length and the daily cap; users never reach this table
-- through PostgREST. Idempotent.
create table if not exists public.credit_claims (
  id uuid default gen_random_uuid() primary key,
  created_at timestamptz not null default now(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  transaction_id uuid references public.credit_transactions(id) on delete set null,
  message text not null check (char_length(message) between 1 and 2000),
  status text not null default 'open' check (status in ('open', 'refunded', 'rejected'))
);
create index if not exists credit_claims_user_idx on public.credit_claims (user_id, created_at desc);
alter table public.credit_claims enable row level security;
revoke all on public.credit_claims from anon, authenticated;

-- Same guard supabase-migration-2026-12-mcp-oauth.sql puts on every RLS table.
drop policy if exists no_oauth_clients on public.credit_claims;
create policy no_oauth_clients on public.credit_claims as restrictive for all to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);

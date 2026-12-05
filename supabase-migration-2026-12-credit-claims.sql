-- HelaVoice — credit claims (December 2026).
-- A signed-in user reports a problem with their credits (e.g. charged twice) from
-- /dashboard/credits, optionally about one credit_transactions row. Justified claims get
-- 100% of the credits back: the owner refunds them through refund_credit_claim
-- (supabase-migration-2026-12-refund-credit-claim.sql), which grants and sets status. Written by the web worker with the service role only, through
-- file_credit_claim (daily cap), after it checks the user and the message; users never
-- reach this table through PostgREST. Idempotent.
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

-- Files one claim unless the user already filed 5 in the last 24 hours; returns the new
-- id, or null when over the cap. The per-user lock makes count-then-insert atomic, so
-- parallel requests can't slip past the cap (each claim also pings the owner).
create or replace function public.file_credit_claim(p_user_id uuid, p_transaction_id uuid, p_message text)
returns uuid
language plpgsql
set search_path = public
as $$
declare
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('credit_claims:' || p_user_id::text));
  if (select count(*) from credit_claims
      where user_id = p_user_id and created_at > now() - interval '24 hours') >= 5 then
    return null;
  end if;
  insert into credit_claims (user_id, transaction_id, message)
  values (p_user_id, p_transaction_id, p_message)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.file_credit_claim(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.file_credit_claim(uuid, uuid, text) to service_role;

-- Same guard supabase-migration-2026-12-mcp-oauth.sql puts on every RLS table.
drop policy if exists no_oauth_clients on public.credit_claims;
create policy no_oauth_clients on public.credit_claims as restrictive for all to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);

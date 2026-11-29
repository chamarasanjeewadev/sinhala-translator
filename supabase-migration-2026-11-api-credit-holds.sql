-- HelaVoice — credit holds for the public API (November 2026). Idempotent.
--
-- The API holds the estimated credits BEFORE calling Gemini (so parallel requests can't all pass a
-- read-only balance check), then settles to the measured amount. A hold moves credits out of
-- profiles.credits but writes NO credit_transactions row; settling writes ONE net 'transcription'
-- row (or none when released), so ledger-based stats stay one row per transcription.
-- If the request dies mid-flight (client disconnect, Worker limit), pg_cron releases the hold.
-- All functions are service-role only.

create table if not exists public.api_credit_holds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  amount integer not null check (amount > 0),
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  charged integer
);
create index if not exists idx_api_credit_holds_open on public.api_credit_holds (created_at) where settled_at is null;
alter table public.api_credit_holds enable row level security;
revoke all on public.api_credit_holds from anon, authenticated;

create or replace function public.api_hold_credits(p_user_id uuid, p_amount integer)
returns table (hold_id uuid, success boolean, credits_remaining integer)
language plpgsql security definer set search_path = ''
as $$
declare
  v_current integer;
  v_blocked boolean;
  v_id uuid;
begin
  if p_amount is null or p_amount <= 0 then
    return query select null::uuid, false, 0; return;
  end if;
  select credits, is_blocked into v_current, v_blocked from public.profiles where id = p_user_id for update;
  if v_current is null or v_blocked or v_current < p_amount then
    return query select null::uuid, false, coalesce(v_current, 0); return;
  end if;
  update public.profiles set credits = v_current - p_amount, updated_at = now() where id = p_user_id;
  insert into public.api_credit_holds (user_id, amount) values (p_user_id, p_amount) returning id into v_id;
  return query select v_id, true, v_current - p_amount;
end;
$$;

-- Charge p_charge (0 = release) against an open hold. reason: 'ok' | 'insufficient' (p_charge exceeds
-- the hold by more than the balance covers) | 'already_settled' (released by the sweeper, or charged a
-- different amount) | 'not_found' | 'invalid'. Idempotent: repeating a call that already committed with
-- the same p_charge returns success, so the app can retry a settle whose response was lost.
-- The return type changed (added reason), so the old signature must be dropped first.
drop function if exists public.api_settle_hold(uuid, integer, text);
create function public.api_settle_hold(p_hold_id uuid, p_charge integer, p_description text default null)
returns table (success boolean, credits_remaining integer, reason text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_hold public.api_credit_holds%rowtype;
  v_current integer;
  v_new integer;
begin
  if p_charge is null or p_charge < 0 then
    return query select false, 0, 'invalid'; return;
  end if;
  select * into v_hold from public.api_credit_holds where id = p_hold_id for update;
  if not found then
    return query select false, 0, 'not_found'; return;
  end if;
  select credits into v_current from public.profiles where id = v_hold.user_id for update;
  if v_hold.settled_at is not null then
    if v_hold.charged = p_charge then
      return query select true, v_current, 'ok';
    else
      return query select false, v_current, 'already_settled';
    end if;
    return;
  end if;
  v_new := v_current + v_hold.amount - p_charge;
  if v_new < 0 then
    return query select false, v_current, 'insufficient'; return;
  end if;
  update public.profiles set credits = v_new, updated_at = now() where id = v_hold.user_id;
  update public.api_credit_holds set settled_at = now(), charged = p_charge where id = p_hold_id;
  if p_charge > 0 then
    insert into public.credit_transactions (user_id, amount, type, balance_after, description)
      values (v_hold.user_id, -p_charge, 'transcription', v_new, p_description);
  end if;
  return query select true, v_new, 'ok';
end;
$$;

-- A request lasts at most ~16 min (30 s URL fetch + 300 s Gemini call; timeouts are never retried,
-- only 429/5xx, up to 3 attempts), so a hold still open after 30 min belongs to a dead request.
create or replace function public.api_release_stale_holds()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_hold record;
  v_count integer := 0;
begin
  for v_hold in
    select id from public.api_credit_holds
    where settled_at is null and created_at < now() - interval '30 minutes'
  loop
    perform public.api_settle_hold(v_hold.id, 0, null);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

do $$
declare fn text;
begin
  foreach fn in array array[
    'public.api_hold_credits(uuid, integer)',
    'public.api_settle_hold(uuid, integer, text)',
    'public.api_release_stale_holds()'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end $$;

-- Replaced by holds (never deployed in app code).
drop function if exists public.refund_credits_typed(uuid, integer, text, text);

create extension if not exists pg_cron;
select cron.unschedule('api-release-stale-holds') where exists (select 1 from cron.job where jobname = 'api-release-stale-holds');
select cron.schedule('api-release-stale-holds', '*/10 * * * *', 'select public.api_release_stale_holds()');

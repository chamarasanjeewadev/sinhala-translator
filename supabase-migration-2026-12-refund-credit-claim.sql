-- HelaVoice — refund a credit claim in one transaction (December 2026).
-- The admin /claims page and the Telegram admin MCP give a claim's credits back with this.
-- One transaction: the claim row lock stops a second refund (another click, Telegram, a
-- retry after a lost reply), and a failed grant leaves the claim open with nothing changed.
-- Any admin_grant naming the claim id (e.g. a manual grant from the user page) counts as
-- its refund. The caller builds the description, which must name the claim id. The
-- Telegram tool passes p_cap: its grant then counts toward the Telegram 24h cap
-- (supabase-migration-2026-12-telegram-grant-cap.sql). Service role only. Idempotent.
drop function if exists public.refund_credit_claim(uuid, integer, text);
create or replace function public.refund_credit_claim(p_claim_id uuid, p_amount integer, p_description text, p_cap integer default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_status text;
  v_prior integer;
  v_grant jsonb;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be a whole number of at least 1';
  end if;

  -- A capped (Telegram) refund takes the cap lock before any row lock: see telegram_grant_cap_check.
  if p_cap is not null then
    perform pg_advisory_xact_lock(hashtext('telegram_grant_cap'));
  end if;
  select user_id, status into v_user_id, v_status
  from public.credit_claims
  where id = p_claim_id
  for update;
  if v_user_id is null then
    raise exception 'claim_not_found';
  end if;
  if v_status <> 'open' then
    raise exception 'claim_not_open: %', v_status;
  end if;
  -- The grant must stay traceable to its claim: that is how a later refund finds it.
  if position(p_claim_id::text in lower(coalesce(p_description, ''))) = 0 then
    raise exception 'The grant reason must name the claim id';
  end if;

  -- Lock the profile (same order as admin_grant_credits) before looking for earlier grants,
  -- so a grant for this user that is still committing is seen here, not granted twice.
  perform 1 from public.profiles where id = v_user_id for update;
  select coalesce(sum(amount), 0) into v_prior
  from public.credit_transactions
  where user_id = v_user_id
    and type = 'admin_grant'
    and description ilike '%' || p_claim_id::text || '%';

  if v_prior > 0 then
    update public.credit_claims set status = 'refunded' where id = p_claim_id;
    return jsonb_build_object('already_granted', v_prior);
  end if;

  if p_cap is not null then
    perform public.telegram_grant_cap_check(p_amount, p_cap, p_description);
  end if;
  v_grant := public.admin_grant_credits(v_user_id, p_amount, p_description);
  -- admin_grant_credits reports failure instead of raising; raise so the claim stays open.
  if not coalesce((v_grant ->> 'success')::boolean, false) then
    raise exception 'Grant failed: %', coalesce(v_grant ->> 'error_message', 'unknown error');
  end if;
  update public.credit_claims set status = 'refunded' where id = p_claim_id;
  return jsonb_build_object('granted', p_amount, 'new_balance', (v_grant ->> 'new_balance')::integer);
end;
$$;
revoke all on function public.refund_credit_claim(uuid, integer, text, integer) from public, anon, authenticated;
grant execute on function public.refund_credit_claim(uuid, integer, text, integer) to service_role;

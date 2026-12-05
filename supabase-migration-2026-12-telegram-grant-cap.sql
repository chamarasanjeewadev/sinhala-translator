-- HelaVoice — Telegram admin MCP grant cap, enforced in the database (December 2026).
-- The Telegram agent may grant at most p_cap credits per rolling 24 hours, counted from
-- admin_grant rows whose description starts with 'Admin grant (Telegram)'. Checking that
-- sum and granting happen in one transaction under one advisory lock, so parallel
-- confirmed calls can't each pass the cap. Used by telegram_grant_credits (grant_credits
-- tool) and refund_credit_claim with p_cap (resolve_claim tool). Idempotent.

-- Callers must take the lock before any row lock (claim, profile), so lock order is
-- always cap lock → claim → profile.
create or replace function public.telegram_grant_cap_check(p_amount integer, p_cap integer, p_description text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_used integer;
begin
  if p_cap is null then
    raise exception 'A Telegram grant needs a cap';
  end if;
  -- The grant must carry the prefix the cap counts, or it would escape the cap.
  if p_description is null or p_description not like 'Admin grant (Telegram)%' then
    raise exception 'A Telegram grant reason must start with "Admin grant (Telegram)"';
  end if;
  perform pg_advisory_xact_lock(hashtext('telegram_grant_cap'));
  select coalesce(sum(amount), 0) into v_used
  from public.credit_transactions
  where type = 'admin_grant'
    and description like 'Admin grant (Telegram)%'
    and created_at > now() - interval '24 hours';
  if v_used + p_amount > p_cap then
    raise exception 'Refused: that would make % credits granted via Telegram in 24 hours (cap %). Use the admin website for larger grants.',
      v_used + p_amount, p_cap;
  end if;
end;
$$;
revoke all on function public.telegram_grant_cap_check(integer, integer, text) from public, anon, authenticated, service_role;

create or replace function public.telegram_grant_credits(p_user_id uuid, p_amount integer, p_description text, p_cap integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.telegram_grant_cap_check(p_amount, p_cap, p_description);
  return public.admin_grant_credits(p_user_id, p_amount, p_description);
end;
$$;
revoke all on function public.telegram_grant_credits(uuid, integer, text, integer) from public, anon, authenticated;
grant execute on function public.telegram_grant_credits(uuid, integer, text, integer) to service_role;

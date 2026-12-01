-- HelaVoice — API text-to-speech billing (December 2026). Idempotent.
--
-- The MCP text_to_speech tool uses the same credit holds as API transcription, but its ledger row must
-- say 'text_to_speech', not 'transcription'. api_settle_hold gains an optional p_type (default
-- 'transcription'), so existing 3-argument callers (the app and api_release_stale_holds) are unchanged.
-- Everything else is identical to supabase-migration-2026-11-api-credit-holds.sql.

begin;

drop function if exists public.api_settle_hold(uuid, integer, text);
create or replace function public.api_settle_hold(
  p_hold_id uuid,
  p_charge integer,
  p_description text default null,
  p_type text default 'transcription'
)
returns table (success boolean, credits_remaining integer, reason text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_hold public.api_credit_holds%rowtype;
  v_current integer;
  v_new integer;
begin
  if p_charge is null or p_charge < 0 or p_type is null or p_type not in ('transcription', 'text_to_speech') then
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
      values (v_hold.user_id, -p_charge, p_type, v_new, p_description);
  end if;
  return query select true, v_new, 'ok';
end;
$$;

revoke execute on function public.api_settle_hold(uuid, integer, text, text) from public, anon, authenticated;
grant execute on function public.api_settle_hold(uuid, integer, text, text) to service_role;

commit;

notify pgrst, 'reload schema';

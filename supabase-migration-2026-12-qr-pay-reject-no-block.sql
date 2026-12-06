-- HelaVoice — QR claims: reject without blocking (December 2026)
-- Idempotent. review_qr_claim gains the action 'reject_no_block': same as 'reject'
-- (takes back up to the credits this claim granted, status 'rejected') but the account
-- stays unblocked, so an honest buyer with a mistyped reference can claim again.
-- Body = supabase-migration-2026-12-qr-pay-fk.sql's function with that one change.
-- create or replace keeps the existing grants (service_role only).
create or replace function public.review_qr_claim(p_claim_id uuid, p_action text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_claim public.qr_payment_claims%rowtype;
  v_balance int;
  v_removed int := 0;
  v_res jsonb;
begin
  if p_action is null or p_action not in ('confirm', 'reject', 'reject_no_block') then
    return jsonb_build_object('success', false, 'error_code', 'bad_action');
  end if;

  select * into v_claim from public.qr_payment_claims where id = p_claim_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error_code', 'not_found');
  end if;
  if v_claim.status not in ('granted', 'pending') then
    return jsonb_build_object('success', false, 'error_code', 'already_reviewed');
  end if;

  -- Lock order: claim, then profile. A deleted account has no profile to lock.
  if v_claim.user_id is not null then
    select credits into v_balance from public.profiles where id = v_claim.user_id for update;
  end if;

  if p_action = 'confirm' then
    if v_claim.status = 'pending' then
      if v_claim.user_id is null then
        return jsonb_build_object('success', false, 'error_code', 'account_deleted');
      end if;
      v_res := public.add_credits(v_claim.user_id, v_claim.credits, 'qr_' || v_claim.id,
        'Bank QR purchase: ' || v_claim.package_name || ' (' || v_claim.credits || ' credits)');
      if not coalesce((v_res->>'success')::boolean, false) then
        raise exception 'review_qr_claim: add_credits failed: %', v_res;
      end if;
    end if;
    insert into public.purchases
      (user_id, package_id, package_name, credits, amount_cents, currency, provider, provider_transaction_id)
    values (v_claim.user_id, v_claim.package_id, v_claim.package_name, v_claim.credits,
            v_claim.amount_lkr * 100, 'lkr', 'lankaqr', 'qr_' || v_claim.id)
    on conflict (provider_transaction_id) do nothing;
    update public.qr_payment_claims set status = 'confirmed', reviewed_at = now() where id = v_claim.id;
    return jsonb_build_object('success', true, 'status', 'confirmed', 'credits_removed', 0);
  end if;

  -- reject / reject_no_block: take back only what this claim granted, never credits bought
  -- another way. Only 'reject' blocks: 'reject_no_block' is for a buyer who may have paid
  -- but whose payment the owner can't match yet (e.g. a mistyped reference).
  if v_claim.user_id is not null then
    if v_claim.status = 'granted' then
      v_removed := greatest(0, least(v_claim.credits, v_balance));
    end if;
    if v_removed > 0 then
      insert into public.credit_transactions (user_id, amount, type, balance_after, description)
      values (v_claim.user_id, -v_removed, 'qr_reversal', v_balance - v_removed,
              'Bank QR payment not received (claim ' || v_claim.id || ')');
    end if;
    update public.profiles
    set credits = credits - v_removed,
        is_blocked = is_blocked or p_action = 'reject',
        blocked_at = case when p_action = 'reject' then now() else blocked_at end,
        blocked_reason = case when p_action = 'reject' then 'QR payment not received' else blocked_reason end,
        updated_at = now()
    where id = v_claim.user_id;
  end if;
  update public.qr_payment_claims set status = 'rejected', reviewed_at = now() where id = v_claim.id;
  return jsonb_build_object('success', true, 'status', 'rejected', 'credits_removed', v_removed);
end;
$$;

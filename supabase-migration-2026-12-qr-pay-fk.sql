-- HelaVoice — QR claims survive account deletion (December 2026)
-- Idempotent. Money records must survive account deletion (as purchases does):
-- a deleted account's claims stay, with user_id null, so their bank reference
-- still counts as used and a re-signup can't claim it again.
-- Live name read 2026-12-06: qr_payment_claims_user_id_fkey. It was
--   REFERENCES profiles(id) (no ON DELETE), then briefly ON DELETE CASCADE.
-- claim_qr_payment needs no change: null-user rows still count for the unique
-- reference and the instant cap; the one-unchecked check joins profiles and skips them.
alter table public.qr_payment_claims alter column user_id drop not null;
alter table public.qr_payment_claims drop constraint if exists qr_payment_claims_user_id_fkey;
alter table public.qr_payment_claims add constraint qr_payment_claims_user_id_fkey
  foreign key (user_id) references public.profiles(id) on delete set null;

-- review_qr_claim, now handling a claim whose account was deleted (user_id null):
-- confirm granted → confirmed + purchase with null user; confirm pending → account_deleted;
-- reject → nothing to take back, no profile to block.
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
  if p_action is null or p_action not in ('confirm', 'reject') then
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

  -- reject: take back only what this claim granted, never credits bought another way.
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
    set credits = credits - v_removed, is_blocked = true, blocked_at = now(),
        blocked_reason = 'QR payment not received', updated_at = now()
    where id = v_claim.user_id;
  end if;
  update public.qr_payment_claims set status = 'rejected', reviewed_at = now() where id = v_claim.id;
  return jsonb_build_object('success', true, 'status', 'rejected', 'credits_removed', v_removed);
end;
$$;

revoke execute on function public.review_qr_claim(uuid, text) from public, anon, authenticated;
grant execute on function public.review_qr_claim(uuid, text) to service_role;

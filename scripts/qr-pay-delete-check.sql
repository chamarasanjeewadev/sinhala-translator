-- Self-check: a deleted account's QR claims survive (user_id null) and review_qr_claim
-- handles them. Runs inside begin … rollback, so it leaves nothing behind. Any failed
-- assert aborts the run.
-- WARNING: this runs against PRODUCTION. While it runs it holds ACCESS EXCLUSIVE locks on
-- qr_payment_claims (the constraint swap) and the claim advisory lock, blocking every QR
-- claim and review; its instant claims need fewer than 2 'granted' QR claims site-wide
-- (the instant cap is 3). Never run it under traffic or in CI.
--   npx -y supabase@latest db query --remote=qzdoglwptecyjphnfsch --yes -f scripts/qr-pay-delete-check.sql
-- Success = the last result row says ALL QR DELETE ASSERTS PASSED, and afterwards
--   select count(*) from auth.users where email like 'qrdel-%@example.invalid'  returns 0.
-- The block between the MIGRATION BODY markers is a verbatim copy of
-- supabase-migration-2026-12-qr-pay-fk.sql (idempotent). Without it (the earlier cascade
-- FK) the run fails at 'A claim row remains'.
begin;

-- >>> MIGRATION BODY >>>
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
-- <<< MIGRATION BODY <<<

do $$
declare
  ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid();
  uc uuid := gen_random_uuid(); ud uuid := gen_random_uuid();
  ca uuid; cc uuid; cd uuid;
  r jsonb;
begin
  assert (select count(*) from public.qr_payment_claims where status = 'granted') < 2,
    'precondition: room under the instant cap for two granted claims';

  -- throwaway users; handle_new_user creates the profiles
  insert into auth.users (id, email) values
    (ua, 'qrdel-a@example.invalid'), (ub, 'qrdel-b@example.invalid'),
    (uc, 'qrdel-c@example.invalid'), (ud, 'qrdel-d@example.invalid');

  -- A claims ref R (instant → granted), C a big pack (pending), D instant (granted)
  r := public.claim_qr_payment(ua, 'pack_10', 'Pack 10', 60, 1000, 'QRDEL-REF-R', true);
  assert r->>'status' = 'granted', 'A granted: ' || r;
  ca := (r->>'claim_id')::uuid;
  r := public.claim_qr_payment(uc, 'pack_50', 'Pack 50', 300, 5000, 'QRDEL-REF-C', false);
  assert r->>'status' = 'pending', 'C pending: ' || r;
  cc := (r->>'claim_id')::uuid;
  r := public.claim_qr_payment(ud, 'pack_mini', 'Mini', 10, 200, 'QRDEL-REF-D', true);
  assert r->>'status' = 'granted', 'D granted: ' || r;
  cd := (r->>'claim_id')::uuid;

  -- account deletion succeeds and the claims stay, unowned
  delete from auth.users where id in (ua, uc, ud);
  assert (select count(*) from public.profiles where id in (ua, uc, ud)) = 0, 'profiles gone';
  assert exists (select 1 from public.qr_payment_claims where id = ca and user_id is null and status = 'granted'),
    'A claim row remains';
  assert exists (select 1 from public.qr_payment_claims where id = cc and user_id is null and status = 'pending'),
    'C claim row remains';

  -- the paid reference stays used: a new account can't claim it again
  r := public.claim_qr_payment(ub, 'pack_10', 'Pack 10', 60, 1000, 'QRDEL-REF-R', true);
  assert r->>'error_code' = 'duplicate_reference', 'B duplicate: ' || r;
  assert not exists (select 1 from public.qr_payment_claims where user_id = ub), 'B no row';

  -- confirm a deleted account's granted claim → confirmed + one purchase with null user
  r := public.review_qr_claim(ca, 'confirm');
  assert r->>'success' = 'true' and r->>'status' = 'confirmed', 'A confirm: ' || r;
  assert (select status from public.qr_payment_claims where id = ca) = 'confirmed', 'A confirmed';
  assert (select reviewed_at is not null from public.qr_payment_claims where id = ca), 'A reviewed_at';
  assert (select count(*) from public.purchases
          where provider_transaction_id = 'qr_' || ca and user_id is null
            and provider = 'lankaqr' and amount_cents = 100000 and currency = 'lkr') = 1, 'A purchase';

  -- confirm a deleted account's pending claim → account_deleted, nothing changes
  r := public.review_qr_claim(cc, 'confirm');
  assert r->>'success' = 'false' and r->>'error_code' = 'account_deleted', 'C confirm: ' || r;
  assert (select status = 'pending' and reviewed_at is null from public.qr_payment_claims where id = cc), 'C unchanged';
  assert not exists (select 1 from public.purchases where provider_transaction_id = 'qr_' || cc), 'C no purchase';

  -- reject deleted accounts' claims (pending and granted) → nothing taken back, rejected
  r := public.review_qr_claim(cc, 'reject');
  assert r->>'success' = 'true' and r->>'status' = 'rejected' and (r->>'credits_removed')::int = 0, 'C reject: ' || r;
  r := public.review_qr_claim(cd, 'reject');
  assert r->>'success' = 'true' and r->>'status' = 'rejected' and (r->>'credits_removed')::int = 0, 'D reject: ' || r;
  assert (select count(*) from public.qr_payment_claims
          where id in (cc, cd) and status = 'rejected' and reviewed_at is not null) = 2, 'C, D rejected';
  assert not exists (select 1 from public.credit_transactions
                     where type = 'qr_reversal' and description like '%' || cd || '%'), 'D no reversal';
end $$;

select 'ALL QR DELETE ASSERTS PASSED' as result;
rollback;

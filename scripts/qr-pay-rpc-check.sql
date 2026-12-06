-- Self-check for claim_qr_payment / review_qr_claim. Runs inside begin … rollback,
-- so it leaves nothing behind. Every guard is asserted; any failure aborts the run.
-- WARNING: this runs against PRODUCTION. While it runs it holds ACCESS EXCLUSIVE locks on
-- credit_transactions and purchases (the constraint swaps), blocking every credit spend and
-- purchase, and it needs 0 'granted' QR claims site-wide (it asserts this first and aborts
-- otherwise). Never run it under traffic or in CI.
--   npx -y supabase@latest db query --remote=qzdoglwptecyjphnfsch --yes -f scripts/qr-pay-rpc-check.sql
-- Success = the last result row says ALL QR ASSERTS PASSED, and afterwards
--   select count(*) from auth.users where email like 'qrcheck-%@example.invalid'  returns 0.
-- The block between the MIGRATION BODY markers is a verbatim copy of the ORIGINAL
-- supabase-migration-2026-12-qr-pay.sql (idempotent). The follow-up
-- supabase-migration-2026-12-qr-pay-fk.sql (claims survive account deletion; review_qr_claim
-- handles deleted accounts) is covered by scripts/qr-pay-delete-check.sql.
begin;

-- >>> MIGRATION BODY >>>
-- HelaVoice — pay by bank QR (LankaQR) claims (December 2026)
-- Idempotent. Buyers pay by bank QR and submit their payment reference;
-- claim_qr_payment holds every guard and grants credits in one locked transaction,
-- review_qr_claim lets the admin confirm (records the purchase) or reject
-- (takes back what was granted, blocks the account).
-- Live constraints read 2026-12-05, preserved here and widened:
--   credit_transactions_type_check: signup_bonus, purchase, transcription, translation,
--     admin_grant, subtitles, text_to_speech, scan_to_text   (+ qr_reversal)
--   purchases_provider_check: stripe, apple_iap, payhere   (+ lankaqr)

alter table public.credit_transactions drop constraint if exists credit_transactions_type_check;
alter table public.credit_transactions add constraint credit_transactions_type_check
  check (type in ('signup_bonus', 'purchase', 'transcription', 'translation', 'admin_grant',
                  'subtitles', 'text_to_speech', 'scan_to_text', 'qr_reversal'));

alter table public.purchases drop constraint if exists purchases_provider_check;
alter table public.purchases add constraint purchases_provider_check
  check (provider in ('stripe', 'apple_iap', 'payhere', 'lankaqr'));

create table if not exists public.qr_payment_claims (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  package_id text not null,
  package_name text not null,
  credits int not null,
  amount_lkr int not null,
  reference text not null,
  status text not null check (status in ('granted', 'pending', 'confirmed', 'rejected')),
  created_at timestamptz default now(),
  reviewed_at timestamptz
);
create unique index if not exists qr_payment_claims_reference_key on public.qr_payment_claims (reference);
create index if not exists qr_payment_claims_user_id_idx on public.qr_payment_claims (user_id);

alter table public.qr_payment_claims enable row level security;
drop policy if exists "Users read own qr claims" on public.qr_payment_claims;
create policy "Users read own qr claims" on public.qr_payment_claims
  for select using (user_id = auth.uid());

create or replace function public.claim_qr_payment(
  p_user_id uuid, p_package_id text, p_package_name text, p_credits int,
  p_amount_lkr int, p_reference text, p_instant boolean
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_blocked boolean;
  v_norm text;
  v_status text;
  v_id uuid;
  v_res jsonb;
begin
  -- Serialises all claims so the unique-reference, one-unchecked and site-wide cap checks can't race.
  perform pg_advisory_xact_lock(hashtext('qr_payment_claims'));

  select is_blocked, normalized_email into v_blocked, v_norm
  from public.profiles where id = p_user_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error_code', 'profile_not_found');
  end if;
  if v_blocked then
    return jsonb_build_object('success', false, 'error_code', 'blocked');
  end if;

  if exists (select 1 from public.qr_payment_claims where reference = p_reference) then
    return jsonb_build_object('success', false, 'error_code', 'duplicate_reference');
  end if;

  if exists (
    select 1 from public.qr_payment_claims c
    join public.profiles p on p.id = c.user_id
    where c.status in ('granted', 'pending')
      and (case when v_norm is null then c.user_id = p_user_id
                else p.normalized_email = v_norm end)
  ) then
    return jsonb_build_object('success', false, 'error_code', 'unchecked_claim');
  end if;

  v_status := case
    when p_instant and (select count(*) from public.qr_payment_claims where status = 'granted') < 3
      then 'granted' else 'pending' end;

  insert into public.qr_payment_claims
    (user_id, package_id, package_name, credits, amount_lkr, reference, status)
  values (p_user_id, p_package_id, p_package_name, p_credits, p_amount_lkr, p_reference, v_status)
  returning id into v_id;

  if v_status = 'granted' then
    v_res := public.add_credits(p_user_id, p_credits, 'qr_' || v_id,
      'Bank QR purchase: ' || p_package_name || ' (' || p_credits || ' credits)');
    if not coalesce((v_res->>'success')::boolean, false) then
      raise exception 'claim_qr_payment: add_credits failed: %', v_res;
    end if;
  end if;

  return jsonb_build_object('success', true, 'status', v_status, 'claim_id', v_id);
end;
$$;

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

  select credits into v_balance from public.profiles where id = v_claim.user_id for update;

  if p_action = 'confirm' then
    if v_claim.status = 'pending' then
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
  update public.qr_payment_claims set status = 'rejected', reviewed_at = now() where id = v_claim.id;
  return jsonb_build_object('success', true, 'status', 'rejected', 'credits_removed', v_removed);
end;
$$;

revoke execute on function public.claim_qr_payment(uuid, text, text, int, int, text, boolean) from public, anon, authenticated;
grant execute on function public.claim_qr_payment(uuid, text, text, int, int, text, boolean) to service_role;
revoke execute on function public.review_qr_claim(uuid, text) from public, anon, authenticated;
grant execute on function public.review_qr_claim(uuid, text) to service_role;
-- <<< MIGRATION BODY <<<

do $$
declare
  ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid(); ux uuid := gen_random_uuid();
  u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid(); u3 uuid := gen_random_uuid();
  u4 uuid := gen_random_uuid();
  r jsonb; ca uuid; c1 uuid; c2 uuid; c4 uuid; bal int; n int;
  fn_claim text := 'public.claim_qr_payment(uuid,text,text,integer,integer,text,boolean)';
  fn_review text := 'public.review_qr_claim(uuid,text)';
begin
  assert (select count(*) from public.qr_payment_claims where status = 'granted') = 0,
    'precondition: no granted claims may exist (the cap asserts count from zero)';

  -- grants: only service_role may execute
  assert has_function_privilege('service_role', fn_claim, 'execute'), 'service_role claim';
  assert not has_function_privilege('anon', fn_claim, 'execute'), 'anon claim';
  assert not has_function_privilege('authenticated', fn_claim, 'execute'), 'authenticated claim';
  assert has_function_privilege('service_role', fn_review, 'execute'), 'service_role review';
  assert not has_function_privilege('anon', fn_review, 'execute'), 'anon review';
  assert not has_function_privilege('authenticated', fn_review, 'execute'), 'authenticated review';

  -- throwaway users; handle_new_user creates the profiles
  insert into auth.users (id, email) values
    (ua, 'qrcheck-a@example.invalid'), (ub, 'qrcheck-b@example.invalid'),
    (ux, 'qrcheck-x@example.invalid'), (u1, 'qrcheck-1@example.invalid'),
    (u2, 'qrcheck-2@example.invalid'), (u3, 'qrcheck-3@example.invalid'),
    (u4, 'qrcheck-4@example.invalid');
  update public.profiles set credits = 0 where id in (ua, ub, ux, u1, u2, u3, u4);
  update public.profiles set normalized_email = 'qrcheck-shared@example.invalid' where id in (ua, ub);
  update public.profiles set is_blocked = true where id = ux;

  -- instant pack_10 → granted, +60, one purchase-type row keyed qr_<id>
  r := public.claim_qr_payment(ua, 'pack_10', 'Pack 10', 60, 1000, 'QRCHECK-REF-A', true);
  assert r->>'success' = 'true' and r->>'status' = 'granted', 'ua granted: ' || r;
  ca := (r->>'claim_id')::uuid;
  assert (select credits from public.profiles where id = ua) = 60, 'ua balance 60';
  assert (select count(*) from public.credit_transactions
          where stripe_session_id = 'qr_' || ca and type = 'purchase' and amount = 60) = 1, 'ua grant row';

  -- same reference again → duplicate_reference
  r := public.claim_qr_payment(u1, 'pack_10', 'Pack 10', 60, 1000, 'QRCHECK-REF-A', true);
  assert r->>'error_code' = 'duplicate_reference', 'dup ref: ' || r;

  -- second account, same normalized email → unchecked_claim
  r := public.claim_qr_payment(ub, 'pack_10', 'Pack 10', 60, 1000, 'QRCHECK-REF-B', true);
  assert r->>'error_code' = 'unchecked_claim', 'shared email: ' || r;

  -- blocked → blocked, no row
  r := public.claim_qr_payment(ux, 'pack_10', 'Pack 10', 60, 1000, 'QRCHECK-REF-X', true);
  assert r->>'error_code' = 'blocked', 'blocked: ' || r;
  assert not exists (select 1 from public.qr_payment_claims where user_id = ux), 'blocked no row';

  -- unknown user → profile_not_found
  r := public.claim_qr_payment(gen_random_uuid(), 'pack_10', 'Pack 10', 60, 1000, 'QRCHECK-REF-Z', true);
  assert r->>'error_code' = 'profile_not_found', 'no profile: ' || r;

  -- p_instant=false → pending, no credits
  r := public.claim_qr_payment(u1, 'pack_50', 'Pack 50', 300, 5000, 'QRCHECK-REF-1', false);
  assert r->>'status' = 'pending', 'u1 pending: ' || r;
  c1 := (r->>'claim_id')::uuid;
  assert (select credits from public.profiles where id = u1) = 0, 'u1 no credits';

  -- u2, u3 instant → granted (3 granted now)
  r := public.claim_qr_payment(u2, 'pack_mini', 'Mini', 10, 200, 'QRCHECK-REF-2', true);
  assert r->>'status' = 'granted', 'u2 granted: ' || r;
  c2 := (r->>'claim_id')::uuid;
  r := public.claim_qr_payment(u3, 'pack_mini', 'Mini', 10, 200, 'QRCHECK-REF-3', true);
  assert r->>'status' = 'granted', 'u3 granted: ' || r;

  -- 3 granted present → instant claim is pending
  r := public.claim_qr_payment(u4, 'pack_10', 'Pack 10', 60, 1000, 'QRCHECK-REF-4', true);
  assert r->>'status' = 'pending', 'u4 capped to pending: ' || r;
  c4 := (r->>'claim_id')::uuid;
  assert (select credits from public.profiles where id = u4) = 0, 'u4 no credits';

  -- review: bad action, not found
  r := public.review_qr_claim(ca, 'approve');
  assert r->>'error_code' = 'bad_action', 'bad action: ' || r;
  r := public.review_qr_claim(gen_random_uuid(), 'confirm');
  assert r->>'error_code' = 'not_found', 'not found: ' || r;

  -- confirm granted → confirmed + one lankaqr purchase, balance unchanged
  r := public.review_qr_claim(ca, 'confirm');
  assert r->>'success' = 'true' and r->>'status' = 'confirmed', 'confirm ua: ' || r;
  assert (select count(*) from public.purchases where provider_transaction_id = 'qr_' || ca
          and provider = 'lankaqr' and currency = 'lkr' and amount_cents = 100000
          and credits = 60 and user_id = ua) = 1, 'ua purchase row';
  assert (select credits from public.profiles where id = ua) = 60, 'ua balance still 60';

  -- confirm pending → credits added, confirmed, purchase row
  r := public.review_qr_claim(c1, 'confirm');
  assert r->>'status' = 'confirmed', 'confirm u1: ' || r;
  assert (select credits from public.profiles where id = u1) = 300, 'u1 balance 300';
  assert (select count(*) from public.purchases where provider_transaction_id = 'qr_' || c1
          and amount_cents = 500000) = 1, 'u1 purchase row';

  -- reject granted with balance 10 → removes 10, qr_reversal -10, blocked
  update public.profiles set credits = 10 where id = u2;
  r := public.review_qr_claim(c2, 'reject');
  assert r->>'status' = 'rejected' and (r->>'credits_removed')::int = 10, 'reject u2: ' || r;
  select credits into bal from public.profiles where id = u2;
  assert bal = 0, 'u2 balance 0';
  assert (select count(*) from public.credit_transactions
          where user_id = u2 and type = 'qr_reversal' and amount = -10 and balance_after = 0) = 1, 'u2 reversal row';
  assert (select is_blocked and blocked_reason = 'QR payment not received'
          from public.profiles where id = u2), 'u2 blocked';
  assert not exists (select 1 from public.purchases where provider_transaction_id = 'qr_' || c2), 'u2 no purchase';

  -- reject pending with unrelated balance 50 → removes 0, balance 50, blocked
  update public.profiles set credits = 50 where id = u4;
  r := public.review_qr_claim(c4, 'reject');
  assert r->>'status' = 'rejected' and (r->>'credits_removed')::int = 0, 'reject u4: ' || r;
  assert (select credits from public.profiles where id = u4) = 50, 'u4 balance 50';
  assert not exists (select 1 from public.credit_transactions
                     where user_id = u4 and type = 'qr_reversal'), 'u4 no reversal row';
  assert (select is_blocked from public.profiles where id = u4), 'u4 blocked';

  -- reviewing a confirmed claim again → already_reviewed
  r := public.review_qr_claim(ca, 'reject');
  assert r->>'error_code' = 'already_reviewed', 'already reviewed: ' || r;
  select count(*) into n from public.purchases where provider_transaction_id = 'qr_' || ca;
  assert n = 1, 'no second purchase row';
end $$;

select 'ALL QR ASSERTS PASSED' as ok;
rollback;

-- Self-check for review_qr_claim(..., 'reject_no_block'). Runs inside begin … rollback,
-- so it leaves nothing behind. Any failed assert aborts the run.
-- Runs against PRODUCTION and briefly takes the QR claim advisory lock; it needs fewer
-- than 2 'granted' QR claims site-wide (the instant cap is 3). No constraint swaps.
-- Run it after applying supabase-migration-2026-12-qr-pay-reject-no-block.sql:
--   npx -y supabase@latest db query --remote=qzdoglwptecyjphnfsch --yes -f scripts/qr-pay-reject-no-block-check.sql
-- Success = the last result row says ALL REJECT-NO-BLOCK ASSERTS PASSED, and afterwards
--   select count(*) from auth.users where email like 'qrnb-%@example.invalid'  returns 0.
begin;

do $$
declare
  u uuid := gen_random_uuid(); v uuid := gen_random_uuid();
  c uuid; cv uuid;
  bal int;
  r jsonb;
begin
  assert (select count(*) from public.qr_payment_claims where status = 'granted') < 2,
    'precondition: room under the instant cap for two granted claims';

  -- throwaway users; handle_new_user creates the profiles
  insert into auth.users (id, email) values (u, 'qrnb-u@example.invalid'), (v, 'qrnb-v@example.invalid');

  -- unknown actions are still refused
  r := public.review_qr_claim(gen_random_uuid(), 'reject_quietly');
  assert r->>'error_code' = 'bad_action', 'bad action: ' || r;

  -- U claims a small pack (granted), then the owner rejects it without blocking
  r := public.claim_qr_payment(u, 'pack_10', 'Starter', 60, 1700, 'QRNB-REF-1', true);
  assert r->>'status' = 'granted', 'U granted: ' || r;
  c := (r->>'claim_id')::uuid;
  select credits into bal from public.profiles where id = u;
  r := public.review_qr_claim(c, 'reject_no_block');
  assert r->>'success' = 'true' and r->>'status' = 'rejected' and (r->>'credits_removed')::int = 60,
    'U reject_no_block: ' || r;
  assert (select credits from public.profiles where id = u) = bal - 60, 'U lost exactly the 60 granted';
  assert (select count(*) from public.credit_transactions
          where user_id = u and type = 'qr_reversal' and amount = -60) = 1, 'U reversal row';
  assert (select not is_blocked and blocked_reason is null from public.profiles where id = u), 'U not blocked';
  assert (select status = 'rejected' and reviewed_at is not null
          from public.qr_payment_claims where id = c), 'U claim rejected';
  assert not exists (select 1 from public.purchases where provider_transaction_id = 'qr_' || c), 'U no purchase';

  -- U can claim again with the right reference; the rejected one stays used
  r := public.claim_qr_payment(u, 'pack_10', 'Starter', 60, 1700, 'QRNB-REF-1', true);
  assert r->>'error_code' = 'duplicate_reference', 'old ref still used: ' || r;
  r := public.claim_qr_payment(u, 'pack_10', 'Starter', 60, 1700, 'QRNB-REF-2', true);
  assert r->>'status' = 'granted', 'U claims again: ' || r;

  -- plain 'reject' still blocks
  r := public.claim_qr_payment(v, 'pack_mini', 'Mini', 15, 500, 'QRNB-REF-3', true);
  assert r->>'status' = 'granted', 'V granted: ' || r;
  cv := (r->>'claim_id')::uuid;
  r := public.review_qr_claim(cv, 'reject');
  assert r->>'status' = 'rejected', 'V reject: ' || r;
  assert (select is_blocked and blocked_reason = 'QR payment not received'
          from public.profiles where id = v), 'V blocked';
end $$;

select 'ALL REJECT-NO-BLOCK ASSERTS PASSED' as ok;
rollback;

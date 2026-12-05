-- HelaVoice — PayHere (LKR card) purchases (December 2026)
-- Idempotent. Widens purchases.provider so /api/payhere/notify can record
-- live PayHere payments (currency 'lkr', amount_cents = rupee cents).
-- Live constraint read 2026-12-05: CHECK (provider IN ('stripe','apple_iap')).
-- Needed before NEXT_PUBLIC_PAYHERE_MODE=live; sandbox never writes purchases.
alter table public.purchases drop constraint if exists purchases_provider_check;
alter table public.purchases add constraint purchases_provider_check
  check (provider in ('stripe', 'apple_iap', 'payhere'));

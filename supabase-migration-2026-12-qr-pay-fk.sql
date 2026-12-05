-- HelaVoice — QR claims follow their user on account deletion (December 2026)
-- Idempotent. qr_payment_claims.user_id had no ON DELETE, so deleting a user with a
-- claim (auth.admin.deleteUser → profiles cascade) failed. Live name read 2026-12-06:
--   qr_payment_claims_user_id_fkey  FOREIGN KEY (user_id) REFERENCES profiles(id)
alter table public.qr_payment_claims drop constraint if exists qr_payment_claims_user_id_fkey;
alter table public.qr_payment_claims add constraint qr_payment_claims_user_id_fkey
  foreign key (user_id) references public.profiles(id) on delete cascade;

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

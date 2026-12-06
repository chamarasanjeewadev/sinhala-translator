-- Self-check for the Telegram 24h grant cap (supabase-migration-2026-12-telegram-grant-cap.sql
-- and refund_credit_claim's p_cap), run against the live DB with the e2e test user. The block
-- always ends by raising, so everything it did rolls back: a pass is the error
-- "ALL PASS (rolled back)". Parallel calls are not covered here: the advisory lock guards those.
-- Run: npx -y supabase@latest db query --yes --remote=qzdoglwptecyjphnfsch -f supabase-test-telegram-grant-cap.sql
do $$
declare
  v_user uuid;
  v_before integer;
  v_used integer;
  v_claim uuid;
  r jsonb;
begin
  select id, credits into v_user, v_before from public.profiles where email like 'hi+e2e-user%' limit 1;
  if v_user is null then raise exception 'FAIL: e2e user not found'; end if;
  select coalesce(sum(amount), 0) into v_used from public.credit_transactions
  where type = 'admin_grant' and description like 'Admin grant (Telegram)%' and created_at > now() - interval '24 hours';

  -- 1. A grant inside the cap goes through.
  r := public.telegram_grant_credits(v_user, 5, 'Admin grant (Telegram): self-check', v_used + 5);
  if r ->> 'success' is distinct from 'true' or (r ->> 'new_balance')::integer is distinct from v_before + 5 then
    raise exception 'FAIL 1: %', r;
  end if;

  -- 2. It now counts: one more credit is over the same cap.
  begin
    r := public.telegram_grant_credits(v_user, 1, 'Admin grant (Telegram): self-check', v_used + 5);
    raise exception 'FAIL 2: over-cap grant returned %', r;
  exception when others then
    if sqlerrm not like 'Refused:%cap%' then raise; end if;
  end;

  -- 3. A grant without the Telegram prefix (it would escape the count) or without a cap is refused.
  begin
    r := public.telegram_grant_credits(v_user, 1, 'self-check', v_used + 100);
    raise exception 'FAIL 3 prefix: %', r;
  exception when others then
    if sqlerrm not like '%must start with%' then raise; end if;
  end;
  begin
    r := public.telegram_grant_credits(v_user, 1, 'Admin grant (Telegram): self-check', null);
    raise exception 'FAIL 3 cap: %', r;
  exception when others then
    if sqlerrm not like '%needs a cap%' then raise; end if;
  end;
  if (select credits from public.profiles where id = v_user) is distinct from v_before + 5 then raise exception 'FAIL 3 balance'; end if;

  -- 4. A capped claim refund counts toward the same cap; over it, the claim stays open.
  insert into public.credit_claims (user_id, message) values (v_user, 'self-check') returning id into v_claim;
  r := public.refund_credit_claim(v_claim, 3, 'Admin grant (Telegram): Claim ' || v_claim, v_used + 8);
  if r ->> 'granted' is distinct from '3' then raise exception 'FAIL 4 within cap: %', r; end if;
  insert into public.credit_claims (user_id, message) values (v_user, 'self-check') returning id into v_claim;
  begin
    r := public.refund_credit_claim(v_claim, 1, 'Admin grant (Telegram): Claim ' || v_claim, v_used + 8);
    raise exception 'FAIL 4 over cap: %', r;
  exception when others then
    if sqlerrm not like 'Refused:%cap%' then raise; end if;
  end;
  if (select status from public.credit_claims where id = v_claim) is distinct from 'open' then raise exception 'FAIL 4 status'; end if;

  -- 5. A capped refund without the Telegram prefix is refused.
  begin
    r := public.refund_credit_claim(v_claim, 1, 'Claim ' || v_claim, v_used + 100);
    raise exception 'FAIL 5: %', r;
  exception when others then
    if sqlerrm not like '%must start with%' then raise; end if;
  end;
  if (select credits from public.profiles where id = v_user) is distinct from v_before + 8 then raise exception 'FAIL 5 balance'; end if;

  -- 6. The admin website's refund (no cap) is not limited by the Telegram cap.
  r := public.refund_credit_claim(v_claim, 1, 'Claim ' || v_claim);
  if r ->> 'granted' is distinct from '1' or (r ->> 'new_balance')::integer is distinct from v_before + 9 then
    raise exception 'FAIL 6: %', r;
  end if;

  raise exception 'ALL PASS (rolled back)';
end;
$$;

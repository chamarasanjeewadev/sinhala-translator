-- Self-check for refund_credit_claim (supabase-migration-2026-12-refund-credit-claim.sql),
-- run against the live DB with the e2e test user. The block always ends by raising, so
-- everything it did rolls back: a pass is the error "ALL PASS (rolled back)".
-- Run: npx -y supabase@latest db query --yes --remote=qzdoglwptecyjphnfsch -f supabase-test-refund-credit-claim.sql
do $$
declare
  v_user uuid;
  v_before integer;
  v_claim uuid;
  v_first uuid;
  r jsonb;
  v_n integer;
begin
  select id, credits into v_user, v_before from public.profiles where email like 'hi+e2e-user%' limit 1;
  if v_user is null then raise exception 'FAIL: e2e user not found'; end if;

  -- 1. An open claim: one grant with the caller's description, claim marked refunded.
  insert into public.credit_claims (user_id, message) values (v_user, 'self-check') returning id into v_claim;
  v_first := v_claim;
  r := public.refund_credit_claim(v_claim, 6, 'Claim ' || v_claim || ': self-check');
  if r ->> 'granted' is distinct from '6' or (r ->> 'new_balance')::integer is distinct from v_before + 6 then
    raise exception 'FAIL 1 result: %', r;
  end if;
  if (select status from public.credit_claims where id = v_claim) is distinct from 'refunded' then raise exception 'FAIL 1 status'; end if;
  select count(*) into v_n from public.credit_transactions
  where user_id = v_user and type = 'admin_grant' and description = 'Claim ' || v_claim || ': self-check';
  if v_n is distinct from 1 then raise exception 'FAIL 1 grant rows: %', v_n; end if;

  -- 2. Refunding it again is refused and grants nothing.
  begin
    r := public.refund_credit_claim(v_first, 6, 'again');
    raise exception 'FAIL 2: second refund returned %', r;
  exception when others then
    if sqlerrm not like 'claim_not_open%' then raise; end if;
  end;
  if (select credits from public.profiles where id = v_user) is distinct from v_before + 6 then raise exception 'FAIL 2 balance'; end if;

  -- 3. An earlier grant naming the claim, in other wording and case, counts as its refund.
  insert into public.credit_claims (user_id, message) values (v_user, 'self-check') returning id into v_claim;
  perform public.admin_grant_credits(v_user, 3, 'manual refund ' || upper(v_claim::text));
  r := public.refund_credit_claim(v_claim, 6, 'Claim ' || v_claim);
  if r ->> 'already_granted' is distinct from '3' then raise exception 'FAIL 3 result: %', r; end if;
  if (select status from public.credit_claims where id = v_claim) is distinct from 'refunded' then raise exception 'FAIL 3 status'; end if;
  if (select credits from public.profiles where id = v_user) is distinct from v_before + 9 then raise exception 'FAIL 3 balance'; end if;

  -- 4. A rejected claim and an unknown id are refused.
  insert into public.credit_claims (user_id, message, status) values (v_user, 'self-check', 'rejected') returning id into v_claim;
  begin
    r := public.refund_credit_claim(v_claim, 6, 'x');
    raise exception 'FAIL 4 rejected: %', r;
  exception when others then
    if sqlerrm not like 'claim_not_open%' then raise; end if;
  end;
  begin
    r := public.refund_credit_claim(gen_random_uuid(), 6, 'x');
    raise exception 'FAIL 4 unknown: %', r;
  exception when others then
    if sqlerrm <> 'claim_not_found' then raise; end if;
  end;

  -- 5. A bad amount is refused and the claim stays open.
  insert into public.credit_claims (user_id, message) values (v_user, 'self-check') returning id into v_claim;
  begin
    r := public.refund_credit_claim(v_claim, 0, 'x');
    raise exception 'FAIL 5: zero amount returned %', r;
  exception when others then
    if sqlerrm not like 'Amount%' then raise; end if;
  end;
  if (select status from public.credit_claims where id = v_claim) is distinct from 'open' then raise exception 'FAIL 5 status'; end if;

  -- 6. A reason that does not name the claim is refused (the grant would be untraceable).
  begin
    r := public.refund_credit_claim(v_claim, 6, 'no id here');
    raise exception 'FAIL 6: returned %', r;
  exception when others then
    if sqlerrm not like '%must name the claim%' then raise; end if;
  end;
  if (select status from public.credit_claims where id = v_claim) is distinct from 'open' then raise exception 'FAIL 6 status'; end if;
  if (select credits from public.profiles where id = v_user) is distinct from v_before + 9 then raise exception 'FAIL 6 balance'; end if;

  raise exception 'ALL PASS (rolled back)';
end;
$$;

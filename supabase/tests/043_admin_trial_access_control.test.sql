-- Runs against the full migration chain (through 047). Since 047 there is no automatic Trial;
-- the "standard" account below is given a legacy (pre-047) 12-hour window explicitly.
begin;

set local role postgres;
create extension if not exists pgtap with schema extensions;
select plan(30);

create function pg_temp.confirm_bog(
  p_user uuid,
  p_payment text,
  p_merchant text,
  p_amount numeric,
  p_slots integer
)
returns void
language plpgsql
as $confirm$
declare
  v_result jsonb;
  v_amount text := pg_catalog.to_char(p_amount, 'FM999990.00');
begin
  -- Since 033/034 a pending BOG row may only be written on the checkout path (as in 033's test).
  perform pg_catalog.set_config('cityroute.bog_payment_create', 'on', true);
  insert into public.payment_transactions (
    user_id, provider, payment_id, merchant_payment_id, amount, currency, status, metadata
  )
  values (
    p_user, 'bog', p_payment, p_merchant, p_amount, 'GEL', 'pending',
    pg_catalog.jsonb_build_object('provider', 'bog', 'device_slots', p_slots, 'package_price', p_amount)
  );
  perform pg_catalog.set_config('cityroute.bog_payment_create', 'off', true);
  perform pg_catalog.set_config('request.jwt.claim.role', 'cityroute_bog_confirmer', true);
  perform pg_catalog.set_config('request.jwt.claims', '{"role":"cityroute_bog_confirmer"}', true);
  v_result := public.update_bog_payment_status(
    p_payment, 'success', p_payment || '-bank',
    pg_catalog.jsonb_build_object(
      'bank_status', 'completed', 'bank_amount', v_amount,
      'bank_currency', 'GEL', 'bank_external_order_id', p_merchant
    )
  );
  perform pg_catalog.set_config('request.jwt.claim.role', '', true);
  perform pg_catalog.set_config('request.jwt.claims', '{}', true);
  if v_result->>'status' is distinct from 'success' or v_result->>'success' is distinct from 'true' then
    raise exception 'BOG activation failed for %: %', p_payment, v_result;
  end if;
end
$confirm$;

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values (
  '00000000-0000-0000-0000-000000043001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'trial-access-043@example.test', '',
  pg_catalog.now(), '{}'::jsonb, '{}'::jsonb, pg_catalog.now(), pg_catalog.now()
),
(
  '00000000-0000-0000-0000-000000043002',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'trial-access-043-paid@example.test', '',
  pg_catalog.now(), '{}'::jsonb, '{}'::jsonb, pg_catalog.now(), pg_catalog.now()
),
(
  '00000000-0000-0000-0000-000000043003',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'trial-access-043-admin@example.test', '',
  pg_catalog.now(), '{}'::jsonb, '{}'::jsonb, pg_catalog.now(), pg_catalog.now()
)
on conflict (id) do nothing;

-- The sign-up trigger already created 'trial' profiles; set the fixture state directly
-- (protect_trial_lifecycle only allows creating 'trial' profiles).
alter table public.profiles disable trigger profiles_protect_trial_birth;
alter table public.profiles disable trigger profiles_protect_trial_lifecycle;

insert into public.profiles (
  id, full_name, trial_started_at, subscription_status,
  subscription_expires_at, subscription_plan
)
values (
  '00000000-0000-0000-0000-000000043001',
  '',
  pg_catalog.now(),
  'trial',
  pg_catalog.now() + interval '12 hours',
  null
),
(
  '00000000-0000-0000-0000-000000043002',
  '',
  pg_catalog.now(),
  'trial',
  pg_catalog.now() + interval '12 hours',
  null
),
(
  '00000000-0000-0000-0000-000000043003',
  'Trial admin',
  pg_catalog.now(),
  'active',
  null,
  null
)
on conflict (id) do update
  set full_name = excluded.full_name,
      trial_started_at = excluded.trial_started_at,
      subscription_status = excluded.subscription_status,
      subscription_expires_at = excluded.subscription_expires_at,
      subscription_plan = excluded.subscription_plan;

alter table public.profiles enable trigger profiles_protect_trial_birth;
alter table public.profiles enable trigger profiles_protect_trial_lifecycle;

select pg_temp.confirm_bog(
  '00000000-0000-0000-0000-000000043002',
  'trial-access-043-paid',
  'merchant-trial-access-043-paid',
  199,  -- current 2-device price since migration 041
  2
);

insert into auth.sessions (id, user_id, created_at, updated_at, not_after)
values (
  '00000000-0000-0000-0000-000000043022',
  '00000000-0000-0000-0000-000000043002',
  pg_catalog.now(), pg_catalog.now(), null
);

insert into public.profile_active_sessions (
  profile_id, session_id, session_created_at, activated_at, updated_at, device_fingerprint
)
values (
  '00000000-0000-0000-0000-000000043002',
  '00000000-0000-0000-0000-000000043022',
  pg_catalog.now(), pg_catalog.now(), pg_catalog.now(), 'trial-access-043-paid-device'
);

insert into auth.sessions (id, user_id, created_at, updated_at, not_after)
values (
  '00000000-0000-0000-0000-000000043021',
  '00000000-0000-0000-0000-000000043001',
  pg_catalog.now(), pg_catalog.now(), null
);

insert into public.profile_active_sessions (
  profile_id, session_id, session_created_at, activated_at, updated_at, device_fingerprint
)
values (
  '00000000-0000-0000-0000-000000043001',
  '00000000-0000-0000-0000-000000043021',
  pg_catalog.now(), pg_catalog.now(), pg_catalog.now(), 'trial-standard-043-device'
);

insert into public.support_admins (user_id, note)
values ('00000000-0000-0000-0000-000000043003', 'Trial admin test')
on conflict (user_id) do nothing;

insert into auth.sessions (id, user_id, created_at, updated_at, not_after)
values (
  '00000000-0000-0000-0000-000000043023',
  '00000000-0000-0000-0000-000000043003',
  pg_catalog.now(), pg_catalog.now(), null
);

insert into public.profile_active_sessions (
  profile_id, session_id, session_created_at, activated_at, updated_at, device_fingerprint
)
values (
  '00000000-0000-0000-0000-000000043003',
  '00000000-0000-0000-0000-000000043023',
  pg_catalog.now(), pg_catalog.now(), pg_catalog.now(), 'trial-admin-043-device'
);

-- Simulate an automatic 12-hour window created before migration 047 (the sign-up trigger
-- no longer creates one, so the profile insert above was a no-op for this account).
alter table public.profiles disable trigger profiles_protect_trial_lifecycle;
update public.profiles
set subscription_expires_at = pg_catalog.now() + interval '12 hours'
where id = '00000000-0000-0000-0000-000000043001';
alter table public.profiles enable trigger profiles_protect_trial_lifecycle;

select ok(
  to_regclass('public.trial_access_permissions') is not null,
  'the explicit Trial permission table exists'
);

select ok(
  (
    select relrowsecurity and relforcerowsecurity
    from pg_catalog.pg_class
    where oid = 'public.trial_access_permissions'::regclass
  ),
  'Trial permissions use forced row-level security'
);

select ok(
  not has_table_privilege(
    'anon',
    'public.trial_access_permissions',
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
  )
  and not has_table_privilege(
    'authenticated',
    'public.trial_access_permissions',
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
  )
  and not has_table_privilege(
    'service_role',
    'public.trial_access_permissions',
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
  ),
  'API roles cannot directly read or write Trial permissions'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.admin_get_trial_access(text)',
    'EXECUTE'
  )
  and not has_function_privilege(
    'anon',
    'public.admin_get_trial_access(text)',
    'EXECUTE'
  )
  and not has_function_privilege(
    'service_role',
    'public.admin_get_trial_access(text)',
    'EXECUTE'
  ),
  'only authenticated callers may invoke the admin lookup RPC'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.admin_set_trial_access(text,boolean,integer)',
    'EXECUTE'
  )
  and not has_function_privilege(
    'anon',
    'public.admin_set_trial_access(text,boolean,integer)',
    'EXECUTE'
  )
  and not has_function_privilege(
    'service_role',
    'public.admin_set_trial_access(text,boolean,integer)',
    'EXECUTE'
  ),
  'only authenticated callers may invoke the admin mutation RPC'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.admin_list_active_trial_users(text)',
    'EXECUTE'
  )
  and not has_function_privilege(
    'anon',
    'public.admin_list_active_trial_users(text)',
    'EXECUTE'
  )
  and not has_function_privilege(
    'service_role',
    'public.admin_list_active_trial_users(text)',
    'EXECUTE'
  ),
  'only authenticated callers may list active Trial users'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.profile_has_current_trial_access(uuid)',
    'EXECUTE'
  )
  and not has_function_privilege(
    'authenticated',
    'public.profile_has_current_trial_access(uuid)',
    'EXECUTE'
  ),
  'users cannot query Trial grants for arbitrary profile ids'
);

select ok(
  to_regprocedure('public.guard_exam_session_trial_access()') is not null
  and exists (
    select 1
    from pg_catalog.pg_trigger
    where tgrelid = 'public.exam_sessions'::regclass
      and tgname = 'exam_sessions_trial_access_guard'
      and not tgisinternal
  ),
  'exam-session writes are guarded by the Trial permission trigger'
);

select is(
  public.profile_has_current_trial_access('00000000-0000-0000-0000-000000043001'::uuid),
  true,
  'a legacy 12-hour window without an admin override keeps running until it ends'
);

select throws_ok(
  $$
    insert into public.exam_sessions (user_id, device_id, route_slug)
    values ('00000000-0000-0000-0000-000000043001', 'trial-device-043', 'r1')
  $$,
  '42501',
  'Starting an exam requires an active Admin Trial or Premium',
  'a legacy 12-hour window cannot start an exam session (only an Admin Trial can)'
);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000043001","session_id":"00000000-0000-0000-0000-000000043021","role":"authenticated"}',
  true
);
select is(
  public.get_current_account_entitlement()->>'entitlement',
  'trial',
  'the standard Trial entitlement remains active without an admin override'
);
select is(
  (public.get_current_account_entitlement()->>'trial_expires_at')::timestamptz,
  (select subscription_expires_at from public.profiles
   where id = '00000000-0000-0000-0000-000000043001'),
  'the standard Trial entitlement keeps the profile 12-hour expiry'
);
reset role;
set local role postgres;

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000043003","session_id":"00000000-0000-0000-0000-000000043023","role":"authenticated"}',
  true
);

select is(
  (select count(*)::integer
   from public.admin_list_active_trial_users()
   where profile_id = '00000000-0000-0000-0000-000000043001'),
  1,
  'the admin list includes active standard Trial users'
);

select is(
  public.admin_set_trial_access('trial-access-043@example.test', false)->>'trial_status',
  'LOCKED',
  'the email RPC can revoke a standard Trial for only the selected account'
);

reset role;
set local role postgres;

select ok(
  not public.profile_has_current_trial_access('00000000-0000-0000-0000-000000043001'::uuid),
  'revoking one account does not leave its standard Trial active'
);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000043003","session_id":"00000000-0000-0000-0000-000000043023","role":"authenticated"}',
  true
);
select public.admin_set_trial_access('trial-access-043@example.test', true, 1);

reset role;
set local role postgres;

select ok(
  public.profile_has_current_trial_access('00000000-0000-0000-0000-000000043001'::uuid),
  'an unexpired permission grants Trial access'
);

insert into public.exam_sessions (user_id, device_id, route_slug)
values ('00000000-0000-0000-0000-000000043001', 'trial-device-043', 'r1');

update public.trial_access_permissions
set granted_at = pg_catalog.now() - interval '2 days',
    expires_at = pg_catalog.now() - interval '1 day'
where profile_id = '00000000-0000-0000-0000-000000043001';

select ok(
  not public.profile_has_current_trial_access('00000000-0000-0000-0000-000000043001'::uuid),
  'expired permissions automatically lock Trial access'
);

update public.trial_access_permissions
set granted_at = pg_catalog.now(),
    expires_at = pg_catalog.now() + interval '1 day'
where profile_id = '00000000-0000-0000-0000-000000043001';

update public.trial_access_permissions
set revoked_at = pg_catalog.now(),
    revoked_by = '00000000-0000-0000-0000-000000043001'
where profile_id = '00000000-0000-0000-0000-000000043001';

select throws_ok(
  $$
    update public.exam_sessions
    set elapsed_ms = 1
    where user_id = '00000000-0000-0000-0000-000000043001'
  $$,
  '42501',
  'Trial access is locked or expired',
  'revoking a permission immediately blocks active Trial session writes'
);

select lives_ok(
  $$
    update public.exam_sessions
    set status = 'abandoned'
    where user_id = '00000000-0000-0000-0000-000000043001'
  $$,
  'revoked users can still abandon the now-inaccessible session'
);

insert into public.trial_access_permissions (
  profile_id, granted_by, granted_at, expires_at
)
values (
  '00000000-0000-0000-0000-000000043002',
  '00000000-0000-0000-0000-000000043001',
  pg_catalog.now(),
  pg_catalog.now() + interval '1 day'
);

select is(
  public.profile_has_current_trial_access('00000000-0000-0000-0000-000000043002'::uuid),
  false,
  'a Trial grant does not apply to a Premium profile'
);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000043002","session_id":"00000000-0000-0000-0000-000000043022","role":"authenticated"}',
  true
);

select is(
  public.get_current_account_entitlement()->>'entitlement',
  'paid',
  'a Trial grant does not replace a verified Premium entitlement'
);
select is(
  public.get_current_account_entitlement()->>'payment_status',
  'success',
  'a Trial grant does not alter the Premium payment status'
);
select is(
  (public.get_current_account_entitlement()->>'payment_amount')::numeric,
  199::numeric,
  'a Trial grant does not alter the Premium payment amount'
);
select is(
  public.get_current_account_entitlement()->>'payment_currency',
  'GEL',
  'a Trial grant does not alter the Premium payment currency'
);
select is(
  (public.get_current_account_entitlement()->>'device_limit')::integer,
  2,
  'a Trial grant does not alter the Premium device limit'
);
select is(
  (public.get_current_account_entitlement()->>'access_active')::boolean,
  true,
  'a Trial grant does not block active Premium access'
);
select ok(
  not (public.get_current_account_entitlement() ? 'trial_expires_at'),
  'Premium entitlement response remains unchanged by the Trial grant'
);

reset role;
set local role postgres;
update public.trial_access_permissions
set revoked_at = pg_catalog.now(),
    revoked_by = '00000000-0000-0000-0000-000000043001'
where profile_id = '00000000-0000-0000-0000-000000043002';

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000043002","session_id":"00000000-0000-0000-0000-000000043022","role":"authenticated"}',
  true
);
select is(
  public.get_current_account_entitlement()->>'entitlement',
  'paid',
  'revoking a Trial grant does not deactivate Premium entitlement'
);
select is(
  (public.get_current_account_entitlement()->>'access_active')::boolean,
  true,
  'revoking a Trial grant does not block active Premium access'
);

reset role;
set local role postgres;
select lives_ok(
  $$
    insert into public.exam_sessions (user_id, device_id, route_slug)
    values ('00000000-0000-0000-0000-000000043002', 'premium-device-043', 'r1')
  $$,
  'the Trial exam-session guard does not block Premium users'
);

select * from finish();
rollback;

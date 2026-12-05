-- Runs against the full migration chain (through 047). The sign-up trigger already creates a
-- 'trial' profile for every auth user, so the intended profile states are written explicitly
-- (lifecycle triggers disabled inside this rolled-back transaction).
begin;

set local role postgres;
create extension if not exists pgtap with schema extensions;
select plan(13);
select set_config('request.jwt.claims', '{}', true);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values
(
  '00000000-0000-0000-0000-000000045001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'trial-standard-045@example.test', '',
  pg_catalog.now(), '{}'::jsonb, '{}'::jsonb, pg_catalog.now(), pg_catalog.now()
),
(
  '00000000-0000-0000-0000-000000045002',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'trial-expired-045@example.test', '',
  pg_catalog.now(), '{}'::jsonb, '{}'::jsonb, pg_catalog.now(), pg_catalog.now()
),
(
  '00000000-0000-0000-0000-000000045003',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'trial-cancelled-045@example.test', '',
  pg_catalog.now(), '{}'::jsonb, '{}'::jsonb, pg_catalog.now(), pg_catalog.now()
),
(
  '00000000-0000-0000-0000-000000045004',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'trial-active-premium-045@example.test', '',
  pg_catalog.now(), '{}'::jsonb, '{}'::jsonb, pg_catalog.now(), pg_catalog.now()
),
(
  '00000000-0000-0000-0000-000000045005',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'trial-admin-045@example.test', '',
  pg_catalog.now(), '{}'::jsonb, '{}'::jsonb, pg_catalog.now(), pg_catalog.now()
)
on conflict (id) do nothing;

alter table public.profiles disable trigger profiles_protect_trial_birth;
alter table public.profiles disable trigger profiles_protect_trial_lifecycle;

insert into public.profiles (
  id, full_name, trial_started_at, subscription_status,
  subscription_expires_at, subscription_plan
)
values
(
  '00000000-0000-0000-0000-000000045001',
  'Standard Trial',
  pg_catalog.now(),
  'trial',
  pg_catalog.now() + interval '6 hours',
  null
),
(
  '00000000-0000-0000-0000-000000045002',
  'Expired profile',
  pg_catalog.now() - interval '2 days',
  'expired',
  pg_catalog.now() - interval '1 day',
  null
),
(
  '00000000-0000-0000-0000-000000045003',
  'Cancelled profile',
  pg_catalog.now() - interval '2 days',
  'cancelled',
  pg_catalog.now() - interval '1 day',
  null
),
(
  '00000000-0000-0000-0000-000000045004',
  'Active Premium profile',
  pg_catalog.now(),
  'active',
  pg_catalog.now() + interval '30 days',
  'premium'
),
(
  '00000000-0000-0000-0000-000000045005',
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

insert into public.trial_access_permissions (
  profile_id, granted_by, granted_at, expires_at
)
values
(
  '00000000-0000-0000-0000-000000045002',
  '00000000-0000-0000-0000-000000045005',
  pg_catalog.now(),
  pg_catalog.now() + interval '1 day'
),
(
  '00000000-0000-0000-0000-000000045003',
  '00000000-0000-0000-0000-000000045005',
  pg_catalog.now(),
  pg_catalog.now() + interval '1 day'
),
(
  '00000000-0000-0000-0000-000000045004',
  '00000000-0000-0000-0000-000000045005',
  pg_catalog.now(),
  pg_catalog.now() + interval '1 day'
)
on conflict (profile_id) do nothing;

insert into public.trial_access_permissions (
  profile_id, revoked_by, revoked_at
)
values (
  '00000000-0000-0000-0000-000000045001',
  '00000000-0000-0000-0000-000000045005',
  pg_catalog.now()
)
on conflict (profile_id) do nothing;

select is(
  public.profile_has_current_trial_access('00000000-0000-0000-0000-000000045001'::uuid),
  false,
  'an Admin disable also ends a legacy 12-hour window (no fallback since 047)'
);

select is(
  public.profile_has_current_trial_access('00000000-0000-0000-0000-000000045002'::uuid),
  true,
  'an active Admin Trial grants access to an expired profile'
);

select is(
  public.profile_has_current_trial_access('00000000-0000-0000-0000-000000045003'::uuid),
  true,
  'an active Admin Trial grants access to a cancelled profile'
);

select is(
  public.profile_has_current_trial_access('00000000-0000-0000-0000-000000045004'::uuid),
  false,
  'Admin Trial does not replace an active Premium profile'
);

select is(
  public.get_current_account_entitlement()->>'status',
  'unauthenticated',
  'unauthenticated callers do not receive an entitlement'
);

insert into public.support_admins (user_id, note)
values ('00000000-0000-0000-0000-000000045005', 'Trial alignment test')
on conflict (user_id) do nothing;

insert into auth.sessions (id, user_id, created_at, updated_at, not_after)
values (
  '00000000-0000-0000-0000-000000045055',
  '00000000-0000-0000-0000-000000045005',
  pg_catalog.now(), pg_catalog.now(), null
);

insert into public.profile_active_sessions (
  profile_id, session_id, session_created_at, activated_at, updated_at, device_fingerprint
)
values (
  '00000000-0000-0000-0000-000000045005',
  '00000000-0000-0000-0000-000000045055',
  pg_catalog.now(), pg_catalog.now(), pg_catalog.now(), 'trial-admin-045-device'
);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000045005","session_id":"00000000-0000-0000-0000-000000045055","role":"authenticated"}',
  true
);

select is(
  public.admin_get_trial_access('trial-active-premium-045@example.test')->>'trial_status',
  'LOCKED',
  'the Admin panel does not report Trial ACTIVE for an active Premium account'
);

select throws_ok(
  $$select public.admin_set_trial_access('trial-active-premium-045@example.test', true, 1)$$,
  '22023',
  'Trial access can only be granted to a Trial, expired, or cancelled account',
  'granting Trial cannot change an active Premium account'
);

select is(
  public.admin_set_trial_access('trial-expired-045@example.test', true, 1)->>'trial_status',
  'ACTIVE',
  'Admin can grant access to an expired non-Premium account'
);

select is(
  (
    select count(*)::integer
    from public.admin_list_active_trial_users()
    where profile_id = '00000000-0000-0000-0000-000000045002'
  ),
  1,
  'the active list includes an Admin Trial on an expired profile'
);

reset role;
set local role postgres;

select is(
  (
    select subscription_status
    from public.profiles
    where id = '00000000-0000-0000-0000-000000045002'
  ),
  'expired',
  'granting Trial leaves the target profile status unchanged'
);

select is(
  (
    select subscription_status
    from public.profiles
    where id = '00000000-0000-0000-0000-000000045004'
  ),
  'active',
  'Trial Admin actions leave Premium subscription status unchanged'
);

insert into auth.sessions (id, user_id, created_at, updated_at, not_after)
values (
  '00000000-0000-0000-0000-000000045052',
  '00000000-0000-0000-0000-000000045002',
  pg_catalog.now(), pg_catalog.now(), null
);

insert into public.profile_active_sessions (
  profile_id, session_id, session_created_at, activated_at, updated_at, device_fingerprint
)
values (
  '00000000-0000-0000-0000-000000045002',
  '00000000-0000-0000-0000-000000045052',
  pg_catalog.now(), pg_catalog.now(), pg_catalog.now(), 'trial-expired-045-device'
);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000045002","session_id":"00000000-0000-0000-0000-000000045052","role":"authenticated"}',
  true
);

select is(
  public.get_current_account_entitlement()->>'entitlement',
  'trial',
  'the account entitlement RPC recognizes Admin Trial for an expired profile'
);

select is(
  (public.get_current_account_entitlement()->>'admin_trial')::boolean,
  true,
  'the account entitlement RPC identifies the grant as an Admin Trial'
);

reset role;
set local role postgres;

select * from finish();
rollback;

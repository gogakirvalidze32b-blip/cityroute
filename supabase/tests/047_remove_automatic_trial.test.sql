-- Runs against the full migration chain (through 047).
begin;

set local role postgres;
create extension if not exists pgtap with schema extensions;
select plan(29);
select set_config('request.jwt.claims', '{}', true);

-- Accounts: a new sign-up, a support admin, and a legacy (no payment) active account.
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values
(
  '00000000-0000-0000-0000-000000047001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'new-user-047@example.test', '',
  pg_catalog.now(), '{}'::jsonb, '{"full_name":"New user"}'::jsonb, pg_catalog.now(), pg_catalog.now()
),
(
  '00000000-0000-0000-0000-000000047002',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'admin-047@example.test', '',
  pg_catalog.now(), '{}'::jsonb, '{}'::jsonb, pg_catalog.now(), pg_catalog.now()
),
(
  '00000000-0000-0000-0000-000000047003',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'legacy-active-047@example.test', '',
  pg_catalog.now(), '{}'::jsonb, '{}'::jsonb, pg_catalog.now(), pg_catalog.now()
);

insert into public.support_admins (user_id, note)
values ('00000000-0000-0000-0000-000000047002', 'Migration 047 test')
on conflict (user_id) do nothing;

insert into auth.sessions (id, user_id, created_at, updated_at, not_after)
values
  ('00000000-0000-0000-0000-000000047011', '00000000-0000-0000-0000-000000047001', pg_catalog.now(), pg_catalog.now(), null),
  ('00000000-0000-0000-0000-000000047012', '00000000-0000-0000-0000-000000047002', pg_catalog.now(), pg_catalog.now(), null),
  ('00000000-0000-0000-0000-000000047013', '00000000-0000-0000-0000-000000047003', pg_catalog.now(), pg_catalog.now(), null);

insert into public.profile_active_sessions (
  profile_id, session_id, session_created_at, activated_at, updated_at, device_fingerprint
)
values
  ('00000000-0000-0000-0000-000000047001', '00000000-0000-0000-0000-000000047011', pg_catalog.now(), pg_catalog.now(), pg_catalog.now(), 'new-user-047-device'),
  ('00000000-0000-0000-0000-000000047002', '00000000-0000-0000-0000-000000047012', pg_catalog.now(), pg_catalog.now(), pg_catalog.now(), 'admin-047-device'),
  ('00000000-0000-0000-0000-000000047003', '00000000-0000-0000-0000-000000047013', pg_catalog.now(), pg_catalog.now(), pg_catalog.now(), 'legacy-active-047-device');

-- The legacy active account (status 'active', no payment) stands in for Premium-side behavior.
alter table public.profiles disable trigger profiles_protect_trial_lifecycle;
update public.profiles
set subscription_status = 'active', subscription_expires_at = null, subscription_plan = 'premium'
where id = '00000000-0000-0000-0000-000000047003';
alter table public.profiles enable trigger profiles_protect_trial_lifecycle;

-- 1. No automatic Trial -------------------------------------------------------------------

select is(
  (select subscription_status from public.profiles where id = '00000000-0000-0000-0000-000000047001'),
  'trial',
  'a new account is still created with status trial (so an Admin can grant Trial later)'
);
select is(
  (select subscription_expires_at from public.profiles where id = '00000000-0000-0000-0000-000000047001'),
  null,
  'a new account gets no automatic 12-hour Trial expiry'
);
select is(
  public.profile_has_current_trial_access('00000000-0000-0000-0000-000000047001'::uuid),
  false,
  'a new account has no Trial access'
);

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000047001","session_id":"00000000-0000-0000-0000-000000047011","role":"authenticated"}', true);

select is(public.get_current_account_entitlement()->>'entitlement', 'inactive',
  'a new account entitlement is inactive');
select is((public.get_current_account_entitlement()->>'access_active')::boolean, false,
  'a new account has no route access');
select is((public.get_current_account_entitlement()->>'exam_start_allowed')::boolean, false,
  'a new account may not start an exam');

select throws_ok(
  $$select public.admin_set_trial_access('new-user-047@example.test', true, 7)$$,
  '42501',
  'Only an active support admin may manage Trial access',
  'a user cannot grant Trial to themselves through the Admin RPC'
);
select throws_ok(
  $$insert into public.trial_access_permissions (profile_id, granted_by, granted_at, expires_at)
    values ('00000000-0000-0000-0000-000000047001', '00000000-0000-0000-0000-000000047001', pg_catalog.now(), pg_catalog.now() + interval '7 days')$$,
  '42501',
  null,
  'a user cannot write a Trial grant directly'
);

reset role;
set local role postgres;

select throws_ok(
  $$insert into public.exam_sessions (user_id, device_id, route_slug)
    values ('00000000-0000-0000-0000-000000047001', 'new-user-047-device', 'route-1')$$,
  '42501',
  'Starting an exam requires an active Admin Trial or Premium',
  'a new account cannot start an exam session'
);

-- 2. Admin grant, extend, disable ----------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000047002","session_id":"00000000-0000-0000-0000-000000047012","role":"authenticated"}', true);

select is(public.admin_get_trial_access('new-user-047@example.test')->>'trial_status', 'LOCKED',
  'Admin lookup shows a never-granted account as LOCKED');
select is(public.admin_set_trial_access('new-user-047@example.test', true, 1)->>'trial_status', 'ACTIVE',
  'an Admin grant activates Trial');
select is((public.admin_get_trial_access('new-user-047@example.test')->>'admin_trial')::boolean, true,
  'Admin lookup marks the grant as an Admin Trial');

reset role;
set local role postgres;
select set_config('test.first_expiry',
  (select expires_at::text from public.trial_access_permissions where profile_id = '00000000-0000-0000-0000-000000047001'), true);

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000047002","session_id":"00000000-0000-0000-0000-000000047012","role":"authenticated"}', true);
select public.admin_set_trial_access('new-user-047@example.test', true, 3);

reset role;
set local role postgres;
select is(
  (select expires_at from public.trial_access_permissions where profile_id = '00000000-0000-0000-0000-000000047001'),
  current_setting('test.first_expiry')::timestamptz + interval '3 days',
  'granting again while active extends from the current end'
);

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000047001","session_id":"00000000-0000-0000-0000-000000047011","role":"authenticated"}', true);
select is(public.get_current_account_entitlement()->>'entitlement', 'trial',
  'the granted account has a Trial entitlement');
select is((public.get_current_account_entitlement()->>'exam_start_allowed')::boolean, true,
  'an Admin Trial may start an exam');

reset role;
set local role postgres;

select lives_ok(
  $$insert into public.exam_sessions (user_id, device_id, route_slug)
    values ('00000000-0000-0000-0000-000000047001', 'new-user-047-device', 'route-1')$$,
  'an Admin Trial can start an exam session'
);

-- Natural expiry during an exam: bounded finish.
update public.trial_access_permissions
set granted_at = pg_catalog.now() - interval '2 days',
    expires_at = pg_catalog.now() - interval '1 minute'
where profile_id = '00000000-0000-0000-0000-000000047001';

select lives_ok(
  $$update public.exam_sessions set elapsed_ms = 1000 where user_id = '00000000-0000-0000-0000-000000047001'$$,
  'an exam started under Trial may still be saved shortly after a natural expiry'
);

update public.exam_sessions
set started_at = pg_catalog.now() - interval '3 hours'
where user_id = '00000000-0000-0000-0000-000000047001';

select throws_ok(
  $$update public.exam_sessions set elapsed_ms = 2000 where user_id = '00000000-0000-0000-0000-000000047001'$$,
  '42501',
  'Trial access is locked or expired',
  'the finish window after a natural expiry is bounded (2 hours from start)'
);

-- Admin disable really closes access. (Test setup: reset the start time; the guard itself
-- correctly refuses this update, so it is switched off for this one statement.)
alter table public.exam_sessions disable trigger exam_sessions_trial_access_guard;
update public.exam_sessions
set started_at = pg_catalog.now()
where user_id = '00000000-0000-0000-0000-000000047001';
alter table public.exam_sessions enable trigger exam_sessions_trial_access_guard;

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000047002","session_id":"00000000-0000-0000-0000-000000047012","role":"authenticated"}', true);
select public.admin_set_trial_access('new-user-047@example.test', true, 1);
select is(public.admin_set_trial_access('new-user-047@example.test', false)->>'trial_status', 'LOCKED',
  'the Admin disable button reports LOCKED');

reset role;
set local role postgres;
select is(
  public.profile_has_current_trial_access('00000000-0000-0000-0000-000000047001'::uuid),
  false,
  'Admin disable removes Trial access'
);
select throws_ok(
  $$update public.exam_sessions set elapsed_ms = 3000 where user_id = '00000000-0000-0000-0000-000000047001'$$,
  '42501',
  'Trial access is locked or expired',
  'Admin disable blocks saving a running exam at once'
);

-- 3. Termination and account deletion ----------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000047002","session_id":"00000000-0000-0000-0000-000000047012","role":"authenticated"}', true);
select public.admin_set_trial_access('new-user-047@example.test', true, 1);
select is(
  public.admin_terminate_trial_access('new-user-047@example.test', 'Test termination 047')->>'trial_status',
  'TERMINATED',
  'Admin termination still works'
);

reset role;
set local role postgres;
select is(
  public.profile_has_current_trial_access('00000000-0000-0000-0000-000000047001'::uuid),
  false,
  'termination removes Trial access'
);

select lives_ok(
  $$delete from auth.users where id = '00000000-0000-0000-0000-000000047001'$$,
  'a terminated account can be deleted'
);
select is(
  (select count(*)::integer from public.trial_access_termination_audit
   where profile_id is null and reason = 'Test termination 047'),
  1,
  'the termination audit row is kept after the account is deleted'
);

select lives_ok(
  $$delete from auth.users where id = '00000000-0000-0000-0000-000000047002'$$,
  'an admin account that granted / terminated Trial can be deleted'
);
select is(
  (select count(*)::integer from public.trial_access_termination_audit
   where performed_by is null and reason = 'Test termination 047'),
  1,
  'the audit row keeps its history after the admin account is deleted'
);

-- 4. Premium / legacy unaffected ----------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000047003","session_id":"00000000-0000-0000-0000-000000047013","role":"authenticated"}', true);
select is((public.get_current_account_entitlement()->>'exam_start_allowed')::boolean, true,
  'an active (non-Trial) account may start an exam');

reset role;
set local role postgres;
select lives_ok(
  $$insert into public.exam_sessions (user_id, device_id, route_slug)
    values ('00000000-0000-0000-0000-000000047003', 'legacy-active-047-device', 'route-1')$$,
  'the Trial exam-session guard does not block active accounts'
);

select * from finish();
rollback;

-- Runs against the full migration chain (through 047). Since 047 there is no automatic Trial:
-- the target holds an active Admin Trial, the other account a legacy (pre-047) 12-hour window.
begin;

set local role postgres;
create extension if not exists pgtap with schema extensions;
select plan(19);
select set_config('request.jwt.claims', '{}', true);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values
(
  '00000000-0000-0000-0000-000000046001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'target-046@example.test', '',
  pg_catalog.now(), '{}'::jsonb, '{}'::jsonb, pg_catalog.now(), pg_catalog.now()
),
(
  '00000000-0000-0000-0000-000000046002',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'admin-046@example.test', '',
  pg_catalog.now(), '{}'::jsonb, '{}'::jsonb, pg_catalog.now(), pg_catalog.now()
),
(
  '00000000-0000-0000-0000-000000046003',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'other-trial-046@example.test', '',
  pg_catalog.now(), '{}'::jsonb, '{}'::jsonb, pg_catalog.now(), pg_catalog.now()
)
on conflict (id) do nothing;

insert into public.profiles (
  id, full_name, trial_started_at, subscription_status,
  subscription_expires_at, subscription_plan
)
values
(
  '00000000-0000-0000-0000-000000046001',
  'Trial termination target',
  pg_catalog.now() - interval '1 hour',
  'trial',
  pg_catalog.now() + interval '11 hours',
  null
),
(
  '00000000-0000-0000-0000-000000046002',
  'Trial admin',
  pg_catalog.now(),
  'trial',
  pg_catalog.now() + interval '12 hours',
  null
),
(
  '00000000-0000-0000-0000-000000046003',
  'Unaffected standard Trial',
  pg_catalog.now(),
  'trial',
  pg_catalog.now() + interval '12 hours',
  null
)
on conflict (id) do nothing;

update public.profiles
set subscription_plan = 'premium'
where id = '00000000-0000-0000-0000-000000046001';

insert into public.support_admins (user_id, note)
values ('00000000-0000-0000-0000-000000046002', 'Trial termination test')
on conflict (user_id) do nothing;

insert into auth.sessions (id, user_id, created_at, updated_at, not_after)
values (
  '00000000-0000-0000-0000-000000046055',
  '00000000-0000-0000-0000-000000046002',
  pg_catalog.now(), pg_catalog.now(), null
);

insert into public.profile_active_sessions (
  profile_id, session_id, session_created_at, activated_at, updated_at, device_fingerprint
)
values (
  '00000000-0000-0000-0000-000000046002',
  '00000000-0000-0000-0000-000000046055',
  pg_catalog.now(), pg_catalog.now(), pg_catalog.now(), 'trial-admin-046-device'
);

insert into public.trial_access_permissions (
  profile_id, granted_by, granted_at, expires_at, revoked_by, revoked_at
)
values (
  '00000000-0000-0000-0000-000000046001',
  '00000000-0000-0000-0000-000000046002',
  pg_catalog.now() - interval '1 hour',
  pg_catalog.now() + interval '23 hours',
  null,
  null
)
on conflict (profile_id) do nothing;

-- Legacy (pre-047) 12-hour window for the unaffected account.
alter table public.profiles disable trigger profiles_protect_trial_lifecycle;
update public.profiles
set subscription_expires_at = pg_catalog.now() + interval '12 hours'
where id = '00000000-0000-0000-0000-000000046003';
alter table public.profiles enable trigger profiles_protect_trial_lifecycle;

insert into public.exam_sessions (user_id, device_id, route_slug)
values (
  '00000000-0000-0000-0000-000000046001',
  'trial-termination-device',
  'route-1'
);

select is(
  public.profile_has_current_trial_access('00000000-0000-0000-0000-000000046001'::uuid),
  true,
  'the target has Admin Trial access before termination'
);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000046002","session_id":"00000000-0000-0000-0000-000000046055","role":"authenticated"}',
  true
);

select set_config(
  'test.termination_response',
  public.admin_terminate_trial_access(
    'target-046@example.test',
    'Requested by the account owner'
  )::text,
  true
);

select is(
  current_setting('test.termination_response')::jsonb->>'trial_status',
  'TERMINATED',
  'admin termination returns the database TERMINATED state'
);

select isnt(
  current_setting('test.termination_response')::jsonb->>'audit_id',
  null,
  'admin termination returns its audit id'
);

reset role;
set local role postgres;

select is(
  public.profile_has_current_trial_access('00000000-0000-0000-0000-000000046001'::uuid),
  false,
  'termination blocks both ordinary and Admin Trial access'
);

select is(
  public.admin_get_trial_access('target-046@example.test')->>'trial_status',
  'TERMINATED',
  'Admin lookup reports the persisted termination'
);

select is(
  (
    select count(*)::integer
    from public.admin_list_active_trial_users()
    where profile_id = '00000000-0000-0000-0000-000000046001'
  ),
  0,
  'terminated accounts are removed from the active Trial list'
);

select throws_ok(
  $$update public.exam_sessions set status = 'paused' where user_id = '00000000-0000-0000-0000-000000046001'$$,
  '42501',
  'Trial access is locked or expired',
  'termination blocks updates to an already active exam session'
);

select throws_ok(
  $$insert into public.exam_sessions (user_id, device_id, route_slug) values ('00000000-0000-0000-0000-000000046001', 'new-trial-device', 'route-1')$$,
  '42501',
  'Starting an exam requires an active Admin Trial or Premium',
  'termination blocks new exam sessions'
);

select is(
  (
    select revoked_at is not null and revoked_by is not null
    from public.trial_access_permissions
    where profile_id = '00000000-0000-0000-0000-000000046001'
  ),
  true,
  'termination also revokes an existing Admin Trial override'
);

select is(
  (
    select subscription_status
    from public.profiles
    where id = '00000000-0000-0000-0000-000000046001'
  ),
  'trial',
  'termination leaves profile subscription status unchanged'
);

select is(
  (
    select subscription_plan
    from public.profiles
    where id = '00000000-0000-0000-0000-000000046001'
  ),
  'premium',
  'termination leaves the profile plan field unchanged'
);

select is(
  (
    select subscription_payment_id
    from public.profiles
    where id = '00000000-0000-0000-0000-000000046001'
  ),
  null,
  'termination leaves the payment reference unchanged'
);

select is(
  (
    select count(*)::integer
    from public.trial_access_termination_audit
    where profile_id = '00000000-0000-0000-0000-000000046001'
      and action = 'terminated'
      and performed_by = '00000000-0000-0000-0000-000000046002'
      and reason = 'Requested by the account owner'
  ),
  1,
  'the audit records target, action, admin and reason'
);

select is(
  public.profile_has_current_trial_access('00000000-0000-0000-0000-000000046003'::uuid),
  true,
  'other users retain their Trial access'
);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000046003","role":"authenticated"}',
  true
);

select throws_ok(
  $$select public.admin_terminate_trial_access('target-046@example.test', 'Unauthorized request')$$,
  '42501',
  'Only an active support admin may terminate Trial access',
  'non-admin users cannot terminate Trial access'
);

select throws_ok(
  $$insert into public.trial_access_termination_audit (profile_id, action, performed_by, reason) values ('00000000-0000-0000-0000-000000046001', 'terminated', '00000000-0000-0000-0000-000000046003', 'Direct write attempt')$$,
  '42501',
  'permission denied for table trial_access_termination_audit',
  'authenticated users cannot write audit records directly'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000046002","session_id":"00000000-0000-0000-0000-000000046055","role":"authenticated"}',
  true
);

select is(
  public.admin_set_trial_access('target-046@example.test', true, 1)->>'trial_status',
  'ACTIVE',
  'a later explicit Admin Trial grant restores access'
);

reset role;
set local role postgres;

select is(
  public.profile_has_current_trial_access('00000000-0000-0000-0000-000000046001'::uuid),
  true,
  'the explicit grant removes the termination block'
);

select is(
  (
    select count(*)::integer
    from public.trial_access_termination_audit
    where profile_id = '00000000-0000-0000-0000-000000046001'
      and action in ('terminated', 'restored')
  ),
  2,
  'termination and later restoration remain in the append-only audit'
);

select * from finish();
rollback;

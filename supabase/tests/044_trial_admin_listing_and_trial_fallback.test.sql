-- Runs against the full migration chain (through 047): since 047 a new account gets no
-- automatic Trial, so the account below is given a legacy (pre-047) 12-hour window explicitly.
begin;

set local role postgres;
create extension if not exists pgtap with schema extensions;
select plan(3);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values (
  '00000000-0000-0000-0000-000000044001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'trial-fallback-044@example.test', '',
  pg_catalog.now(), '{}'::jsonb, '{}'::jsonb, pg_catalog.now(), pg_catalog.now()
)
on conflict (id) do nothing;

insert into public.profiles (
  id, full_name, trial_started_at, subscription_status,
  subscription_expires_at, subscription_plan
)
values (
  '00000000-0000-0000-0000-000000044001',
  'Trial fallback',
  pg_catalog.now(),
  'trial',
  pg_catalog.now() + interval '12 hours',
  null
)
on conflict (id) do nothing;

-- Simulate an automatic 12-hour window created before migration 047.
alter table public.profiles disable trigger profiles_protect_trial_lifecycle;
update public.profiles
set subscription_expires_at = pg_catalog.now() + interval '12 hours'
where id = '00000000-0000-0000-0000-000000044001';
alter table public.profiles enable trigger profiles_protect_trial_lifecycle;

select is(
  public.profile_has_current_trial_access('00000000-0000-0000-0000-000000044001'::uuid),
  true,
  'a legacy 12-hour window without an admin override keeps running until it ends'
);

insert into public.trial_access_permissions (
  profile_id, revoked_by, revoked_at
)
values (
  '00000000-0000-0000-0000-000000044001',
  '00000000-0000-0000-0000-000000044001',
  pg_catalog.now()
);

select is(
  public.profile_has_current_trial_access('00000000-0000-0000-0000-000000044001'::uuid),
  false,
  'a revocation-only override can disable one standard Trial'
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
  ),
  'only authenticated callers can execute the active Trial listing RPC'
);

select * from finish();
rollback;

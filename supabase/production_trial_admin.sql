-- Consolidated Production Trial Admin SQL.
-- Safe to apply whether Migration 043 is absent, or an older 043 is present.
-- This script does not write to supabase_migrations.schema_migrations.
-- Apply migrations/045_admin_trial_entitlement_alignment.sql after this script;
-- this consolidated script alone does not include the aligned Trial entitlement behavior.
do $migration_status$
declare
  migration_043_recorded boolean;
  migration_044_recorded boolean;
  has_version boolean;
  has_name boolean;
begin
  if to_regclass('supabase_migrations.schema_migrations') is null then
    raise notice 'Migration history table is unavailable; the script will normalize the live schema directly.';
    return;
  end if;

  select exists (
    select 1
    from information_schema.columns
    where table_schema = 'supabase_migrations'
      and table_name = 'schema_migrations'
      and column_name = 'version'
  ) into has_version;

  select exists (
    select 1
    from information_schema.columns
    where table_schema = 'supabase_migrations'
      and table_name = 'schema_migrations'
      and column_name = 'name'
  ) into has_name;

  if has_version and has_name then
    execute $query$
      select
        exists (
          select 1 from supabase_migrations.schema_migrations
          where version::text = '043'
             or name ilike '%admin_trial_access_control%'
        ),
        exists (
          select 1 from supabase_migrations.schema_migrations
          where version::text = '044'
             or name ilike '%trial_admin_listing_and_trial_fallback%'
        )
    $query$
      into migration_043_recorded, migration_044_recorded;
  elsif has_version then
    execute $query$
      select
        exists (
          select 1 from supabase_migrations.schema_migrations
          where version::text = '043'
        ),
        exists (
          select 1 from supabase_migrations.schema_migrations
          where version::text = '044'
        )
    $query$
      into migration_043_recorded, migration_044_recorded;
  elsif has_name then
    execute $query$
      select
        exists (
          select 1 from supabase_migrations.schema_migrations
          where name ilike '%admin_trial_access_control%'
        ),
        exists (
          select 1 from supabase_migrations.schema_migrations
          where name ilike '%trial_admin_listing_and_trial_fallback%'
        )
    $query$
      into migration_043_recorded, migration_044_recorded;
  else
    raise notice 'Migration history has no recognized version/name columns; the script will normalize the live schema directly.';
    return;
  end if;

  raise notice 'Migration history records: 043=%, 044=%. Live schema will be normalized to the final Trial Admin state.',
    migration_043_recorded, migration_044_recorded;
end
$migration_status$;

begin;

do $preflight$
begin
  if current_user <> 'postgres' then
    raise exception 'Run this script as the Supabase postgres role';
  end if;

  if to_regclass('public.profiles') is null
     or to_regclass('public.exam_sessions') is null
     or to_regclass('public.support_admins') is null
     or to_regclass('public.payment_transactions') is null
     or to_regprocedure('public.is_support_admin()') is null
     or to_regprocedure('public.has_current_active_session()') is null
     or to_regprocedure('public.current_device_session_limit(uuid)') is null
     or to_regprocedure('public.current_verified_premium_device_slots(uuid)') is null
  then
    raise exception 'Required profile, support-admin, entitlement, payment, and exam-session migrations are missing';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'profiles'
      and column_name in (
        'id',
        'full_name',
        'trial_started_at',
        'subscription_status',
        'subscription_expires_at',
        'subscription_payment_id'
      )
    group by table_schema, table_name
    having count(*) = 6
  ) then
    raise exception 'Required Trial and entitlement columns are missing from public.profiles';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'payment_transactions'
      and column_name in ('user_id', 'payment_id', 'status', 'amount', 'currency')
    group by table_schema, table_name
    having count(*) = 5
  ) then
    raise exception 'Required entitlement columns are missing from public.payment_transactions';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_roles
    where rolname = 'postgres'
      and (rolsuper or rolbypassrls)
  ) then
    raise exception 'A trusted postgres function owner with RLS bypass is required';
  end if;

  if exists (
    select 1
    from pg_catalog.pg_proc function_row
    join pg_catalog.pg_roles owner_role on owner_role.oid = function_row.proowner
    where function_row.oid in (
      to_regprocedure('public.is_support_admin()'),
      to_regprocedure('public.has_current_active_session()'),
      to_regprocedure('public.current_device_session_limit(uuid)'),
      to_regprocedure('public.current_verified_premium_device_slots(uuid)')
    )
      and (
        not function_row.prosecdef
        or not (owner_role.rolsuper or owner_role.rolbypassrls)
      )
  ) then
    raise exception 'A required SECURITY DEFINER dependency has an untrusted owner';
  end if;

  if to_regclass('public.trial_access_permissions') is not null
     and not exists (
       select 1
       from information_schema.columns
       where table_schema = 'public'
         and table_name = 'trial_access_permissions'
         and column_name in (
           'profile_id',
           'granted_by',
           'granted_at',
           'expires_at',
           'revoked_by',
           'revoked_at'
         )
       group by table_schema, table_name
       having count(*) = 6
     )
  then
    raise exception 'Existing public.trial_access_permissions has an unexpected shape; no changes were applied';
  end if;
end
$preflight$;

create table if not exists public.trial_access_permissions (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  granted_by uuid references auth.users(id),
  granted_at timestamptz,
  expires_at timestamptz,
  revoked_by uuid references auth.users(id),
  revoked_at timestamptz
);

alter table public.trial_access_permissions owner to postgres;

alter table public.trial_access_permissions
  alter column granted_by drop not null,
  alter column granted_at drop not null,
  alter column expires_at drop not null;

alter table public.trial_access_permissions
  drop constraint if exists trial_access_permissions_expiry_check;

alter table public.trial_access_permissions
  add constraint trial_access_permissions_expiry_check check (
    (revoked_at is not null and revoked_by is not null)
    or (
      revoked_at is null
      and revoked_by is null
      and granted_by is not null
      and granted_at is not null
      and expires_at is not null
      and expires_at > granted_at
    )
  );

comment on table public.trial_access_permissions is
  'Admin Trial overrides. Without an override, the profile’s standard 12-hour Trial applies.';

alter table public.trial_access_permissions enable row level security;
alter table public.trial_access_permissions force row level security;
revoke all on table public.trial_access_permissions
  from public, anon, authenticated, service_role;

create or replace function public.profile_has_current_trial_access(p_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select exists (
    select 1
    from public.profiles profile
    left join public.trial_access_permissions permission
      on permission.profile_id = profile.id
    where profile.id = p_profile_id
      and profile.subscription_status = 'trial'
      and (
        (
          permission.profile_id is null
          and profile.subscription_expires_at > pg_catalog.now()
        )
        or (
          permission.profile_id is not null
          and permission.revoked_at is null
          and permission.expires_at > pg_catalog.now()
        )
      )
  );
$$;

alter function public.profile_has_current_trial_access(uuid) owner to postgres;

revoke all on function public.profile_has_current_trial_access(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.has_active_access(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select uid = auth.uid()
    and public.has_current_active_session()
    and exists (
      select 1
      from public.profiles profile
      where profile.id = uid
        and (
          (
            profile.subscription_status = 'trial'
            and public.profile_has_current_trial_access(profile.id)
          )
          or (
            profile.subscription_status = 'active'
            and (profile.subscription_expires_at is null
              or profile.subscription_expires_at > pg_catalog.now())
            and (
              profile.subscription_payment_id is null
              or public.current_verified_premium_device_slots(profile.id) > 0
            )
          )
        )
    );
$$;

alter function public.has_active_access(uuid) owner to postgres;

revoke all on function public.has_active_access(uuid) from public, anon;
grant execute on function public.has_active_access(uuid) to authenticated;

create or replace function public.get_current_account_entitlement()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog
as $$
declare
  uid uuid := auth.uid();
  current_profile public.profiles%rowtype;
  current_payment public.payment_transactions%rowtype;
  verified_slots integer;
  entitlement_source text;
  trial_expires_at timestamptz;
begin
  if uid is null then
    return pg_catalog.jsonb_build_object('status', 'unauthenticated');
  end if;

  select *
    into current_profile
  from public.profiles
  where id = uid;

  if not found then
    return pg_catalog.jsonb_build_object('status', 'profile_missing');
  end if;

  if current_profile.subscription_payment_id is not null then
    select *
      into current_payment
    from public.payment_transactions
    where user_id = uid
      and payment_id = current_profile.subscription_payment_id;
  end if;

  verified_slots := public.current_verified_premium_device_slots(uid);

  if current_profile.subscription_status = 'trial' then
    select case
        when permission.profile_id is null then current_profile.subscription_expires_at
        else permission.expires_at
      end
      into trial_expires_at
    from (select 1) as singleton
    left join public.trial_access_permissions permission
      on permission.profile_id = uid;
  end if;

  entitlement_source := case
    when current_profile.subscription_status = 'trial'
      and public.profile_has_current_trial_access(uid)
      then 'trial'
    when current_profile.subscription_status = 'active'
      and (current_profile.subscription_expires_at is null
        or current_profile.subscription_expires_at > pg_catalog.now())
      and verified_slots > 0
      then 'paid'
    when current_profile.subscription_status = 'active'
      and current_profile.subscription_payment_id is null
      and (current_profile.subscription_expires_at is null
        or current_profile.subscription_expires_at > pg_catalog.now())
      then 'legacy'
    else 'inactive'
  end;

  return pg_catalog.jsonb_build_object(
    'status', 'ok',
    'entitlement', entitlement_source,
    'payment_status', current_payment.status,
    'payment_amount', current_payment.amount,
    'payment_currency', current_payment.currency,
    'device_limit', public.current_device_session_limit(uid),
    'access_active', public.has_active_access(uid)
  ) || case
    when entitlement_source = 'trial'
      then pg_catalog.jsonb_build_object('trial_expires_at', trial_expires_at)
    else '{}'::jsonb
  end;
end;
$$;

alter function public.get_current_account_entitlement() owner to postgres;

revoke all on function public.get_current_account_entitlement()
  from public, anon;
grant execute on function public.get_current_account_entitlement()
  to authenticated;

create or replace function public.admin_get_trial_access(p_email text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog
as $$
declare
  actor_id uuid := auth.uid();
  normalized_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  result jsonb;
begin
  if actor_id is null or not public.is_support_admin() then
    raise exception 'Only an active support admin may manage Trial access'
      using errcode = '42501';
  end if;
  if normalized_email = '' or pg_catalog.length(normalized_email) > 320 then
    raise exception 'Invalid e-mail address' using errcode = '22023';
  end if;

  select pg_catalog.jsonb_build_object(
    'status', 'found',
    'profile_id', profile.id,
    'full_name', profile.full_name,
    'email', auth_user.email,
    'trial_status', case
      when profile.subscription_status is distinct from 'trial' then 'LOCKED'
      when permission.profile_id is not null and permission.revoked_at is not null then 'LOCKED'
      when permission.profile_id is not null
        and permission.expires_at > pg_catalog.now() then 'ACTIVE'
      when permission.profile_id is not null then 'EXPIRED'
      when profile.subscription_expires_at > pg_catalog.now() then 'ACTIVE'
      else 'EXPIRED'
    end,
    'expires_at', case
      when profile.subscription_status = 'trial'
        then coalesce(permission.expires_at, profile.subscription_expires_at)
      else null
    end
  )
    into result
  from auth.users auth_user
  join public.profiles profile on profile.id = auth_user.id
  left join public.trial_access_permissions permission on permission.profile_id = profile.id
  where pg_catalog.lower(auth_user.email) = normalized_email
  limit 1;

  return coalesce(result, pg_catalog.jsonb_build_object('status', 'not_found'));
end;
$$;

alter function public.admin_get_trial_access(text) owner to postgres;

revoke all on function public.admin_get_trial_access(text)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_get_trial_access(text)
  to authenticated;

create or replace function public.admin_set_trial_access(
  p_email text,
  p_enabled boolean,
  p_days integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  actor_id uuid := auth.uid();
  normalized_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  target_id uuid;
  target_status text;
begin
  if actor_id is null or not public.is_support_admin() then
    raise exception 'Only an active support admin may manage Trial access'
      using errcode = '42501';
  end if;
  if normalized_email = '' or pg_catalog.length(normalized_email) > 320 then
    raise exception 'Invalid e-mail address' using errcode = '22023';
  end if;
  if p_enabled is null then
    raise exception 'Trial access action is required' using errcode = '22023';
  end if;
  if p_enabled and p_days not in (1, 3, 7) then
    raise exception 'Trial duration must be 1, 3, or 7 days'
      using errcode = '22023';
  end if;

  select profile.id, profile.subscription_status
    into target_id, target_status
  from auth.users auth_user
  join public.profiles profile on profile.id = auth_user.id
  where pg_catalog.lower(auth_user.email) = normalized_email
  limit 1
  for update of profile;

  if target_id is null then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;
  if target_status is distinct from 'trial' then
    raise exception 'Trial access can only be managed for users with Trial subscription status'
      using errcode = '22023';
  end if;

  if p_enabled then
    insert into public.trial_access_permissions (
      profile_id, granted_by, granted_at, expires_at, revoked_by, revoked_at
    )
    values (
      target_id,
      actor_id,
      pg_catalog.transaction_timestamp(),
      pg_catalog.transaction_timestamp() + pg_catalog.make_interval(days => p_days),
      null,
      null
    )
    on conflict (profile_id) do update
      set granted_by = excluded.granted_by,
          granted_at = excluded.granted_at,
          expires_at = excluded.expires_at,
          revoked_by = null,
          revoked_at = null;
  else
    insert into public.trial_access_permissions (
      profile_id, granted_by, granted_at, expires_at, revoked_by, revoked_at
    )
    values (
      target_id, null, null, null, actor_id, pg_catalog.transaction_timestamp()
    )
    on conflict (profile_id) do update
      set revoked_by = excluded.revoked_by,
          revoked_at = excluded.revoked_at;
  end if;

  return public.admin_get_trial_access(normalized_email);
end;
$$;

alter function public.admin_set_trial_access(text, boolean, integer) owner to postgres;

revoke all on function public.admin_set_trial_access(text, boolean, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_set_trial_access(text, boolean, integer)
  to authenticated;

create or replace function public.admin_list_active_trial_users(p_search text default null)
returns table (
  profile_id uuid,
  full_name text,
  email text,
  started_at timestamptz,
  expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog
as $$
declare
  actor_id uuid := auth.uid();
  normalized_search text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_search, '')));
begin
  if actor_id is null or not public.is_support_admin() then
    raise exception 'Only an active support admin may list Trial users'
      using errcode = '42501';
  end if;
  if pg_catalog.length(normalized_search) > 200 then
    raise exception 'Search text is too long' using errcode = '22023';
  end if;

  return query
  select
    profile.id,
    profile.full_name,
    auth_user.email::text,
    coalesce(permission.granted_at, profile.trial_started_at),
    coalesce(permission.expires_at, profile.subscription_expires_at)
  from public.profiles profile
  join auth.users auth_user on auth_user.id = profile.id
  left join public.trial_access_permissions permission on permission.profile_id = profile.id
  where profile.subscription_status = 'trial'
    and (
      (
        permission.profile_id is null
        and profile.subscription_expires_at > pg_catalog.now()
      )
      or (
        permission.profile_id is not null
        and permission.revoked_at is null
        and permission.expires_at > pg_catalog.now()
      )
    )
    and (
      normalized_search = ''
      or pg_catalog.strpos(pg_catalog.lower(coalesce(auth_user.email, '')), normalized_search) > 0
      or pg_catalog.strpos(pg_catalog.lower(coalesce(profile.full_name, '')), normalized_search) > 0
      or profile.id::text = normalized_search
    )
  order by coalesce(permission.expires_at, profile.subscription_expires_at), profile.id;
end;
$$;

alter function public.admin_list_active_trial_users(text) owner to postgres;

revoke all on function public.admin_list_active_trial_users(text)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_list_active_trial_users(text)
  to authenticated;

create or replace function public.guard_exam_session_trial_access()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  target_status text;
  permission_revoked boolean;
begin
  if tg_op = 'UPDATE' and new.status = 'abandoned' then
    return new;
  end if;

  select profile.subscription_status
    into target_status
  from public.profiles profile
  where profile.id = new.user_id;

  if target_status = 'trial'
     and not public.profile_has_current_trial_access(new.user_id)
  then
    -- Expiry blocks new sessions, not updates to an existing session; explicit revocation still blocks.
    if tg_op = 'UPDATE'
       and old.user_id = new.user_id
       and old.status in ('active', 'paused')
    then
      select permission.revoked_at is not null
        into permission_revoked
      from public.trial_access_permissions permission
      where permission.profile_id = old.user_id;

      if not coalesce(permission_revoked, false) then
        return new;
      end if;
    end if;

    raise exception 'Trial access is locked or expired'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

alter function public.guard_exam_session_trial_access() owner to postgres;

revoke all on function public.guard_exam_session_trial_access()
  from public, anon, authenticated, service_role;

drop trigger if exists exam_sessions_trial_access_guard on public.exam_sessions;
create trigger exam_sessions_trial_access_guard
  before insert or update on public.exam_sessions
  for each row execute function public.guard_exam_session_trial_access();

commit;

begin;

do $preflight$
begin
  if to_regclass('public.profiles') is null
     or to_regclass('public.exam_sessions') is null
     or to_regclass('public.support_admins') is null
     or to_regprocedure('public.is_support_admin()') is null
     or to_regprocedure('public.has_current_active_session()') is null
     or to_regprocedure('public.current_device_session_limit(uuid)') is null
     or to_regprocedure('public.current_verified_premium_device_slots(uuid)') is null
     or to_regprocedure('public.get_current_account_entitlement()') is null
  then
    raise exception 'Required profile, support-admin, entitlement, and exam-session migrations are missing';
  end if;

  if to_regclass('public.trial_access_permissions') is not null
     or to_regprocedure('public.profile_has_current_trial_access(uuid)') is not null
     or to_regprocedure('public.admin_get_trial_access(text)') is not null
     or to_regprocedure('public.admin_set_trial_access(text,boolean,integer)') is not null
     or to_regprocedure('public.admin_list_active_trial_users(text)') is not null
  then
    raise exception 'Migration 043 has already been applied';
  end if;
end
$preflight$;

create table public.trial_access_permissions (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  granted_by uuid references auth.users(id),
  granted_at timestamptz,
  expires_at timestamptz,
  revoked_by uuid references auth.users(id),
  revoked_at timestamptz,
  constraint trial_access_permissions_expiry_check check (
    (revoked_at is not null and revoked_by is not null)
    or (
      revoked_at is null
      and revoked_by is null
      and granted_by is not null
      and granted_at is not null
      and expires_at is not null
      and expires_at > granted_at
    )
  )
);

comment on table public.trial_access_permissions is
  'Admin Trial overrides. Without an override, the profile’s standard 12-hour Trial applies.';

alter table public.trial_access_permissions enable row level security;
alter table public.trial_access_permissions force row level security;
revoke all on public.trial_access_permissions from public, anon, authenticated, service_role;

create function public.profile_has_current_trial_access(p_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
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

revoke all on function public.profile_has_current_trial_access(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.has_active_access(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, auth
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

revoke all on function public.has_active_access(uuid) from public, anon;
grant execute on function public.has_active_access(uuid) to authenticated;

create or replace function public.get_current_account_entitlement()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth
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

  if current_profile.subscription_status = 'active' then
    verified_slots := public.current_verified_premium_device_slots(uid);
  end if;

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

revoke all on function public.get_current_account_entitlement()
  from public, anon;
grant execute on function public.get_current_account_entitlement()
  to authenticated;

create function public.admin_get_trial_access(p_email text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth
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
      when permission.profile_id is not null and permission.revoked_at is not null then 'LOCKED'
      when permission.profile_id is not null and permission.expires_at <= pg_catalog.now() then 'EXPIRED'
      when permission.profile_id is not null then 'ACTIVE'
      when profile.subscription_status = 'trial'
        and profile.subscription_expires_at > pg_catalog.now() then 'ACTIVE'
      when profile.subscription_status = 'trial' then 'EXPIRED'
      else 'LOCKED'
    end,
    'expires_at', coalesce(permission.expires_at,
      case when profile.subscription_status = 'trial' then profile.subscription_expires_at end)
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

revoke all on function public.admin_get_trial_access(text)
  from public, anon, service_role;
grant execute on function public.admin_get_trial_access(text)
  to authenticated;

create function public.admin_set_trial_access(
  p_email text,
  p_enabled boolean,
  p_days integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  actor_id uuid := auth.uid();
  normalized_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  target_id uuid;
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

  select profile.id
    into target_id
  from auth.users auth_user
  join public.profiles profile on profile.id = auth_user.id
  where pg_catalog.lower(auth_user.email) = normalized_email
  limit 1
  for update of profile;

  if target_id is null then
    return pg_catalog.jsonb_build_object('status', 'not_found');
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

revoke all on function public.admin_set_trial_access(text, boolean, integer)
  from public, anon, service_role;
grant execute on function public.admin_set_trial_access(text, boolean, integer)
  to authenticated;

create function public.admin_list_active_trial_users(p_search text default null)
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
set search_path = pg_catalog, public, auth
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

revoke all on function public.admin_list_active_trial_users(text)
  from public, anon, service_role;
grant execute on function public.admin_list_active_trial_users(text)
  to authenticated;

create function public.guard_exam_session_trial_access()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  target_status text;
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
    raise exception 'Trial access is locked or expired'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_exam_session_trial_access()
  from public, anon, authenticated, service_role;

create trigger exam_sessions_trial_access_guard
  before insert or update on public.exam_sessions
  for each row execute function public.guard_exam_session_trial_access();

commit;

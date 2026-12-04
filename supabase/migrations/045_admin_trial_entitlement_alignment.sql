begin;

do $preflight$
begin
  if to_regclass('public.trial_access_permissions') is null
     or to_regprocedure('public.profile_has_current_trial_access(uuid)') is null
     or to_regprocedure('public.admin_get_trial_access(text)') is null
     or to_regprocedure('public.admin_set_trial_access(text,boolean,integer)') is null
     or to_regprocedure('public.admin_list_active_trial_users(text)') is null
  then
    raise exception 'Migrations 043 and 044 are required before migration 045';
  end if;
end
$preflight$;

create or replace function public.profile_has_current_trial_access(p_profile_id uuid)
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
      and (
        (
          profile.subscription_status in ('trial', 'expired', 'cancelled')
          and (
            (
              permission.profile_id is null
              and profile.subscription_status = 'trial'
              and profile.subscription_expires_at > pg_catalog.now()
            )
            or (
              permission.profile_id is not null
              and permission.revoked_at is null
              and permission.expires_at > pg_catalog.now()
            )
            or (
              permission.profile_id is not null
              and (
                permission.revoked_at is not null
                or permission.expires_at <= pg_catalog.now()
              )
              and profile.subscription_status = 'trial'
              and profile.subscription_expires_at > pg_catalog.now()
            )
          )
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
            profile.subscription_status in ('trial', 'expired', 'cancelled')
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
set search_path = pg_catalog, public, auth
as $$
declare
  uid uuid := auth.uid();
  current_profile public.profiles%rowtype;
  current_payment public.payment_transactions%rowtype;
  verified_slots integer;
  entitlement_source text;
  trial_expires_at timestamptz;
  admin_trial_access boolean := false;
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

  if current_profile.subscription_status in ('trial', 'expired', 'cancelled') then
    select case
        when permission.profile_id is not null
             and permission.revoked_at is null
             and permission.expires_at > pg_catalog.now()
          then permission.expires_at
        else current_profile.subscription_expires_at
      end,
      permission.profile_id is not null
        and permission.revoked_at is null
        and permission.expires_at > pg_catalog.now()
      into trial_expires_at, admin_trial_access
    from (select 1) as singleton
    left join public.trial_access_permissions permission
      on permission.profile_id = uid;
  end if;

  entitlement_source := case
    when current_profile.subscription_status in ('trial', 'expired', 'cancelled')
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
      then pg_catalog.jsonb_build_object(
        'trial_expires_at', trial_expires_at,
        'admin_trial', admin_trial_access
      )
    else '{}'::jsonb
  end;
end;
$$;

alter function public.get_current_account_entitlement() owner to postgres;
revoke all on function public.get_current_account_entitlement()
  from public, anon, service_role;
grant execute on function public.get_current_account_entitlement()
  to authenticated;

create or replace function public.admin_get_trial_access(p_email text)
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
      when profile.subscription_status = 'active' then 'LOCKED'
      when profile.subscription_status in ('trial', 'expired', 'cancelled')
        and permission.profile_id is not null
        and permission.revoked_at is null
        and permission.expires_at > pg_catalog.now() then 'ACTIVE'
      when profile.subscription_status = 'trial'
        and profile.subscription_expires_at > pg_catalog.now() then 'ACTIVE'
      when profile.subscription_status in ('trial', 'expired', 'cancelled')
        and permission.profile_id is not null
        and permission.revoked_at is null then 'EXPIRED'
      when profile.subscription_status in ('trial', 'expired', 'cancelled') then 'EXPIRED'
      else 'LOCKED'
    end,
    'expires_at', case
      when profile.subscription_status in ('trial', 'expired', 'cancelled')
       and permission.profile_id is not null
       and permission.revoked_at is null
       and permission.expires_at > pg_catalog.now()
        then permission.expires_at
      when profile.subscription_status = 'trial'
        then profile.subscription_expires_at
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
  from public, anon, service_role;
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
set search_path = pg_catalog, public, auth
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
  if p_enabled and (p_days is null or p_days not in (1, 3, 7)) then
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

  if p_enabled and target_status not in ('trial', 'expired', 'cancelled') then
    raise exception 'Trial access can only be granted to a Trial, expired, or cancelled account'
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
  from public, anon, service_role;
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
    case
      when permission.profile_id is not null
       and permission.revoked_at is null
       and permission.expires_at > pg_catalog.now()
        then permission.granted_at
      else profile.trial_started_at
    end,
    case
      when permission.profile_id is not null
       and permission.revoked_at is null
       and permission.expires_at > pg_catalog.now()
        then permission.expires_at
      else profile.subscription_expires_at
    end
  from public.profiles profile
  join auth.users auth_user on auth_user.id = profile.id
  left join public.trial_access_permissions permission on permission.profile_id = profile.id
  where profile.subscription_status in ('trial', 'expired', 'cancelled')
    and (
      (
        permission.profile_id is not null
        and permission.revoked_at is null
        and permission.expires_at > pg_catalog.now()
      )
      or (
        profile.subscription_status = 'trial'
        and profile.subscription_expires_at > pg_catalog.now()
      )
    )
    and (
      normalized_search = ''
      or pg_catalog.strpos(pg_catalog.lower(coalesce(auth_user.email, '')), normalized_search) > 0
      or pg_catalog.strpos(pg_catalog.lower(coalesce(profile.full_name, '')), normalized_search) > 0
      or profile.id::text = normalized_search
    )
  order by case
    when permission.profile_id is not null
     and permission.revoked_at is null
     and permission.expires_at > pg_catalog.now()
      then permission.expires_at
    else profile.subscription_expires_at
  end, profile.id;
end;
$$;

alter function public.admin_list_active_trial_users(text) owner to postgres;
revoke all on function public.admin_list_active_trial_users(text)
  from public, anon, service_role;
grant execute on function public.admin_list_active_trial_users(text)
  to authenticated;

create or replace function public.guard_exam_session_trial_access()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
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

  if target_status in ('trial', 'expired', 'cancelled')
     and not public.profile_has_current_trial_access(new.user_id)
  then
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

commit;

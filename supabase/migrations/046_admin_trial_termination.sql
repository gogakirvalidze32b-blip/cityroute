begin;

do $preflight$
begin
  if current_user <> 'postgres'
     or not exists (
       select 1
       from pg_catalog.pg_roles role_row
       where role_row.rolname = 'postgres'
         and (role_row.rolsuper or role_row.rolbypassrls)
     )
  then
    raise exception 'Migration 046 must run as the Supabase postgres role';
  end if;

  if to_regclass('public.profiles') is null
     or to_regclass('public.trial_access_permissions') is null
     or to_regclass('public.exam_sessions') is null
     or to_regprocedure('public.is_support_admin()') is null
     or to_regprocedure('public.profile_has_current_trial_access(uuid)') is null
     or to_regprocedure('public.admin_get_trial_access(text)') is null
     or to_regprocedure('public.admin_set_trial_access(text,boolean,integer)') is null
     or to_regprocedure('public.admin_list_active_trial_users(text)') is null
     or to_regprocedure('public.guard_exam_session_trial_access()') is null
     or to_regprocedure('public.protect_trial_lifecycle()') is null
  then
    raise exception 'Migrations 043-045 and the protected Trial lifecycle are required before migration 046';
  end if;
end
$preflight$;

create table public.trial_access_termination_audit (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles(id),
  action text not null check (action in ('terminated', 'restored')),
  performed_by uuid not null references auth.users(id),
  reason text not null check (
    pg_catalog.length(pg_catalog.btrim(reason)) between 5 and 500
  ),
  created_at timestamptz not null default pg_catalog.now()
);

alter table public.trial_access_termination_audit owner to postgres;
create index trial_access_termination_audit_profile_idx
  on public.trial_access_termination_audit (profile_id, id desc);

comment on table public.trial_access_termination_audit is
  'Append-only support-admin log for terminating and explicitly restoring Trial access.';

alter table public.trial_access_termination_audit enable row level security;
alter table public.trial_access_termination_audit force row level security;
revoke all on public.trial_access_termination_audit
  from public, anon, authenticated, service_role;
grant select on public.trial_access_termination_audit to authenticated;

create policy trial_access_termination_audit_admin_read
  on public.trial_access_termination_audit
  for select
  to authenticated
  using ((select public.is_support_admin()));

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
      and profile.subscription_status in ('trial', 'expired', 'cancelled')
      and coalesce((
        select audit.action
        from public.trial_access_termination_audit audit
        where audit.profile_id = profile.id
        order by audit.id desc
        limit 1
      ), '') <> 'terminated'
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
  );
$$;

alter function public.profile_has_current_trial_access(uuid) owner to postgres;
revoke all on function public.profile_has_current_trial_access(uuid)
  from public, anon, authenticated, service_role;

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
      when latest_event.action = 'terminated' then 'TERMINATED'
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
      when latest_event.action = 'terminated' then null
      when profile.subscription_status in ('trial', 'expired', 'cancelled')
       and permission.profile_id is not null
       and permission.revoked_at is null
       and permission.expires_at > pg_catalog.now()
        then permission.expires_at
      when profile.subscription_status = 'trial'
        then profile.subscription_expires_at
      else null
    end,
    'termination_id', case
      when latest_event.action = 'terminated' then latest_event.id
      else null
    end,
    'terminated_at', case
      when latest_event.action = 'terminated' then latest_event.created_at
      else null
    end
  )
    into result
  from auth.users auth_user
  join public.profiles profile on profile.id = auth_user.id
  left join public.trial_access_permissions permission on permission.profile_id = profile.id
  left join lateral (
    select audit.id, audit.action, audit.created_at
    from public.trial_access_termination_audit audit
    where audit.profile_id = profile.id
    order by audit.id desc
    limit 1
  ) latest_event on true
  where pg_catalog.lower(auth_user.email) = normalized_email
  limit 1;

  return coalesce(result, pg_catalog.jsonb_build_object('status', 'not_found'));
end;
$$;

alter function public.admin_get_trial_access(text) owner to postgres;
revoke all on function public.admin_get_trial_access(text)
  from public, anon, service_role;
grant execute on function public.admin_get_trial_access(text) to authenticated;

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
  latest_action text;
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

    select audit.action
      into latest_action
    from public.trial_access_termination_audit audit
    where audit.profile_id = target_id
    order by audit.id desc
    limit 1;

    if latest_action = 'terminated' then
      insert into public.trial_access_termination_audit (
        profile_id, action, performed_by, reason
      )
      values (
        target_id,
        'restored',
        actor_id,
        'Admin Trial explicitly re-granted after termination'
      );
    end if;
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

create or replace function public.admin_terminate_trial_access(
  p_email text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  actor_id uuid := auth.uid();
  normalized_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  normalized_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  target_id uuid;
  target_status text;
  target_payment_id text;
  target_full_name text;
  target_email text;
  latest_action text;
  audit_id bigint;
  terminated_at timestamptz;
begin
  if actor_id is null or not public.is_support_admin() then
    raise exception 'Only an active support admin may terminate Trial access'
      using errcode = '42501';
  end if;
  if normalized_email = '' or pg_catalog.length(normalized_email) > 320 then
    raise exception 'Invalid e-mail address' using errcode = '22023';
  end if;
  if pg_catalog.length(normalized_reason) not between 5 and 500 then
    raise exception 'Trial termination reason must be 5 to 500 characters'
      using errcode = '22023';
  end if;

  select
    profile.id,
    profile.subscription_status,
    profile.subscription_payment_id,
    profile.full_name,
    auth_user.email
    into target_id, target_status, target_payment_id, target_full_name, target_email
  from auth.users auth_user
  join public.profiles profile on profile.id = auth_user.id
  where pg_catalog.lower(auth_user.email) = normalized_email
  limit 1
  for update of profile;

  if target_id is null then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;
  if target_id = actor_id then
    raise exception 'A support admin cannot terminate their own Trial'
      using errcode = '42501';
  end if;
  if target_status not in ('trial', 'expired', 'cancelled')
     or target_payment_id is not null
  then
    raise exception 'Trial termination is only allowed for a non-paid Trial account'
      using errcode = '22023';
  end if;

  select audit.action
    into latest_action
  from public.trial_access_termination_audit audit
  where audit.profile_id = target_id
  order by audit.id desc
  limit 1;

  if latest_action = 'terminated' then
    return public.admin_get_trial_access(normalized_email);
  end if;

  insert into public.trial_access_termination_audit (
    profile_id, action, performed_by, reason
  )
  values (
    target_id, 'terminated', actor_id, normalized_reason
  )
  returning id, created_at into audit_id, terminated_at;

  update public.trial_access_permissions
  set revoked_by = actor_id,
      revoked_at = pg_catalog.transaction_timestamp()
  where profile_id = target_id
    and revoked_at is null;

  return pg_catalog.jsonb_build_object(
    'status', 'found',
    'profile_id', target_id,
    'full_name', target_full_name,
    'email', target_email,
    'trial_status', 'TERMINATED',
    'expires_at', null,
    'termination_id', audit_id,
    'terminated_at', terminated_at,
    'audit_id', audit_id
  );
end;
$$;

alter function public.admin_terminate_trial_access(text, text) owner to postgres;
revoke all on function public.admin_terminate_trial_access(text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_terminate_trial_access(text, text)
  to authenticated;

comment on function public.admin_terminate_trial_access(text, text) is
  'Support-admin-only, audited Trial termination. Blocks standard and Admin Trial access without changing profile, plan, payment, or BOG fields.';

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
    and public.profile_has_current_trial_access(profile.id)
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
      select exists (
        select 1
        from public.trial_access_termination_audit audit
        where audit.profile_id = old.user_id
          and audit.action = 'terminated'
          and audit.id = (
            select pg_catalog.max(latest.id)
            from public.trial_access_termination_audit latest
            where latest.profile_id = old.user_id
          )
      )
        into permission_revoked;

      if not coalesce(permission_revoked, false) then
        select permission.revoked_at is not null
          into permission_revoked
        from public.trial_access_permissions permission
        where permission.profile_id = old.user_id;
      end if;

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

do $postflight$
begin
  if exists (
    select 1
    from pg_catalog.pg_proc function_row
    join pg_catalog.pg_roles owner_role on owner_role.oid = function_row.proowner
    where function_row.oid in (
      'public.profile_has_current_trial_access(uuid)'::regprocedure,
      'public.admin_get_trial_access(text)'::regprocedure,
      'public.admin_set_trial_access(text,boolean,integer)'::regprocedure,
      'public.admin_terminate_trial_access(text,text)'::regprocedure,
      'public.admin_list_active_trial_users(text)'::regprocedure,
      'public.guard_exam_session_trial_access()'::regprocedure
    )
      and (
        not function_row.prosecdef
        or not (owner_role.rolsuper or owner_role.rolbypassrls)
      )
  ) then
    raise exception 'Trial entitlement and Admin RPC functions must be SECURITY DEFINER and owned by a trusted role';
  end if;

  if has_table_privilege('authenticated', 'public.trial_access_termination_audit', 'insert')
     or has_table_privilege('authenticated', 'public.trial_access_termination_audit', 'update')
     or has_table_privilege('authenticated', 'public.trial_access_termination_audit', 'delete')
  then
    raise exception 'Authenticated users must not be able to modify the Trial termination audit';
  end if;
end
$postflight$;

commit;

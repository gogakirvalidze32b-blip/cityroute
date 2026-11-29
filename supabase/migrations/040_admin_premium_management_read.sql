-- 040: read-only data for the Support Admin "Premium management" section.
--
-- profiles RLS lets each user read only their own row, and e-mails live in
-- auth.users, so an admin list needs SECURITY DEFINER read functions guarded by
-- is_support_admin() (same pattern as support_admin_list_conversations).
--
--   * admin_list_premium_users(search, limit)        - Premium-relevant accounts with
--     entitlement, linked payment, device limit and live device count.
--   * admin_list_premium_extension_audit(limit, id)  - premium_extension_audit (039)
--     with the target's and the granting admin's e-mail.
--
-- Read-only: no table, policy, trigger or existing function is changed. Writes stay
-- in admin_extend_premium (039), unchanged.

begin;

do $preflight$
begin
  if to_regclass('public.premium_extension_audit') is null
     or to_regprocedure('public.admin_extend_premium(uuid,integer,text)') is null
  then
    raise exception 'Migration 039 must be applied before migration 040';
  end if;

  if to_regclass('public.profile_active_sessions') is null
     or to_regclass('public.profile_revoked_sessions') is null
     or to_regclass('public.payment_transactions') is null
     or to_regprocedure('public.is_support_admin()') is null
     or to_regprocedure('public.current_device_session_limit(uuid)') is null
     or to_regprocedure('public.current_verified_premium_device_slots(uuid)') is null
     or to_regprocedure('public.device_session_activity_is_recent(timestamptz)') is null
     or to_regprocedure('public.device_session_presence_is_recent(timestamptz)') is null
  then
    raise exception 'Migrations 015, 026, 027 and 029 are required before migration 040';
  end if;

  if to_regprocedure('public.admin_list_premium_users(text,integer)') is not null
     or to_regprocedure('public.admin_list_premium_extension_audit(integer,uuid)') is not null
  then
    raise exception 'Migration 040 has already been applied';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_roles migration_role
    where migration_role.rolname = current_user
      and (migration_role.rolsuper or migration_role.rolbypassrls)
  ) then
    raise exception 'Migration 040 must run as a role with SUPERUSER or BYPASSRLS (e.g. postgres)';
  end if;
end
$preflight$;

create or replace function public.admin_list_premium_users(
  p_search text default null,
  p_limit integer default 500
)
returns table (
  profile_id uuid,
  full_name text,
  email text,
  subscription_status text,
  subscription_plan text,
  entitlement text,
  started_at timestamptz,
  expires_at timestamptz,
  payment_status text,
  payment_amount numeric,
  payment_currency text,
  payment_provider text,
  device_slots integer,
  device_limit integer,
  devices_in_use integer,
  extendable boolean,
  last_extension_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_search text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_search, '')));
  v_limit integer := least(greatest(coalesce(p_limit, 500), 1), 500);
begin
  if auth.uid() is null or not public.is_support_admin() then
    raise exception 'Only an active support admin may list Premium users'
      using errcode = '42501';
  end if;

  if pg_catalog.length(v_search) > 200 then
    raise exception 'Search text is too long'
      using errcode = '22023';
  end if;

  return query
  select
    profile.id,
    profile.full_name,
    account.email::text,
    profile.subscription_status,
    profile.subscription_plan,
    case
      when profile.subscription_status = 'active'
        and profile.subscription_expires_at is not null
        and profile.subscription_expires_at <= pg_catalog.now()
        then 'expired'
      when profile.subscription_status = 'active'
        and public.current_verified_premium_device_slots(profile.id) > 0
        then 'paid'
      when profile.subscription_status = 'active'
        and profile.subscription_payment_id is null
        then 'legacy'
      when profile.subscription_status = 'active'
        then 'unverified'
      else 'inactive'
    end,
    payment.paid_at,
    profile.subscription_expires_at,
    payment.status,
    payment.amount,
    payment.currency,
    payment.provider,
    profile.device_slots,
    public.current_device_session_limit(profile.id),
    (
      select pg_catalog.count(*)::integer
      from public.profile_active_sessions active
      join auth.sessions auth_session
        on auth_session.id = active.session_id
       and auth_session.user_id = active.profile_id
      where active.profile_id = profile.id
        and active.device_fingerprint is not null
        and public.device_session_activity_is_recent(active.last_activity_at)
        and public.device_session_presence_is_recent(active.last_seen_at)
        and (auth_session.not_after is null or auth_session.not_after > pg_catalog.now())
        and not exists (
          select 1
          from public.profile_revoked_sessions revoked
          where revoked.profile_id = active.profile_id
            and revoked.session_id = active.session_id
        )
    ),
    profile.subscription_status = 'active'
      and profile.subscription_plan = 'premium'
      and profile.subscription_expires_at is not null,
    (
      select pg_catalog.max(audit.created_at)
      from public.premium_extension_audit audit
      where audit.profile_id = profile.id
    )
  from public.profiles profile
  left join auth.users account on account.id = profile.id
  left join public.payment_transactions payment
    on payment.user_id = profile.id
   and payment.payment_id = profile.subscription_payment_id
  where (
      profile.subscription_status = 'active'
      or profile.subscription_plan in ('premium', 'full')
      or profile.subscription_payment_id is not null
    )
    and (
      v_search = ''
      or pg_catalog.strpos(pg_catalog.lower(coalesce(account.email::text, '')), v_search) > 0
      or pg_catalog.strpos(pg_catalog.lower(coalesce(profile.full_name, '')), v_search) > 0
      or profile.id::text = v_search
    )
  order by profile.subscription_expires_at asc nulls last, profile.id
  limit v_limit;
end;
$$;

revoke all on function public.admin_list_premium_users(text, integer)
  from public, anon, service_role;
grant execute on function public.admin_list_premium_users(text, integer)
  to authenticated;

comment on function public.admin_list_premium_users(text, integer) is
  'Support-admin-only, read-only list of Premium-relevant accounts (entitlement, linked payment, device limit, live devices).';

create or replace function public.admin_list_premium_extension_audit(
  p_limit integer default 200,
  p_profile_id uuid default null
)
returns table (
  id bigint,
  profile_id uuid,
  profile_email text,
  profile_full_name text,
  granted_by uuid,
  granted_by_email text,
  days integer,
  reason text,
  previous_expires_at timestamptz,
  new_expires_at timestamptz,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 200), 1), 500);
begin
  if auth.uid() is null or not public.is_support_admin() then
    raise exception 'Only an active support admin may read the Premium extension log'
      using errcode = '42501';
  end if;

  return query
  select
    audit.id,
    audit.profile_id,
    target.email::text,
    profile.full_name,
    audit.granted_by,
    granter.email::text,
    audit.days,
    audit.reason,
    audit.previous_expires_at,
    audit.new_expires_at,
    audit.created_at
  from public.premium_extension_audit audit
  left join auth.users target on target.id = audit.profile_id
  left join public.profiles profile on profile.id = audit.profile_id
  left join auth.users granter on granter.id = audit.granted_by
  where p_profile_id is null or audit.profile_id = p_profile_id
  order by audit.created_at desc, audit.id desc
  limit v_limit;
end;
$$;

revoke all on function public.admin_list_premium_extension_audit(integer, uuid)
  from public, anon, service_role;
grant execute on function public.admin_list_premium_extension_audit(integer, uuid)
  to authenticated;

comment on function public.admin_list_premium_extension_audit(integer, uuid) is
  'Support-admin-only, read-only Premium extension history with target and admin e-mails.';

do $postflight$
begin
  if exists (
    select 1
    from pg_catalog.pg_proc definer
    join pg_catalog.pg_roles owner_role on owner_role.oid = definer.proowner
    where definer.oid in (
        'public.admin_list_premium_users(text, integer)'::regprocedure,
        'public.admin_list_premium_extension_audit(integer, uuid)'::regprocedure
      )
      and (not definer.prosecdef
        or definer.provolatile <> 's'
        or not (owner_role.rolsuper or owner_role.rolbypassrls))
  ) then
    raise exception 'Premium admin read functions must be STABLE SECURITY DEFINER and owned by a role that bypasses RLS';
  end if;
end
$postflight$;

commit;

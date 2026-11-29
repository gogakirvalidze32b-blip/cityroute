-- 039: audited, admin-only Premium extension without payment.
--
-- Why: protect_trial_lifecycle() (032/034) lets subscription_expires_at change only
-- inside a confirmed BOG/TBC payment activation. There was no supported way for an
-- admin to extend an existing Premium account (e.g. goodwill/compensation days).
--
-- What this adds:
--   * public.premium_extension_audit  — append-only record of every manual extension.
--   * public.admin_extend_premium(profile, days, reason) — SECURITY DEFINER RPC,
--     callable only by an active support admin (is_support_admin()).
--   * protect_trial_lifecycle() gains ONE narrow exception: an expiry change is allowed
--     when, and only when, it comes from admin_extend_premium in the same transaction
--     that wrote the matching audit row. Everything else in the trigger is unchanged
--     (body = the Production version, where the TBC check is optional).
--
-- What it can NOT do: activate Premium from trial/inactive, change plan, status,
-- device_slots or subscription_payment_id, shorten an expiry, extend a lifetime
-- (NULL expiry) account, grant to oneself, or grant more than 90 days per call.

begin;

do $preflight$
begin
  if to_regclass('public.profiles') is null
     or to_regclass('public.payment_transactions') is null
     or to_regclass('public.support_admins') is null
     or to_regprocedure('public.protect_trial_lifecycle()') is null
     or to_regprocedure('public.is_support_admin()') is null
     or to_regprocedure('public.confirmed_bog_activation_matches(uuid,text,integer)') is null
     or to_regprocedure('public.current_verified_premium_device_slots(uuid)') is null
  then
    raise exception 'Migrations 015, 029, 032 and 034 are required before migration 039';
  end if;

  if to_regclass('public.premium_extension_audit') is not null
     or to_regprocedure('public.admin_extend_premium(uuid,integer,text)') is not null
  then
    raise exception 'Migration 039 has already been applied';
  end if;

  -- The definer function writes to a FORCE RLS table without policies, so the
  -- migration role (which becomes the owner) must bypass RLS.
  if not exists (
    select 1
    from pg_catalog.pg_roles migration_role
    where migration_role.rolname = current_user
      and (migration_role.rolsuper or migration_role.rolbypassrls)
  ) then
    raise exception 'Migration 039 must run as a role with SUPERUSER or BYPASSRLS (e.g. postgres)';
  end if;
end
$preflight$;

create table public.premium_extension_audit (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles (id),
  granted_by uuid not null references auth.users (id),
  days integer not null,
  reason text not null,
  previous_expires_at timestamptz not null,
  new_expires_at timestamptz not null,
  transaction_id bigint not null default pg_catalog.txid_current(),
  created_at timestamptz not null default pg_catalog.now(),
  constraint premium_extension_audit_days_check check (days between 1 and 90),
  constraint premium_extension_audit_reason_check
    check (pg_catalog.length(pg_catalog.btrim(reason)) between 5 and 500),
  constraint premium_extension_audit_lengthens_check
    check (new_expires_at > previous_expires_at),
  constraint premium_extension_audit_not_self check (granted_by <> profile_id)
);

create index premium_extension_audit_profile_idx
  on public.premium_extension_audit (profile_id, created_at desc);

comment on table public.premium_extension_audit is
  'Append-only log of admin Premium extensions without payment (admin_extend_premium). Written only by that function.';

alter table public.premium_extension_audit enable row level security;
alter table public.premium_extension_audit force row level security;
revoke all on public.premium_extension_audit from public, anon, authenticated, service_role;
grant select on public.premium_extension_audit to authenticated;
create policy premium_extension_audit_admin_read
  on public.premium_extension_audit
  for select
  to authenticated
  using ((select public.is_support_admin()));

create or replace function public.protect_trial_lifecycle()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
declare
  v_bog_activation_owner boolean := false;
  v_tbc_activation_owner boolean := false;
  v_confirmed_bog_activation boolean := false;
  v_confirmed_tbc_activation boolean := false;
  v_confirmed_activation boolean := false;
  v_admin_extension_owner boolean := false;
  v_admin_extension boolean := false;
  v_expiry_changed boolean := false;
  v_leaving_trial boolean := false;
  v_became_active boolean := false;
  v_became_premium boolean := false;
begin
  if tg_op = 'INSERT' then
    if new.subscription_status is distinct from 'trial'
       or new.subscription_plan is not null
       or new.subscription_payment_id is not null
       or new.device_slots is distinct from 1
    then
      raise exception 'a profile can be created only as a trial'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if new.trial_started_at is distinct from old.trial_started_at then
    raise exception 'trial_started_at cannot be changed'
      using errcode = '42501';
  end if;

  if old.subscription_status is distinct from 'trial'
     and new.subscription_status = 'trial'
  then
    raise exception 'trial cannot be restarted'
      using errcode = '42501';
  end if;

  v_expiry_changed := new.subscription_expires_at is distinct from old.subscription_expires_at;
  v_leaving_trial := old.subscription_status = 'trial'
    and new.subscription_status is distinct from 'trial';
  v_became_active := new.subscription_status = 'active'
    and old.subscription_status is distinct from 'active';
  v_became_premium := new.subscription_status = 'active'
    and new.subscription_plan = 'premium'
    and old.subscription_plan is distinct from 'premium';

  if v_expiry_changed
     or v_leaving_trial
     or v_became_active
     or v_became_premium
     or new.device_slots is distinct from old.device_slots
     or new.subscription_payment_id is distinct from old.subscription_payment_id
  then
    select exists (
      select 1
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = 'update_bog_payment_status'
        and pg_catalog.pg_get_function_identity_arguments(p.oid)
          = 'p_payment_id text, p_status text, p_transaction_id text, p_metadata jsonb'
        and p.prosecdef
        and pg_catalog.pg_get_userbyid(p.proowner) = current_user
    )
    into v_bog_activation_owner;

    v_confirmed_bog_activation := false;
    if pg_catalog.current_setting('cityroute.premium_activation', true) is not distinct from 'on'
       and v_bog_activation_owner
       and new.subscription_status is not distinct from 'active'
       and new.subscription_plan is not distinct from 'premium'
    then
      v_confirmed_bog_activation := public.confirmed_bog_activation_matches(
        new.id,
        new.subscription_payment_id,
        new.device_slots
      );
    end if;

    -- TBC activation is optional: missing update_payment_status must not raise.
    v_tbc_activation_owner := false;
    if to_regprocedure('public.update_payment_status(text, text, text, text, jsonb)') is not null then
      select exists (
        select 1
        from pg_catalog.pg_proc p
        where p.oid = to_regprocedure('public.update_payment_status(text, text, text, text, jsonb)')
          and p.prosecdef
          and pg_catalog.pg_get_userbyid(p.proowner) = current_user
      )
      into v_tbc_activation_owner;
    end if;

    if v_tbc_activation_owner
       and new.subscription_status is not distinct from 'active'
       and new.subscription_plan is not distinct from 'premium'
       and new.subscription_expires_at is not distinct from
           pg_catalog.transaction_timestamp() + interval '30 days'
       and new.device_slots is not distinct from old.device_slots
       and new.subscription_payment_id is not distinct from old.subscription_payment_id
    then
      select exists (
        select 1
        from public.payment_transactions payment
        where payment.user_id = new.id
          and payment.provider = 'tbc'
          and payment.status = 'success'
          and payment.paid_at = pg_catalog.transaction_timestamp()
          and payment.updated_at = pg_catalog.transaction_timestamp()
      )
      into v_confirmed_tbc_activation;
    end if;

    v_confirmed_activation := v_confirmed_bog_activation
      or v_confirmed_tbc_activation;

    -- 039: audited admin extension. Expiry-only, lengthening only, existing active
    -- Premium only, from admin_extend_premium with its audit row in this transaction.
    v_admin_extension := false;
    if v_expiry_changed
       and pg_catalog.current_setting('cityroute.admin_premium_extension', true) is not distinct from 'on'
       and old.subscription_status is not distinct from 'active'
       and new.subscription_status is not distinct from 'active'
       and old.subscription_plan is not distinct from 'premium'
       and new.subscription_plan is not distinct from 'premium'
       and new.device_slots is not distinct from old.device_slots
       and new.subscription_payment_id is not distinct from old.subscription_payment_id
       and old.subscription_expires_at is not null
       and new.subscription_expires_at is not null
       and new.subscription_expires_at > greatest(old.subscription_expires_at, pg_catalog.now())
    then
      select exists (
        select 1
        from pg_catalog.pg_proc p
        where p.oid = to_regprocedure('public.admin_extend_premium(uuid, integer, text)')
          and p.prosecdef
          and pg_catalog.pg_get_userbyid(p.proowner) = current_user
      )
      into v_admin_extension_owner;

      if v_admin_extension_owner then
        select exists (
          select 1
          from public.premium_extension_audit audit
          where audit.profile_id = new.id
            and audit.previous_expires_at = old.subscription_expires_at
            and audit.new_expires_at = new.subscription_expires_at
            and audit.transaction_id = pg_catalog.txid_current()
        )
        into v_admin_extension;
      end if;
    end if;

    if v_expiry_changed and not (v_confirmed_activation or v_admin_extension) then
      raise exception 'subscription expiry can change only during confirmed premium activation'
        using errcode = '42501';
    end if;

    if (v_leaving_trial or v_became_active or v_became_premium)
       and not (v_confirmed_activation and v_expiry_changed)
    then
      raise exception 'premium activation requires a confirmed BOG payment'
        using errcode = '42501';
    end if;

    if (new.device_slots is distinct from old.device_slots
        or new.subscription_payment_id is distinct from old.subscription_payment_id)
       and not v_confirmed_activation
    then
      raise exception 'device slots and payment reference can change only during confirmed premium activation'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.protect_trial_lifecycle()
  from public, anon, authenticated, service_role;

create or replace function public.admin_extend_premium(
  p_profile_id uuid,
  p_days integer,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_actor uuid := auth.uid();
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_profile public.profiles%rowtype;
  v_previous timestamptz;
  v_new timestamptz;
  v_audit_id bigint;
  v_access_restored boolean;
begin
  if v_actor is null or not public.is_support_admin() then
    raise exception 'Only an active support admin may extend Premium'
      using errcode = '42501';
  end if;

  if p_profile_id is null
     or p_days is null
     or p_days not between 1 and 90
     or pg_catalog.length(v_reason) not between 5 and 500
  then
    raise exception 'Provide a profile, 1-90 days and a reason (5-500 characters)'
      using errcode = '22023';
  end if;

  if p_profile_id = v_actor then
    raise exception 'An admin cannot extend their own Premium'
      using errcode = '42501';
  end if;

  select *
  into v_profile
  from public.profiles
  where id = p_profile_id
  for update;

  if not found then
    raise exception 'Target profile does not exist'
      using errcode = '22023';
  end if;

  if v_profile.subscription_status is distinct from 'active'
     or v_profile.subscription_plan is distinct from 'premium'
  then
    raise exception 'Only an existing Premium account can be extended; activation still requires a payment'
      using errcode = '22023';
  end if;

  if v_profile.subscription_expires_at is null then
    raise exception 'This Premium account has no expiry date; there is nothing to extend'
      using errcode = '22023';
  end if;

  v_previous := v_profile.subscription_expires_at;
  v_new := greatest(v_previous, pg_catalog.now())
    + pg_catalog.make_interval(days => p_days);

  insert into public.premium_extension_audit (
    profile_id, granted_by, days, reason, previous_expires_at, new_expires_at
  )
  values (
    p_profile_id, v_actor, p_days, v_reason, v_previous, v_new
  )
  returning id into v_audit_id;

  perform pg_catalog.set_config('cityroute.admin_premium_extension', 'on', true);
  update public.profiles
  set subscription_expires_at = v_new
  where id = p_profile_id;
  perform pg_catalog.set_config('cityroute.admin_premium_extension', 'off', true);

  -- has_active_access accepts a paid account only when its linked payment still
  -- qualifies. Refuse (and roll back) an extension that would not restore access.
  v_access_restored := v_profile.subscription_payment_id is null
    or public.current_verified_premium_device_slots(p_profile_id) > 0;

  if not v_access_restored then
    raise exception 'Extension would not restore access: the linked payment does not qualify'
      using errcode = '22023';
  end if;

  return pg_catalog.jsonb_build_object(
    'status', 'extended',
    'audit_id', v_audit_id,
    'previous_expires_at', v_previous,
    'new_expires_at', v_new,
    'days', p_days
  );
end;
$$;

revoke all on function public.admin_extend_premium(uuid, integer, text)
  from public, anon, service_role;
grant execute on function public.admin_extend_premium(uuid, integer, text)
  to authenticated;

comment on function public.admin_extend_premium(uuid, integer, text) is
  'Support-admin-only, audited Premium extension (1-90 days) for an existing active Premium account. Never activates, never changes plan, status, device slots or payment reference.';

do $postflight$
begin
  if exists (
    select 1
    from pg_catalog.pg_proc definer
    join pg_catalog.pg_roles owner_role on owner_role.oid = definer.proowner
    where definer.oid = 'public.admin_extend_premium(uuid, integer, text)'::regprocedure
      and (not definer.prosecdef or not (owner_role.rolsuper or owner_role.rolbypassrls))
  ) then
    raise exception 'admin_extend_premium must be SECURITY DEFINER and owned by a role that bypasses RLS';
  end if;
end
$postflight$;

commit;

-- 047: Remove the automatic 12-hour Trial; Trial access only through an Admin grant.
--
-- What changes:
--   1. handle_new_user(): a new account no longer gets an automatic 12-hour Trial
--      (subscription_expires_at = null). The profile is still created with status 'trial'
--      (protect_trial_lifecycle() only allows that), so an Admin can grant Trial later.
--      The 12-hour column default on profiles.subscription_expires_at is dropped too.
--   2. profile_has_current_trial_access(): an Admin "disable" (revoked permission) now really
--      blocks access. A profile whose old automatic 12-hour window is still running keeps it
--      only while it has no Admin permission row at all; those windows end within 12 hours
--      of this migration and no new ones are created.
--   3. Starting an exam session as a Trial / expired / cancelled account requires an active
--      Admin Trial (same rule the app shows). An exam already running may still be saved and
--      finished for 2 hours after it started when the Trial ends naturally; Admin "disable"
--      or "Terminate" blocks it at once. Premium ('active') accounts are not affected.
--   4. get_current_account_entitlement() returns exam_start_allowed; everything else in the
--      response is unchanged (Premium / BOG fields untouched).
--   5. admin_set_trial_access(): granting while an Admin Trial is still active extends it
--      from its current end; otherwise it starts now. admin_get_trial_access() reports the
--      same access as the server enforces, plus admin_trial.
--   6. Deleting an account (or an Admin account) no longer fails because of Trial audit /
--      permission rows: those references become ON DELETE SET NULL and the audit rows stay.
--
-- No data rows are updated or deleted. Profiles, payments, BOG and Premium functions are not
-- touched. Run once, as the postgres role, after 046.

begin;

do $preflight$
begin
  if current_user <> 'postgres' then
    raise exception 'Migration 047 must run as the Supabase postgres role';
  end if;

  if to_regclass('public.profiles') is null
     or to_regclass('public.exam_sessions') is null
     or to_regclass('public.payment_transactions') is null
     or to_regclass('public.trial_access_permissions') is null
     or to_regclass('public.trial_access_termination_audit') is null
     or to_regprocedure('public.handle_new_user()') is null
     or to_regprocedure('public.is_support_admin()') is null
     or to_regprocedure('public.has_active_access(uuid)') is null
     or to_regprocedure('public.current_verified_premium_device_slots(uuid)') is null
     or to_regprocedure('public.current_device_session_limit(uuid)') is null
     or to_regprocedure('public.profile_has_current_trial_access(uuid)') is null
     or to_regprocedure('public.get_current_account_entitlement()') is null
     or to_regprocedure('public.admin_get_trial_access(text)') is null
     or to_regprocedure('public.admin_set_trial_access(text,boolean,integer)') is null
     or to_regprocedure('public.admin_terminate_trial_access(text,text)') is null
     or to_regprocedure('public.guard_exam_session_trial_access()') is null
  then
    raise exception 'Migrations 042-046 are required before migration 047';
  end if;
end
$preflight$;

-- 1. No automatic Trial on sign-up -------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (
    id,
    full_name,
    first_name,
    last_name,
    phone,
    city,
    trial_started_at,
    subscription_status,
    subscription_expires_at,
    subscription_plan
  )
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    nullif(btrim(new.raw_user_meta_data ->> 'first_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'last_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'phone'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'city'), ''),
    now(),
    'trial',
    null,  -- no automatic Trial: access only through an Admin Trial grant or Premium
    null
  );
  return new;
end;
$$;

-- The column default from 012 (now() + 12 hours) would give any other insert path an automatic
-- Trial. Only the default is removed; existing rows keep their values.
alter table public.profiles
  alter column subscription_expires_at drop default;

-- 2. Trial access: Admin grant only (plus already-running legacy windows) -----------------

create or replace function public.profile_has_admin_trial_access(p_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.profiles profile
    join public.trial_access_permissions permission
      on permission.profile_id = profile.id
    where profile.id = p_profile_id
      and profile.subscription_status in ('trial', 'expired', 'cancelled')
      and permission.revoked_at is null
      and permission.expires_at > pg_catalog.now()
      and coalesce((
        select audit.action
        from public.trial_access_termination_audit audit
        where audit.profile_id = profile.id
        order by audit.id desc
        limit 1
      ), '') <> 'terminated'
  );
$$;

alter function public.profile_has_admin_trial_access(uuid) owner to postgres;
revoke all on function public.profile_has_admin_trial_access(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.profile_has_current_trial_access(p_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select public.profile_has_admin_trial_access(p_profile_id)
    or exists (
      -- Legacy only: an automatic 12-hour window created before migration 047, with no Admin
      -- permission row (a revoked or expired Admin row ends it). New profiles have a null
      -- subscription_expires_at, so this branch can never start a new Trial.
      select 1
      from public.profiles profile
      where profile.id = p_profile_id
        and profile.subscription_status = 'trial'
        and profile.subscription_expires_at > pg_catalog.now()
        and not exists (
          select 1
          from public.trial_access_permissions permission
          where permission.profile_id = profile.id
        )
        and coalesce((
          select audit.action
          from public.trial_access_termination_audit audit
          where audit.profile_id = profile.id
          order by audit.id desc
          limit 1
        ), '') <> 'terminated'
    );
$$;

alter function public.profile_has_current_trial_access(uuid) owner to postgres;
revoke all on function public.profile_has_current_trial_access(uuid)
  from public, anon, authenticated, service_role;

comment on table public.trial_access_permissions is
  'Admin Trial grants. Since migration 047 there is no automatic Trial: Trial access exists only while an Admin grant is active.';

-- 3. Exam sessions: start only with an Admin Trial; bounded finish after natural expiry ----

create or replace function public.guard_exam_session_trial_access()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  target_status text;
  access_blocked boolean;
begin
  if tg_op = 'UPDATE' and new.status = 'abandoned' then
    return new;
  end if;

  select profile.subscription_status
    into target_status
  from public.profiles profile
  where profile.id = new.user_id;

  if target_status is null or target_status not in ('trial', 'expired', 'cancelled') then
    return new;  -- Premium / legacy accounts: unchanged
  end if;

  if tg_op = 'INSERT' then
    if public.profile_has_admin_trial_access(new.user_id) then
      return new;
    end if;
    raise exception 'Starting an exam requires an active Admin Trial or Premium'
      using errcode = '42501';
  end if;

  -- UPDATE of an existing session
  if public.profile_has_current_trial_access(new.user_id) then
    return new;
  end if;

  if old.user_id = new.user_id
     and old.status in ('active', 'paused')
     and old.started_at > pg_catalog.now() - interval '2 hours'
  then
    -- The Trial ended naturally during the exam: allow saving / finishing it for a bounded
    -- time, unless an Admin terminated or disabled the Trial.
    select exists (
             select 1
             from public.trial_access_termination_audit audit
             where audit.profile_id = old.user_id
               and audit.id = (
                 select pg_catalog.max(latest.id)
                 from public.trial_access_termination_audit latest
                 where latest.profile_id = old.user_id
               )
               and audit.action = 'terminated'
           )
        or exists (
             select 1
             from public.trial_access_permissions permission
             where permission.profile_id = old.user_id
               and permission.revoked_at is not null
           )
      into access_blocked;

    if not access_blocked then
      return new;
    end if;
  end if;

  raise exception 'Trial access is locked or expired'
    using errcode = '42501';
end;
$$;

alter function public.guard_exam_session_trial_access() owner to postgres;
revoke all on function public.guard_exam_session_trial_access()
  from public, anon, authenticated, service_role;

-- 4. Entitlement snapshot: adds exam_start_allowed, nothing else changes -----------------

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
    admin_trial_access := public.profile_has_admin_trial_access(uid);
    if admin_trial_access then
      select permission.expires_at
        into trial_expires_at
      from public.trial_access_permissions permission
      where permission.profile_id = uid;
    else
      trial_expires_at := current_profile.subscription_expires_at;
    end if;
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
    'access_active', public.has_active_access(uid),
    'exam_start_allowed', case
      when entitlement_source in ('paid', 'legacy') then true
      when entitlement_source = 'trial' then admin_trial_access
      else false
    end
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

-- 5. Admin RPCs: status matches enforcement; grant extends an active Admin Trial ----------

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
      when profile.subscription_status not in ('trial', 'expired', 'cancelled') then 'LOCKED'
      when public.profile_has_current_trial_access(profile.id) then 'ACTIVE'
      when permission.revoked_at is not null then 'LOCKED'          -- disabled by an Admin
      when permission.profile_id is null
        and profile.subscription_expires_at is null then 'LOCKED'  -- never had a Trial
      else 'EXPIRED'
    end,
    'expires_at', case
      when latest_event.action = 'terminated' then null
      when public.profile_has_admin_trial_access(profile.id) then permission.expires_at
      when profile.subscription_status in ('trial', 'expired', 'cancelled')
        and public.profile_has_current_trial_access(profile.id)
        then profile.subscription_expires_at
      else null
    end,
    'admin_trial', public.profile_has_admin_trial_access(profile.id),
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
  grant_start timestamptz;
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
    select audit.action
      into latest_action
    from public.trial_access_termination_audit audit
    where audit.profile_id = target_id
    order by audit.id desc
    limit 1;

    -- Extend an Admin Trial that is still running (and not terminated); otherwise start now.
    select greatest(permission.expires_at, pg_catalog.transaction_timestamp())
      into grant_start
    from public.trial_access_permissions permission
    where permission.profile_id = target_id
      and permission.revoked_at is null
      and permission.expires_at > pg_catalog.transaction_timestamp()
      and coalesce(latest_action, '') <> 'terminated';

    grant_start := coalesce(grant_start, pg_catalog.transaction_timestamp());

    insert into public.trial_access_permissions (
      profile_id, granted_by, granted_at, expires_at, revoked_by, revoked_at
    )
    values (
      target_id,
      actor_id,
      pg_catalog.transaction_timestamp(),
      grant_start + pg_catalog.make_interval(days => p_days),
      null,
      null
    )
    on conflict (profile_id) do update
      set granted_by = excluded.granted_by,
          granted_at = excluded.granted_at,
          expires_at = excluded.expires_at,
          revoked_by = null,
          revoked_at = null;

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
    -- Disable: blocks every Trial access of this account (Admin grant and any legacy window).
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

-- 6. Account deletion keeps the audit history -------------------------------------------

do $foreign_keys$
declare
  fk record;
begin
  for fk in
    select constraint_row.conname, constraint_row.conrelid::regclass as table_name
    from pg_catalog.pg_constraint constraint_row
    join pg_catalog.pg_attribute attribute_row
      on attribute_row.attrelid = constraint_row.conrelid
     and attribute_row.attnum = any (constraint_row.conkey)
    where constraint_row.contype = 'f'
      and (
        (constraint_row.conrelid = 'public.trial_access_termination_audit'::regclass
          and attribute_row.attname in ('profile_id', 'performed_by'))
        or (constraint_row.conrelid = 'public.trial_access_permissions'::regclass
          and attribute_row.attname in ('granted_by', 'revoked_by'))
      )
  loop
    execute pg_catalog.format('alter table %s drop constraint %I', fk.table_name, fk.conname);
  end loop;
end
$foreign_keys$;

alter table public.trial_access_termination_audit
  alter column profile_id drop not null,
  alter column performed_by drop not null;

alter table public.trial_access_termination_audit
  add constraint trial_access_termination_audit_profile_id_fkey
    foreign key (profile_id) references public.profiles(id) on delete set null,
  add constraint trial_access_termination_audit_performed_by_fkey
    foreign key (performed_by) references auth.users(id) on delete set null;

alter table public.trial_access_permissions
  drop constraint if exists trial_access_permissions_expiry_check;

alter table public.trial_access_permissions
  add constraint trial_access_permissions_expiry_check check (
    revoked_at is not null
    or (
      revoked_by is null
      and granted_at is not null
      and expires_at is not null
      and expires_at > granted_at
    )
  ),
  add constraint trial_access_permissions_granted_by_fkey
    foreign key (granted_by) references auth.users(id) on delete set null,
  add constraint trial_access_permissions_revoked_by_fkey
    foreign key (revoked_by) references auth.users(id) on delete set null;

-- Postflight ------------------------------------------------------------------------------

do $postflight$
begin
  if exists (
    select 1
    from pg_catalog.pg_proc function_row
    join pg_catalog.pg_roles owner_role on owner_role.oid = function_row.proowner
    where function_row.oid in (
      'public.profile_has_admin_trial_access(uuid)'::regprocedure,
      'public.profile_has_current_trial_access(uuid)'::regprocedure,
      'public.get_current_account_entitlement()'::regprocedure,
      'public.admin_get_trial_access(text)'::regprocedure,
      'public.admin_set_trial_access(text,boolean,integer)'::regprocedure,
      'public.guard_exam_session_trial_access()'::regprocedure
    )
      and (
        not function_row.prosecdef
        or not (owner_role.rolsuper or owner_role.rolbypassrls)
      )
  ) then
    raise exception 'Trial functions must be SECURITY DEFINER and owned by a trusted role';
  end if;

  if has_function_privilege('authenticated', 'public.profile_has_admin_trial_access(uuid)', 'execute')
     or has_function_privilege('anon', 'public.admin_set_trial_access(text,boolean,integer)', 'execute')
     or has_table_privilege('authenticated', 'public.trial_access_permissions', 'insert')
     or has_table_privilege('authenticated', 'public.trial_access_permissions', 'update')
     or has_table_privilege('authenticated', 'public.trial_access_termination_audit', 'insert')
  then
    raise exception 'API roles must not be able to grant Trial access directly';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_trigger trigger_row
    where trigger_row.tgrelid = 'public.exam_sessions'::regclass
      and trigger_row.tgfoid = 'public.guard_exam_session_trial_access()'::regprocedure
      and not trigger_row.tgisinternal
  ) then
    raise exception 'The exam-session Trial guard trigger is missing';
  end if;
end
$postflight$;

commit;

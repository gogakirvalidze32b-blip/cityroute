-- Rollback for 047_remove_automatic_trial.sql — restores the 046 behavior.
-- The function bodies below are copied verbatim from migrations 042, 045 and 046.
-- Effect: new accounts again get an automatic 12-hour Trial; Admin "disable" again falls back
-- to a running 12-hour window; standard Trial users may again start exam sessions; the
-- exam_start_allowed field disappears (the app then uses its built-in fallback rule).
-- Foreign keys are restored only when no audit/permission row has lost its reference
-- (that happens only if an account was deleted after 047); otherwise the SET NULL keys stay.
-- Run as the postgres role. Not run by any automation.
begin;
-- from 012: the 12-hour column default
alter table public.profiles
  alter column subscription_expires_at set default (now() + interval '12 hours');
-- from 042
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
    now() + interval '12 hours',
    null
  );
  return new;
end;
$$;

-- from 045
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

-- from 046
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

drop function if exists public.profile_has_admin_trial_access(uuid);

comment on table public.trial_access_permissions is
  'Admin Trial overrides. Without an override, the profile’s standard 12-hour Trial applies.';

do $restore_foreign_keys$
begin
  if exists (select 1 from public.trial_access_termination_audit where profile_id is null or performed_by is null) then
    raise notice 'Audit rows without a profile/admin reference exist; keeping the ON DELETE SET NULL keys.';
    return;
  end if;

  alter table public.trial_access_termination_audit
    drop constraint if exists trial_access_termination_audit_profile_id_fkey,
    drop constraint if exists trial_access_termination_audit_performed_by_fkey;
  alter table public.trial_access_termination_audit
    alter column profile_id set not null,
    alter column performed_by set not null,
    add constraint trial_access_termination_audit_profile_id_fkey
      foreign key (profile_id) references public.profiles(id),
    add constraint trial_access_termination_audit_performed_by_fkey
      foreign key (performed_by) references auth.users(id);

  if not exists (
    select 1 from public.trial_access_permissions
    where (revoked_at is not null and revoked_by is null)
       or (revoked_at is null and granted_by is null)
  ) then
    alter table public.trial_access_permissions
      drop constraint if exists trial_access_permissions_expiry_check,
      drop constraint if exists trial_access_permissions_granted_by_fkey,
      drop constraint if exists trial_access_permissions_revoked_by_fkey;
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
      ),
      add constraint trial_access_permissions_granted_by_fkey
        foreign key (granted_by) references auth.users(id),
      add constraint trial_access_permissions_revoked_by_fkey
        foreign key (revoked_by) references auth.users(id);
  end if;
end
$restore_foreign_keys$;

commit;
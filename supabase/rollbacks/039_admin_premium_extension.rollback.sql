-- Rollback for 039: removes admin_extend_premium and restores protect_trial_lifecycle()
-- to the 034 Production body (TBC check optional). premium_extension_audit is KEPT by
-- default because it is the record of who extended whom; drop it only deliberately.
-- Extensions already granted stay in profiles.subscription_expires_at.

begin;

drop function if exists public.admin_extend_premium(uuid, integer, text);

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

    if v_expiry_changed and not v_confirmed_activation then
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

-- Optional, deliberate: drop table public.premium_extension_audit;

commit;

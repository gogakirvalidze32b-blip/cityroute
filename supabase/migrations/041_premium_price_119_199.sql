-- 041: Premium price change — 1 device 99 → 119 GEL, 2 devices 179 → 199 GEL.
--
-- The checkout price is read from public.device_slot_packages at order creation
-- (create_bog_pending_payment and the BOG initialize API both require the order
-- amount to equal the active catalog price) and is stored on the order as the
-- `package_price` snapshot. So changing the catalog changes what is charged.
--
-- What this migration does NOT touch (historical payments must keep counting):
--   * payment_transactions rows and profiles — no user data is changed;
--   * the legacy 99/179 checks for old TBC payments and for BOG orders without a
--     package_price snapshot (current_verified_premium_device_slots,
--     update_bog_payment_status) — those describe payments already made.
--
-- Orders created at the old price shortly before this migration and paid after it
-- (BOG checkout lifetime ≈ 15 min) still activate: bog_fixed_device_package_matches
-- also accepts the previous fixed price when the order recorded exactly that price.
-- New orders at the old price cannot be created: create_bog_pending_payment and the
-- API only accept the active catalog price.
--
-- Safe to re-run: rows are updated only from the exact old price, and the checks
-- accept a catalog that is already at 119/199.

begin;

do $preflight$
begin
  if to_regclass('public.device_slot_packages') is null
     or to_regprocedure('public.bog_fixed_device_package_matches(integer,numeric,text)') is null
     or to_regprocedure('public.create_bog_pending_payment(uuid,text,text,uuid,numeric,integer,jsonb)') is null
  then
    raise exception 'Migrations 029/0291, 032 and 034 are required before migration 041';
  end if;

  if not exists (
    select 1 from public.device_slot_packages
    where subscription_plan = 'premium' and device_slots = 1 and currency = 'GEL'
      and price_amount in (99, 119)
  ) or not exists (
    select 1 from public.device_slot_packages
    where subscription_plan = 'premium' and device_slots = 2 and currency = 'GEL'
      and price_amount in (179, 199)
  ) then
    raise exception 'Unexpected premium catalog: expected 1 device at 99/119 GEL and 2 devices at 179/199 GEL; inspect device_slot_packages before migration 041';
  end if;
end
$preflight$;

-- Databases created from 0291 lock the catalog to the old prices with a CHECK
-- constraint; replace it with the same lock at the new prices. (Databases created
-- from 029 have an editable catalog without this constraint and keep it that way.)
do $catalog_lock$
begin
  if exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.device_slot_packages'::regclass
      and conname = 'device_slot_packages_fixed_bog_packages_check'
  ) then
    alter table public.device_slot_packages
      drop constraint device_slot_packages_fixed_bog_packages_check;

    update public.device_slot_packages
       set price_amount = 119
     where subscription_plan = 'premium' and device_slots = 1 and price_amount = 99;
    update public.device_slot_packages
       set price_amount = 199
     where subscription_plan = 'premium' and device_slots = 2 and price_amount = 179;

    alter table public.device_slot_packages
      add constraint device_slot_packages_fixed_bog_packages_check
      check (
        subscription_plan = 'premium'
        and currency = 'GEL'
        and (
          (device_slots = 1 and price_amount = 119)
          or (device_slots = 2 and price_amount = 199)
        )
      );
  end if;
end
$catalog_lock$;

-- Editable catalog (029): update the two premium rows from the exact old price.
update public.device_slot_packages
   set price_amount = 119
 where subscription_plan = 'premium' and device_slots = 1 and price_amount = 99;

update public.device_slot_packages
   set price_amount = 199
 where subscription_plan = 'premium' and device_slots = 2 and price_amount = 179;

comment on table public.device_slot_packages is
  'Checkout catalog: premium 119 GEL/1 device and 199 GEL/2 devices (migration 041). Successful orders keep their package_price snapshot.';

-- Activation check: the active catalog price, or — for orders that recorded it —
-- the previous fixed price of the same package (in-flight orders across the switch).
create or replace function public.bog_fixed_device_package_matches(
  p_device_slots integer,
  p_amount numeric,
  p_package_price text
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $package$
  select p_device_slots is not null
     and p_amount is not null
     and (
       exists (
         select 1
         from public.device_slot_packages package
         where package.subscription_plan = 'premium'
           and package.device_slots = p_device_slots
           and package.price_amount = p_amount
           and package.currency = 'GEL'
           and package.active
           and (
             p_package_price is null
             or case
               when p_package_price ~ '^[1-9][0-9]*$'
                 then p_package_price = package.price_amount::text
               else false
             end
           )
       )
       or (
         -- Previous fixed prices (before migration 041), only with a matching snapshot.
         p_package_price is not null
         and p_package_price ~ '^[1-9][0-9]*$'
         and p_package_price = p_amount::text
         and (
           (p_device_slots = 1 and p_amount = 99)
           or (p_device_slots = 2 and p_amount = 179)
         )
       )
     );
$package$;

revoke all on function public.bog_fixed_device_package_matches(integer, numeric, text)
  from public, anon, authenticated, service_role;

do $postflight$
begin
  if not exists (
    select 1 from public.device_slot_packages
    where subscription_plan = 'premium' and device_slots = 1
      and price_amount = 119 and currency = 'GEL'
  ) or not exists (
    select 1 from public.device_slot_packages
    where subscription_plan = 'premium' and device_slots = 2
      and price_amount = 199 and currency = 'GEL'
  ) or exists (
    select 1 from public.device_slot_packages
    where subscription_plan = 'premium' and price_amount in (99, 179)
  ) then
    raise exception 'Migration 041 postflight failed: premium catalog is not 119/199 GEL';
  end if;
end
$postflight$;

commit;

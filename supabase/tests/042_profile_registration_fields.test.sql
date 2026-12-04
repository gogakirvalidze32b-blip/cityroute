begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values (
  '00000000-0000-0000-0000-000000000f42',
  '00000000-0000-0000-0000-000000000000',
  'authenticated',
  'authenticated',
  'm042-registration@example.test',
  '',
  null,
  '{}',
  '{"full_name":"Nino Beridze","first_name":"Nino","last_name":"Beridze","phone":"+995555123456","city":"რუსთავი"}',
  pg_catalog.now(),
  pg_catalog.now()
);

select is(
  (select full_name from public.profiles where id = '00000000-0000-0000-0000-000000000f42'),
  'Nino Beridze',
  'registration full name is copied from auth metadata'
);
select is(
  (select first_name from public.profiles where id = '00000000-0000-0000-0000-000000000f42'),
  'Nino',
  'registration first name is copied from auth metadata'
);
select is(
  (select last_name from public.profiles where id = '00000000-0000-0000-0000-000000000f42'),
  'Beridze',
  'registration last name is copied from auth metadata'
);
select is(
  (select phone from public.profiles where id = '00000000-0000-0000-0000-000000000f42'),
  '+995555123456',
  'registration phone is copied from auth metadata'
);
select is(
  (select city from public.profiles where id = '00000000-0000-0000-0000-000000000f42'),
  'რუსთავი',
  'registration city is copied from auth metadata'
);

select * from finish();
rollback;

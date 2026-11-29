-- Rollback for 040: removes the two read-only Premium admin functions.
-- No data is touched; 039 (admin_extend_premium, premium_extension_audit) stays.
begin;
drop function if exists public.admin_list_premium_users(text, integer);
drop function if exists public.admin_list_premium_extension_audit(integer, uuid);
commit;

-- =============================================================================
-- UNDO the owner console database part (docs/owner/owner_console.sql).
-- WARNING: this deletes the saved packages, invoices and payment records.
-- The schools' own data (students, fees, ...) is not touched.
-- =============================================================================
begin;
drop trigger if exists zzz_guard_school_plan on public.schools;
drop function if exists public._guard_school_plan();
drop function if exists public.owner_overview();
drop function if exists public.owner_school_detail(uuid);
drop function if exists public.owner_save_subscription(uuid, text, text, jsonb, date, text, text);
drop function if exists public.owner_create_invoice(uuid, text, jsonb);
drop function if exists public.owner_void_invoice(uuid);
drop function if exists public.owner_record_payment(uuid, uuid, bigint, text, date, int, text);
drop function if exists public.owner_get_price_list();
drop function if exists public.owner_save_price_list(jsonb);
drop function if exists public._owner_state(jsonb);
drop function if exists public._owner_quote(uuid);
drop function if exists public._owner_subscription(uuid);
drop function if exists public._owner_students(uuid);
drop function if exists public._owner_only();
drop function if exists public.is_platform_owner();
drop table if exists public.owner_payments;
drop table if exists public.owner_invoices;
drop table if exists public.school_subscriptions;
drop table if exists public.owner_price_list;
drop table if exists public.platform_owners;
commit;
notify pgrst, 'reload schema';
select count(*) as owner_tables_left from information_schema.tables
 where table_schema = 'public'
   and table_name in ('platform_owners','owner_price_list','school_subscriptions','owner_invoices','owner_payments');

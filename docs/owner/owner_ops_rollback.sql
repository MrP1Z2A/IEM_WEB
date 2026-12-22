-- =============================================================================
-- UNDO docs/owner/owner_ops.sql (the technical Owner console and console roles).
-- The Finance console keeps working. Finance staff logins lose access until
-- this is run again (only 'owner' rows count after the role column is gone,
-- so finance rows are removed first).
-- =============================================================================
begin;
drop function if exists public.owner_team_remove(uuid);
drop function if exists public.owner_team_add(text, text);
drop function if exists public.owner_team_list();
drop function if exists public.owner_ops_save_platform(text, int, int);
drop function if exists public.owner_ops_overview();
drop function if exists public._ops_health();
drop function if exists public._ops_last_activity();
drop function if exists public._ops_parents();
drop function if exists public._ops_storage();
drop function if exists public._ops_counts(text, text, int);
drop function if exists public._real_owner_only();
drop function if exists public.platform_role();
delete from public.platform_owners where role <> 'owner';
alter table public.platform_owners drop constraint if exists platform_owners_role_chk;
alter table public.platform_owners drop column if exists role;
commit;
notify pgrst, 'reload schema';
select count(*) as console_people_left from public.platform_owners;

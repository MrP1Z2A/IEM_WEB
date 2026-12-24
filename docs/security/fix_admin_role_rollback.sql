-- UNDO docs/security/fix_admin_role.sql: removes the safety rule and puts back
-- the old role of every profile that script changed.
begin;
drop trigger if exists zz_school_login_role on public.profiles;
drop function if exists public._school_login_role();
drop function if exists public._is_school_admin_login(uuid);
update public.profiles p
   set role = b.old_role
  from public._fix_admin_role_backup b
 where b.profile_id = p.id;
drop table if exists public._fix_admin_role_backup;
commit;
notify pgrst, 'reload schema';
select 'fix_admin_role undone' as result;

-- =============================================================================
-- EMERGENCY LOCKDOWN (step 1 of the login security plan)
-- =============================================================================
-- What this does, in plain words:
--   1. Nobody can call set_admin_delete_password any more (the app never uses it;
--      it let ANYONE set a new delete password without knowing the old one).
--   2. admin_security_settings (the delete-password hashes) can only be read or
--      changed by an owner/admin (read: also staff) of THAT school.
--      Visitors who are not signed in see nothing.
--   3. schools.password_hash can no longer be read from the browser by anyone,
--      and only a school's own owner/admin/staff can change that school.
--   4. The school-password -> delete-password sync trigger keeps working after
--      step 2 (it now runs with the table owner's rights).
--
-- What this does NOT touch (that needs the Phase 0 login change first):
--   * temp_password on students / teachers / student_services
--   * the open policies on students, teachers, parents, profiles
--   Student, teacher and parent logins keep working exactly as before.
--
-- How to run: Supabase dashboard -> SQL Editor -> paste this whole file -> Run.
-- It is safe to run more than once. A ROLLBACK block is at the bottom.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Password functions: take them away from anonymous visitors
-- ---------------------------------------------------------------------------
do $$
declare
  fn record;
begin
  for fn in
    select p.oid::regprocedure as sig, p.proname
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'set_admin_delete_password',
        'verify_admin_delete_password',
        'set_temp_password_timestamp',
        'sync_school_password_to_security'
      )
  loop
    execute format('revoke execute on function %s from public, anon', fn.sig);

    if fn.proname = 'set_admin_delete_password' then
      -- Not used by the app at all: nobody except the database owner may call it.
      execute format('revoke execute on function %s from authenticated', fn.sig);
    end if;
  end loop;
end
$$;

-- The sync trigger writes into admin_security_settings. After step 2 a normal
-- signed-in admin could not do that directly, so let the trigger run with the
-- function owner's rights. Its code is not changed.
do $$
declare
  fn record;
begin
  for fn in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'sync_school_password_to_security'
  loop
    execute format('alter function %s security definer', fn.sig);
    execute format('alter function %s set search_path = public', fn.sig);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. admin_security_settings: same-school owner/admin only
-- ---------------------------------------------------------------------------
do $$
declare
  pol record;
begin
  if to_regclass('public.admin_security_settings') is null then
    raise notice 'admin_security_settings does not exist - skipped';
    return;
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'admin_security_settings'
      and column_name = 'school_id'
  ) then
    raise exception 'admin_security_settings has no school_id column - stop and ask before continuing';
  end if;

  alter table public.admin_security_settings enable row level security;

  -- Remove every existing policy (including the open_access_* ones).
  for pol in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'admin_security_settings'
  loop
    execute format('drop policy %I on public.admin_security_settings', pol.policyname);
  end loop;

  revoke all on public.admin_security_settings from anon;
  grant select, insert, update, delete on public.admin_security_settings to authenticated;

  create policy admin_security_select_same_school
    on public.admin_security_settings
    for select to authenticated
    using (
      school_id = public.current_school_id()
      and public.current_profile_role() in ('owner', 'admin', 'staff')
    );

  create policy admin_security_insert_owner_admin
    on public.admin_security_settings
    for insert to authenticated
    with check (
      school_id = public.current_school_id()
      and public.current_profile_role() in ('owner', 'admin')
    );

  create policy admin_security_update_owner_admin
    on public.admin_security_settings
    for update to authenticated
    using (
      school_id = public.current_school_id()
      and public.current_profile_role() in ('owner', 'admin')
    )
    with check (
      school_id = public.current_school_id()
      and public.current_profile_role() in ('owner', 'admin')
    );

  create policy admin_security_delete_owner
    on public.admin_security_settings
    for delete to authenticated
    using (
      school_id = public.current_school_id()
      and public.current_profile_role() = 'owner'
    );
end
$$;

-- Make sure every school that has a password also has a delete-password row,
-- because the app no longer reads schools.password_hash as a fallback.
insert into public.admin_security_settings (school_id, delete_password_hash)
select s.id, s.password_hash
from public.schools s
where coalesce(trim(s.password_hash), '') <> ''
  and not exists (
    select 1 from public.admin_security_settings a where a.school_id = s.id
  );

-- ---------------------------------------------------------------------------
-- 3. schools: nobody can read password_hash from the browser, and only the
--    school's own owner/admin can change a school
-- ---------------------------------------------------------------------------
-- Note: the login page can create "anonymous" Supabase users, and those count
-- as signed in ("authenticated"). So the rules below apply to signed-in users
-- too, not only to visitors.
do $$
declare
  cols text;
  pol record;
begin
  alter table public.schools enable row level security;

  -- Remove every existing policy (including the open_access_* ones) ...
  for pol in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'schools'
  loop
    execute format('drop policy %I on public.schools', pol.policyname);
  end loop;

  -- ... and put back safe ones.
  -- Reading the public profile (name, logo, about, ...) stays open: the portal
  -- login, LMS and parent app need it. password_hash is hidden by column rights.
  create policy schools_select_public_profile
    on public.schools for select to anon, authenticated
    using (true);

  -- Creating a school: only for yourself (same rule as schools_profiles_setup.sql).
  create policy schools_insert_authenticated
    on public.schools for insert to authenticated
    with check (created_by = auth.uid());

  -- Changing a school: only that school's owner/admin/staff (staff can open
  -- the About School page today, so they keep that).
  create policy schools_update_same_school_staff
    on public.schools for update to authenticated
    using (
      id = public.current_school_id()
      and public.current_profile_role() in ('owner', 'admin', 'staff')
    )
    with check (id = public.current_school_id());

  -- Deleting a school: only that school's owner.
  create policy schools_delete_owner
    on public.schools for delete to authenticated
    using (
      id = public.current_school_id()
      and public.current_profile_role() = 'owner'
    );

  -- Column rights only work once the table-wide right is removed, so remove
  -- everything, then give back what each role needs.
  revoke all on public.schools from anon, authenticated;

  select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
  into cols
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'schools'
    and column_name <> 'password_hash';

  -- Every column except password_hash can be read.
  execute format('grant select (%s) on public.schools to anon, authenticated', cols);
  -- Signed-in users may write (the policies above decide which rows).
  -- password_hash can still be SET by an owner/admin, just never read back.
  grant insert, update, delete on public.schools to authenticated;
end
$$;

commit;

-- ---------------------------------------------------------------------------
-- CHECK (run after the block above; read-only)
-- Expected: every value is false.
-- ---------------------------------------------------------------------------
select
  has_column_privilege('anon', 'public.schools', 'password_hash', 'select') as anon_read_school_password,
  has_column_privilege('anon', 'public.schools', 'password_hash', 'update') as anon_change_school_password,
  has_column_privilege('authenticated', 'public.schools', 'password_hash', 'select') as signed_in_read_school_password,
  has_table_privilege('anon', 'public.admin_security_settings', 'select')  as anon_read_delete_password,
  has_table_privilege('anon', 'public.admin_security_settings', 'update')  as anon_change_delete_password,
  coalesce((
    select bool_or(has_function_privilege('anon', p.oid, 'execute'))
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_admin_delete_password'
  ), false) as anon_run_set_admin_delete_password,
  coalesce((
    select bool_or(has_function_privilege('authenticated', p.oid, 'execute'))
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_admin_delete_password'
  ), false) as signed_in_run_set_admin_delete_password;

-- =============================================================================
-- ROLLBACK (only if something important breaks - this re-opens the hole!)
-- Copy the lines below WITHOUT the leading "-- " and run them.
-- =============================================================================
-- grant all on public.schools to anon, authenticated;
-- create policy open_access_schools_all on public.schools
--   for all to anon, authenticated using (true) with check (true);
-- grant all on public.admin_security_settings to anon;
-- create policy open_access_admin_security_all on public.admin_security_settings
--   for all to anon, authenticated using (true) with check (true);

-- =============================================================================
-- OWNER CONSOLE: archive, restore and delete inactive schools
-- =============================================================================
-- Run AFTER owner_ops.sql (and the security phases). Safe to run more than once.
-- Only the IEM owner (platform_owners.role = 'owner') can use any of this.
--
-- 1. ARCHIVE   (only for a school with no activity for 30+ days)
--      The school is locked at once: nobody can log in (admins, teachers,
--      students, parents), people already logged in are signed out and see no
--      data. NOTHING is deleted, so the school can be restored.
-- 2. RESTORE   (any time before step 3) the school works again as before.
-- 3. DELETE FOR GOOD   (only 30+ days after archiving, after typing the name)
--      KEPT     money records: student_payments (with each student's name
--               stamped on), payment_receipts, cash_records, the payment QR,
--               the receipt files, and your Finance console bills, payments
--               and subscription. The school's name stays so bills still show it.
--      DELETED  everything else of the school: students, teachers, staff,
--               parents, classes, courses, attendance, grades, report cards,
--               homework, messages, notices, calendar, their logins, and their
--               files (the console removes the files right after).
--      All in one step: if anything fails, nothing is deleted.
--
-- Undo: owner_school_archive_rollback.sql (restores archived schools; a school
-- already deleted for good cannot be brought back).
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- Tables (only the owner functions below can read or write them)
-- -----------------------------------------------------------------------------
create table if not exists public.school_archive (
  school_id        uuid primary key references public.schools(id) on delete cascade,
  archived_at      timestamptz not null default now(),
  archived_by      uuid,
  last_activity_at timestamptz,
  purged_at        timestamptz,
  purged_by        uuid,
  purge_counts     jsonb
);

-- Files of a deleted school still waiting to be removed from Storage.
create table if not exists public.school_purge_files (
  school_id uuid not null,
  bucket_id text not null,
  name      text not null,
  added_at  timestamptz not null default now(),
  primary key (bucket_id, name)
);

-- Original storage rules, so the rollback can put them back exactly.
create table if not exists public._school_archive_policy_backup (
  policyname text primary key,
  qual       text not null
);

-- The three lock functions as they were, so the rollback restores them exactly.
create table if not exists public._school_archive_function_backup (
  fn  text primary key,
  def text not null
);
insert into public._school_archive_function_backup (fn, def)
select p.proname, pg_get_functiondef(p.oid)
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('app_school_id', 'app_person', 'current_school_id')
   and pg_get_functiondef(p.oid) not like '%_school_is_archived%'
on conflict (fn) do nothing;

alter table public.school_archive enable row level security;
alter table public.school_purge_files enable row level security;
alter table public._school_archive_policy_backup enable row level security;
alter table public._school_archive_function_backup enable row level security;
revoke all on public.school_archive, public.school_purge_files, public._school_archive_policy_backup,
              public._school_archive_function_backup
  from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- The lock: an archived school's people get no school, so every Phase 3b/3c
-- rule (tables and files) shows them nothing.
-- -----------------------------------------------------------------------------
create or replace function public._school_is_archived(p_school text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select p_school is not null
     and exists (select 1 from public.school_archive a where a.school_id::text = p_school)
$$;

-- Same as Phase 3a, plus: no school while it is archived.
create or replace function public.app_school_id()
returns text
language sql stable security definer set search_path = public
as $$
  select case when public._school_is_archived(x.v) then null else x.v end
    from (select coalesce(
            (select p.school_id::text from public.profiles p where p.id = auth.uid() limit 1),
            (select s.school_id from public.portal_sessions s where s.auth_uid = auth.uid())
          ) as v) x
$$;

-- Same as Phase 3a, plus: nobody while the school is archived.
create or replace function public.app_person()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select case when public._school_is_archived(x.v ->> 'school_id') then null else x.v end
    from (select coalesce(
            (select jsonb_build_object('kind', p.role, 'id', p.id::text,
                                       'school_id', p.school_id::text, 'student_ids', '[]'::jsonb)
               from public.profiles p where p.id = auth.uid() and p.role in ('owner', 'admin', 'staff') limit 1),
            (select jsonb_build_object('kind', s.person_kind, 'id', s.person_id,
                                       'school_id', s.school_id, 'student_ids', to_jsonb(s.student_ids))
               from public.portal_sessions s where s.auth_uid = auth.uid())
          ) as v) x
$$;

-- Same as before, plus: no school while it is archived (older admin functions).
create or replace function public.current_school_id()
returns uuid
language sql stable security definer set search_path = public
as $$
  select p.school_id
    from public.profiles p
   where p.id = auth.uid()
     and not public._school_is_archived(p.school_id::text)
   limit 1
$$;

-- New logins to an archived school are refused with a clear message.
create or replace function public._block_archived_school()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if public._school_is_archived(new.school_id::text) then
    raise exception 'This school has been archived. Please contact IEM to restore it.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists a_block_archived_school on public.profiles;
create trigger a_block_archived_school
  before insert or update of school_id on public.profiles
  for each row execute function public._block_archived_school();

drop trigger if exists a_block_archived_school on public.portal_sessions;
create trigger a_block_archived_school
  before insert or update of school_id on public.portal_sessions
  for each row execute function public._block_archived_school();

-- -----------------------------------------------------------------------------
-- Last activity per school, as {"<school id>": "<time>"}: the newest of
--   * any row the school created (attendance, messages, payments, ...),
--   * portal logins and their last page view,
--   * admin sign-ins and admin sessions still in use.
-- (Replaces the simpler version from owner_ops.sql.)
-- -----------------------------------------------------------------------------
create or replace function public._ops_last_activity()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_out   jsonb := '{}'::jsonb;
  v_part  jsonb;
  v_sql   text;
  v_parts text[] := array[]::text[];
  t       record;
begin
  for t in
    select c.table_name
      from information_schema.columns c
      join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
     where c.table_schema = 'public' and c.column_name = 'created_at' and tb.table_type = 'BASE TABLE'
       and c.table_name not in ('owner_invoices', 'owner_payments', 'school_subscriptions', 'school_archive',
                                'school_purge_files', '_fix_admin_role_backup', 'schools')
       and exists (select 1 from information_schema.columns s
                    where s.table_schema = 'public' and s.table_name = c.table_name and s.column_name = 'school_id')
  loop
    v_parts := v_parts || format(
      'select school_id::text s, max(created_at)::timestamptz t from public.%I where school_id is not null group by 1',
      t.table_name);
  end loop;

  if to_regclass('public.portal_sessions') is not null then
    v_parts := v_parts || 'select school_id s, max(last_seen_at) t from public.portal_sessions where school_id is not null group by 1'::text;
  end if;
  v_parts := v_parts || 'select p.school_id::text s, max(u.last_sign_in_at) t from public.profiles p join auth.users u on u.id = p.id where p.school_id is not null group by 1'::text;
  v_parts := v_parts || $q$select p.school_id::text s,
                                  max(coalesce((to_jsonb(se) ->> 'refreshed_at')::timestamptz,
                                               (to_jsonb(se) ->> 'updated_at')::timestamptz,
                                               (to_jsonb(se) ->> 'created_at')::timestamptz)) t
                             from public.profiles p join auth.sessions se on se.user_id = p.id
                            where p.school_id is not null group by 1$q$::text;

  foreach v_sql in array v_parts loop
    begin
      execute format('select coalesce(jsonb_object_agg(s, t), ''{}''::jsonb) from (%s) q where s is not null and t is not null', v_sql)
        into v_part;
    exception when others then
      v_part := '{}'::jsonb;   -- a table that does not fit is skipped
    end;
    -- keep the later time per school
    select coalesce(jsonb_object_agg(k, to_jsonb(m)), '{}'::jsonb) into v_out
      from (select k, max(v::timestamptz) m
              from (select key k, value #>> '{}' v from jsonb_each(v_out)
                    union all select key, value #>> '{}' from jsonb_each(v_part)) z
             group by k) w;
  end loop;
  return v_out;
end;
$$;

-- -----------------------------------------------------------------------------
-- Files of one school (same matching as the storage estimate in owner_ops.sql:
-- uploader, or a folder named after the school, a student, class or login).
-- Receipts are money records and are never listed.
-- -----------------------------------------------------------------------------
create or replace function public._school_files(p_school uuid)
returns table (bucket_id text, name text)
language plpgsql stable security definer set search_path = public, storage
as $$
declare
  v_ids text := 'select id::text as k, id::text as school from public.schools
                 union all select id::text, school_id::text from public.students where school_id is not null';
begin
  if to_regclass('storage.objects') is null then
    return;
  end if;
  if to_regclass('public.classes') is not null then
    v_ids := v_ids || ' union all select id::text, school_id::text from public.classes where school_id is not null';
  end if;
  if to_regclass('public.profiles') is not null then
    v_ids := v_ids || ' union all select id::text, school_id::text from public.profiles where school_id is not null';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'students' and column_name = 'auth_user_id') then
    v_ids := v_ids || ' union all select auth_user_id::text, school_id::text from public.students where auth_user_id is not null and school_id is not null';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'teachers' and column_name = 'auth_user_id') then
    v_ids := v_ids || ' union all select auth_user_id::text, school_id::text from public.teachers where auth_user_id is not null and school_id is not null';
  end if;
  if to_regclass('public.portal_sessions') is not null then
    v_ids := v_ids || ' union all select auth_uid::text, school_id::text from public.portal_sessions where school_id is not null';
  end if;

  return query execute format($q$
    with ids as (select k, min(school) as school from (%s) s where k is not null group by k),
    objs as (
      select o.id::text as oid, o.bucket_id::text as bucket_id, o.name::text as name,
             coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') as uploader
        from storage.objects o
       where o.bucket_id <> 'payment_receipts'
    ),
    segs as (
      select ob.oid, seg.pos, seg.part
        from objs ob, unnest(string_to_array(ob.name, '/')) with ordinality as seg(part, pos)
    ),
    cands as (
      select oid, 0::bigint as pos, uploader as key from objs where uploader is not null
      union all select oid, pos, regexp_replace(part, '^(class-|school_qrs_)', '') from segs
      union all select oid, pos, split_part(part, '_', 1) from segs
    ),
    hit as (
      select distinct on (c.oid) c.oid, i.school
        from cands c join ids i on i.k = c.key
       order by c.oid, c.pos
    )
    select ob.bucket_id, ob.name
      from objs ob join hit h on h.oid = ob.oid
     where h.school = $1
  $q$, v_ids) using p_school::text;
end;
$$;

-- -----------------------------------------------------------------------------
-- Owner actions
-- -----------------------------------------------------------------------------
create or replace function public.owner_school_archive_list()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public._real_owner_only();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'school_id', a.school_id::text,
             'archived_at', a.archived_at,
             'delete_from', a.archived_at + interval '30 days',
             'last_activity_at', a.last_activity_at,
             'purged_at', a.purged_at,
             'purge_counts', a.purge_counts,
             'files_left', (select count(*) from public.school_purge_files f where f.school_id = a.school_id))
           order by a.archived_at)
      from public.school_archive a), '[]'::jsonb);
end;
$$;

create or replace function public.owner_school_archive(p_school uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_name    text;
  v_created timestamptz;
  v_last    timestamptz;
  v_seen    timestamptz;
begin
  perform public._real_owner_only();
  select s.name, (to_jsonb(s) ->> 'created_at')::timestamptz into v_name, v_created
    from public.schools s where s.id = p_school;
  if v_name is null then
    raise exception 'School not found.' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.school_archive a where a.school_id = p_school) then
    raise exception 'This school is already archived.' using errcode = '22023';
  end if;

  v_last := (public._ops_last_activity() ->> p_school::text)::timestamptz;
  v_seen := greatest(v_last, v_created);   -- a brand-new school counts as active
  if v_seen > now() - interval '30 days' then
    raise exception 'This school was active on %. Only schools with no activity for 30 days can be archived.',
      to_char(v_seen, 'YYYY-MM-DD') using errcode = '22023';
  end if;

  insert into public.school_archive (school_id, archived_by, last_activity_at)
  values (p_school, auth.uid(), v_last);

  -- sign everyone out: portal sessions now, admin sessions at their next refresh
  delete from public.portal_sessions where school_id = p_school::text;
  begin
    delete from auth.sessions se
     where se.user_id in (select p.id from public.profiles p where p.school_id = p_school)
       and se.user_id not in (select o.user_id from public.platform_owners o);
  exception when others then
    null;   -- older auth schema: the lock above still hides all data
  end;

  return public.owner_school_archive_list();
end;
$$;

create or replace function public.owner_school_restore(p_school uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
begin
  perform public._real_owner_only();
  if exists (select 1 from public.school_archive a where a.school_id = p_school and a.purged_at is not null) then
    raise exception 'This school was already deleted for good and cannot be restored.' using errcode = '22023';
  end if;
  delete from public.school_archive where school_id = p_school;
  if not found then
    raise exception 'This school is not archived.' using errcode = '22023';
  end if;
  return public.owner_school_archive_list();
end;
$$;

create or replace function public.owner_school_purge(p_school uuid, p_confirm_name text)
returns jsonb
language plpgsql volatile security definer set search_path = public, storage
as $$
declare
  v_keep    text[] := array['student_payments', 'payment_receipts', 'cash_records', 'school_payment_qrs',
                            'owner_invoices', 'owner_payments', 'school_subscriptions', 'school_archive',
                            'school_purge_files', 'schools', '_fix_admin_role_backup', '_school_archive_policy_backup',
                            '_school_archive_function_backup'];
  v_arch    public.school_archive%rowtype;
  v_name    text;
  v_tables  text[];
  v_todo    text[];
  v_next    text[];
  v_users   uuid[] := '{}';
  v_people  text[] := '{}';
  v_counts  jsonb := '{}'::jsonb;
  v_links   text;
  v_sql     text;
  v_n       integer;
  v_users_deleted integer := 0;
  v_users_kept    integer := 0;
  v_files   integer := 0;
  t         text;
  u         uuid;
begin
  perform public._real_owner_only();

  select * into v_arch from public.school_archive where school_id = p_school for update;
  if v_arch.school_id is null then
    raise exception 'Archive the school first.' using errcode = '22023';
  end if;
  if v_arch.purged_at is not null then
    raise exception 'This school was already deleted.' using errcode = '22023';
  end if;
  if v_arch.archived_at > now() - interval '30 days' then
    raise exception 'This school can be deleted for good from % (30 days after it was archived).',
      to_char(v_arch.archived_at + interval '30 days', 'YYYY-MM-DD') using errcode = '22023';
  end if;
  select s.name into v_name from public.schools s where s.id = p_school;
  if lower(trim(coalesce(p_confirm_name, ''))) <> lower(trim(v_name)) then
    raise exception 'Type the school name exactly to confirm.' using errcode = '22023';
  end if;

  -- Tables to empty: every table with a school_id, except money records.
  select coalesce(array_agg(c.table_name::text order by c.table_name), '{}') into v_tables
    from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
   where c.table_schema = 'public' and c.column_name = 'school_id' and tb.table_type = 'BASE TABLE'
     and c.table_name <> all (v_keep);

  -- Safety: stop if deleting would change a money record through a link.
  select string_agg(format('%s → %s', con.conrelid::regclass, con.confrelid::regclass), ', ') into v_links
    from pg_constraint con
   where con.contype = 'f'
     and con.conrelid::regclass::text in (select 'public.' || k from unnest(v_keep) k union select k from unnest(v_keep) k)
     and con.confrelid::regclass::text in (select 'public.' || k from unnest(v_tables) k union select k from unnest(v_tables) k);
  if v_links is not null then
    raise exception 'Money records are linked to school data (%). Nothing was deleted; ask for help.', v_links
      using errcode = '23503';
  end if;

  -- KEEP money: stamp each payment with the student's name before students go.
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'student_payments' and column_name = 'student_deleted_at')
     and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'student_payments' and column_name = 'student_name') then
    execute $q$
      update public.student_payments p
         set student_name = coalesce(p.student_name, s.name),
             student_email = coalesce(p.student_email, s.email),
             student_deleted_at = coalesce(p.student_deleted_at, now())
        from public.students s
       where s.id::text = p.student_id and s.school_id::text = $1$q$ using p_school::text;
    get diagnostics v_n = row_count;
    v_counts := v_counts || jsonb_build_object('student_payments_kept', v_n);
  end if;

  -- The school's people (record ids) and their logins.
  v_sql := 'select id::text from public.students where school_id::text = $1';
  if to_regclass('public.teachers') is not null then
    v_sql := v_sql || ' union select id::text from public.teachers where school_id::text = $1';
  end if;
  if to_regclass('public.student_services') is not null then
    v_sql := v_sql || ' union select id::text from public.student_services where school_id::text = $1';
  end if;
  execute format('select coalesce(array_agg(x), ''{}'') from (%s) q(x)', v_sql) into v_people using p_school::text;

  v_sql := 'select id from public.profiles where school_id = $1';
  foreach t in array array['students', 'teachers', 'student_services'] loop
    if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'auth_user_id') then
      v_sql := v_sql || format(' union select auth_user_id::uuid from public.%I where school_id::text = $1::text and auth_user_id is not null', t);
    end if;
  end loop;
  if to_regclass('public.portal_sessions') is not null then
    v_sql := v_sql || ' union select auth_uid from public.portal_sessions where school_id = $1::text';
  end if;
  execute format('select coalesce(array_agg(x), ''{}'') from (%s) q(x)', v_sql) into v_users using p_school;

  -- Files to remove from Storage afterwards (the console does that).
  insert into public.school_purge_files (school_id, bucket_id, name)
  select p_school, f.bucket_id, f.name from public._school_files(p_school) f
  on conflict do nothing;
  get diagnostics v_files = row_count;

  -- Rows without a school_id that belong to the school's people or groups.
  if to_regclass('public.portal_credentials') is not null then
    delete from public.portal_credentials where person_id = any (v_people) or school_id = p_school::text;
    get diagnostics v_n = row_count;
    v_counts := v_counts || jsonb_build_object('portal_credentials', v_n);
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'message_group_members' and column_name = 'group_id')
     and to_regclass('public.message_groups') is not null
     and not ('message_group_members' = any (v_tables)) then
    execute 'delete from public.message_group_members where group_id::text in (select id::text from public.message_groups where school_id::text = $1)'
      using p_school::text;
    get diagnostics v_n = row_count;
    v_counts := v_counts || jsonb_build_object('message_group_members', v_n);
  end if;

  -- DELETE: table by table; a table that other data still points to is tried
  -- again after the others. If one never works, everything is undone.
  v_todo := v_tables;
  for i in 1..8 loop
    v_next := '{}';
    foreach t in array v_todo loop
      begin
        execute format('delete from public.%I where school_id::text = $1', t) using p_school::text;
        get diagnostics v_n = row_count;
        if v_n > 0 then
          v_counts := v_counts || jsonb_build_object(t, coalesce((v_counts ->> t)::int, 0) + v_n);
        end if;
      exception when foreign_key_violation then
        v_next := v_next || t;
      end;
    end loop;
    exit when cardinality(v_next) = 0;
    v_todo := v_next;
  end loop;
  if cardinality(v_next) > 0 then
    raise exception 'Could not delete % because other data still points to it. Nothing was deleted.',
      array_to_string(v_next, ', ') using errcode = '23503';
  end if;

  -- Logins: only those not used anywhere else, and never a console login.
  foreach u in array v_users loop
    if exists (select 1 from public.platform_owners o where o.user_id = u)
       or exists (select 1 from public.profiles p where p.id = u and p.school_id is not null and p.school_id <> p_school)
       or exists (select 1 from public.students s where s.auth_user_id::text = u::text)
       or (to_regclass('public.teachers') is not null
           and exists (select 1 from public.teachers tt where tt.auth_user_id::text = u::text)) then
      v_users_kept := v_users_kept + 1;
      continue;
    end if;
    begin
      delete from public.portal_sessions where auth_uid = u;
      delete from public.profiles where id = u;
      delete from auth.users where id = u;
      v_users_deleted := v_users_deleted + 1;
    exception when others then
      v_users_kept := v_users_kept + 1;   -- still referenced somewhere: keep the login
    end;
  end loop;

  -- Keep the school's name for the bills; it can never be logged into again.
  update public.schools set password_hash = null where id = p_school;

  v_counts := v_counts || jsonb_build_object('logins_deleted', v_users_deleted, 'logins_kept', v_users_kept,
                                             'files_to_remove', v_files);
  update public.school_archive
     set purged_at = now(), purged_by = auth.uid(), purge_counts = v_counts
   where school_id = p_school;

  return v_counts;
end;
$$;

-- Files of deleted schools that are still in Storage (forgets the ones already gone).
create or replace function public.owner_school_purge_files(p_school uuid)
returns table (bucket_id text, name text)
language plpgsql volatile security definer set search_path = public, storage
as $$
begin
  perform public._real_owner_only();
  delete from public.school_purge_files f
   where f.school_id = p_school
     and not exists (select 1 from storage.objects o where o.bucket_id = f.bucket_id and o.name = f.name);
  return query
    select f.bucket_id, f.name from public.school_purge_files f
     where f.school_id = p_school order by f.bucket_id, f.name;
end;
$$;

-- -----------------------------------------------------------------------------
-- Storage: the owner may remove exactly the files listed for a deleted school.
-- -----------------------------------------------------------------------------
create or replace function public._owner_purge_file(p_bucket text, p_name text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.school_purge_files f where f.bucket_id = p_bucket and f.name = p_name)
$$;

drop policy if exists owner_purge_files_read on storage.objects;
drop policy if exists owner_purge_files_delete on storage.objects;
create policy owner_purge_files_read on storage.objects
  for select to authenticated
  using ((select public.platform_role()) = 'owner' and public._owner_purge_file(bucket_id, name));
create policy owner_purge_files_delete on storage.objects
  for delete to authenticated
  using ((select public.platform_role()) = 'owner' and public._owner_purge_file(bucket_id, name));

-- Phase 3d's stricter rules for report cards also need to let this through.
do $$
declare
  pol  record;
  v_q  text;
begin
  for pol in
    select policyname, qual, cmd from pg_policies
     where schemaname = 'storage' and tablename = 'objects'
       and policyname in ('private_files_read', 'private_files_delete')
  loop
    if pol.qual like '%_owner_purge_file%' then
      continue;   -- already done
    end if;
    insert into public._school_archive_policy_backup (policyname, qual) values (pol.policyname, pol.qual)
    on conflict (policyname) do update set qual = excluded.qual;
    v_q := format('((%s) or ((select public.platform_role()) = ''owner'' and public._owner_purge_file(bucket_id, name)))', pol.qual);
    execute format('drop policy %I on storage.objects', pol.policyname);
    execute format('create policy %I on storage.objects as restrictive for %s to authenticated using %s',
                   pol.policyname, lower(pol.cmd), v_q);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Permissions
-- -----------------------------------------------------------------------------
revoke execute on function public._block_archived_school()   from public, anon, authenticated;
revoke execute on function public._ops_last_activity()       from public, anon, authenticated;
revoke execute on function public._school_files(uuid)        from public, anon, authenticated;
revoke execute on function public._school_is_archived(text)  from public, anon;
revoke execute on function public._owner_purge_file(text, text) from public, anon;
grant  execute on function public._school_is_archived(text)  to authenticated;
grant  execute on function public._owner_purge_file(text, text) to authenticated;

revoke execute on function public.owner_school_archive_list()            from public, anon;
revoke execute on function public.owner_school_archive(uuid)             from public, anon;
revoke execute on function public.owner_school_restore(uuid)             from public, anon;
revoke execute on function public.owner_school_purge(uuid, text)         from public, anon;
revoke execute on function public.owner_school_purge_files(uuid)         from public, anon;
grant  execute on function public.owner_school_archive_list()            to authenticated;
grant  execute on function public.owner_school_archive(uuid)             to authenticated;
grant  execute on function public.owner_school_restore(uuid)             to authenticated;
grant  execute on function public.owner_school_purge(uuid, text)         to authenticated;
grant  execute on function public.owner_school_purge_files(uuid)         to authenticated;

commit;

notify pgrst, 'reload schema';

-- CHECK (one result): installed = true on every line.
select 'archive table' as part, to_regclass('public.school_archive') is not null as installed
union all select 'login block (profiles)', exists (select 1 from pg_trigger where tgname = 'a_block_archived_school' and tgrelid = 'public.profiles'::regclass)
union all select 'login block (portal)', exists (select 1 from pg_trigger where tgname = 'a_block_archived_school' and tgrelid = 'public.portal_sessions'::regclass)
union all select 'file removal rule', exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'owner_purge_files_delete');

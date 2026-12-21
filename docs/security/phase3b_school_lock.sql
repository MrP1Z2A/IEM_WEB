-- =============================================================================
-- PHASE 3b: "OWN SCHOOL ONLY" LOCK (tables)
-- =============================================================================
-- What it does, in plain words:
--   Today ~33 tables say "anyone on the internet may read and change every row".
--   After this script, a row can only be read or changed by someone who is
--   logged in AND belongs to the same school as the row:
--     * admins / owners / staff   -> their school from `profiles`
--     * students / teachers / student-service / parents
--                                 -> their school from `portal_sessions` (Phase 3a)
--   Visitors who are not logged in get nothing (the school list on the login
--   page still works: `schools` is not touched here).
--
-- Not in this step (Phase 3c): limits INSIDE a school (e.g. a student editing
-- grades). Today anyone can do that from anywhere; after 3b only people from
-- that same school can.
--
-- BEFORE YOU RUN IT
--   1. The app update from this pull request must be live on iemsms.com.
--   2. Log in once as a student and once as a parent on iemsms.com, then run
--        select person_kind, count(*) from public.portal_sessions group by 1;
--      You should see those logins. If the table is empty, STOP: logins are
--      not creating sessions yet and this lock would show empty pages.
--
-- AFTER YOU RUN IT
--   Everyone who logged in before the update is asked once to log in again.
--   If anything looks wrong, run phase3b_rollback.sql: it reopens everything
--   exactly as open as before, in one step.
--
-- Safe to run more than once. Runs as one transaction: all or nothing.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------

-- The caller's school as uuid (null when there is none or it is not a uuid).
-- Used for uuid columns so the database can use its school_id indexes.
create or replace function public.app_school_uuid()
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v text := public.app_school_id();
begin
  if v is null then
    return null;
  end if;
  return v::uuid;
exception when invalid_text_representation then
  return null;
end;
$$;

revoke execute on function public.app_school_uuid() from public, anon;
grant execute on function public.app_school_uuid() to authenticated;

-- New rows that do not say which school they belong to get the caller's school,
-- so older screens that forget `school_id` keep working instead of failing.
create or replace function public._fill_school_id()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school text;
begin
  if to_jsonb(new) ->> 'school_id' is null then
    v_school := public.app_school_id();
    if v_school is not null then
      new := jsonb_populate_record(new, jsonb_build_object('school_id', v_school));
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public._fill_school_id() from public, anon, authenticated;

-- Lets the app know the lock is on, so it asks people who logged in the old
-- way to log in again (instead of showing them empty pages). Says nothing else.
create or replace function public.school_lock_active()
returns boolean
language sql
immutable
as $$ select true $$;

grant execute on function public.school_lock_active() to anon, authenticated;

-- -----------------------------------------------------------------------------
-- The lock, table by table
-- -----------------------------------------------------------------------------
do $$
declare
  t        text;
  v_type   text;
  v_expr   text;
  pol      record;
  v_tables text[] := array[
    'attendance_records', 'cash_records', 'class_announcements',
    'class_course_students', 'class_course_teachers', 'class_courses', 'classes',
    'events', 'exam_grades', 'exams', 'homework_assignments',
    'homework_submissions', 'live_calendar_events', 'live_intel',
    'message_groups', 'messages', 'notice_board', 'parent_announcements',
    'parent_inquiries', 'parents', 'payment_receipts', 'report_cards',
    'resources_buckets', 'school_payment_qrs', 'student_achievements',
    'student_activities', 'student_payments', 'student_services', 'students',
    'teachers'
  ];
begin
  foreach t in array v_tables loop
    if to_regclass('public.' || t) is null then
      raise notice 'skipped % (table does not exist)', t;
      continue;
    end if;

    select format_type(a.atttypid, a.atttypmod)
      into v_type
      from pg_attribute a
     where a.attrelid = ('public.' || t)::regclass
       and a.attname = 'school_id'
       and not a.attisdropped;

    if v_type is null then
      raise exception 'table % has no school_id column; nothing was changed', t;
    end if;

    v_expr := case
      when v_type = 'uuid' then 'school_id = (select public.app_school_uuid())'
      else 'school_id::text = (select public.app_school_id())'
    end;

    -- remove every existing policy (the "open to everyone" ones)
    for pol in
      select policyname from pg_policies where schemaname = 'public' and tablename = t
    loop
      execute format('drop policy %I on public.%I', pol.policyname, t);
    end loop;

    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using (%s) with check (%s)',
      'school_lock_' || t, t, v_expr, v_expr);

    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);

    execute format('drop trigger if exists aa_fill_school_id on public.%I', t);
    execute format(
      'create trigger aa_fill_school_id before insert on public.%I '
      'for each row execute function public._fill_school_id()', t);
  end loop;
end;
$$;

-- message_group_members has no school_id: it belongs to the school of its group.
do $$
declare
  pol record;
begin
  if to_regclass('public.message_group_members') is null then
    return;
  end if;

  for pol in
    select policyname from pg_policies
     where schemaname = 'public' and tablename = 'message_group_members'
  loop
    execute format('drop policy %I on public.message_group_members', pol.policyname);
  end loop;

  alter table public.message_group_members enable row level security;

  create policy school_lock_message_group_members
    on public.message_group_members
    for all to authenticated
    using (exists (
      select 1 from public.message_groups g
       where g.id::text = message_group_members.group_id::text
         and g.school_id::text = (select public.app_school_id())))
    with check (exists (
      select 1 from public.message_groups g
       where g.id::text = message_group_members.group_id::text
         and g.school_id::text = (select public.app_school_id())));

  revoke all on public.message_group_members from anon;
  grant select, insert, update, delete on public.message_group_members to authenticated;
end;
$$;

-- profiles: read your own row and the people of your school. Nobody writes
-- profiles from the browser (sign-up and "join school" use database functions),
-- so no one can make themselves an owner of another school.
do $$
declare
  pol record;
begin
  for pol in
    select policyname from pg_policies where schemaname = 'public' and tablename = 'profiles'
  loop
    execute format('drop policy %I on public.profiles', pol.policyname);
  end loop;
end;
$$;

alter table public.profiles enable row level security;

create policy school_lock_profiles_read
  on public.profiles
  for select to authenticated
  using (id = auth.uid() or school_id = (select public.app_school_uuid()));

revoke all on public.profiles from anon;
revoke insert, update, delete, truncate on public.profiles from authenticated;
grant select on public.profiles to authenticated;

commit;

notify pgrst, 'reload schema';

-- -----------------------------------------------------------------------------
-- CHECK (one result). Every row should say locked = true.
-- -----------------------------------------------------------------------------
select c.relname                                                    as table_name,
       c.relrowsecurity                                             as rls_on,
       has_table_privilege('anon', c.oid, 'select')                 as anon_can_read,
       (select string_agg(p.policyname, ', ') from pg_policies p
         where p.schemaname = 'public' and p.tablename = c.relname) as policies,
       c.relrowsecurity
         and not has_table_privilege('anon', c.oid, 'select')
         and not exists (select 1 from pg_policies p
                          where p.schemaname = 'public' and p.tablename = c.relname
                            and p.policyname not like 'school_lock_%') as locked
from pg_class c
join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
where c.relkind = 'r'
  and c.relname in (
    'attendance_records', 'cash_records', 'class_announcements',
    'class_course_students', 'class_course_teachers', 'class_courses', 'classes',
    'events', 'exam_grades', 'exams', 'homework_assignments',
    'homework_submissions', 'live_calendar_events', 'live_intel',
    'message_group_members', 'message_groups', 'messages', 'notice_board',
    'parent_announcements', 'parent_inquiries', 'parents', 'payment_receipts',
    'profiles', 'report_cards', 'resources_buckets', 'school_payment_qrs',
    'student_achievements', 'student_activities', 'student_payments',
    'student_services', 'students', 'teachers')
order by locked, table_name;

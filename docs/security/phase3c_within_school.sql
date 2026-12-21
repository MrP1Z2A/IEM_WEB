-- =============================================================================
-- PHASE 3c: LIMITS INSIDE A SCHOOL ("each person sees what is theirs")
-- =============================================================================
-- Phase 3b made every table "own school only". This adds a second layer on top:
--
--   Admin / owner / staff / student-service  everything in their school (as today)
--   Teacher   everything about teaching (classes, exams, grades, attendance,
--             homework, students); NOT money (payments, receipts, cash book)
--   Student   school-wide notices, classes, exams and homework; but only THEIR
--             OWN grades, attendance, report cards, homework, payments, profile
--   Parent    the same, for THEIR CHILDREN only
--
--   Only admins/staff can change student, teacher and staff records, money
--   records, notices and events. Teachers can change teaching records.
--   A student can change only their own picture; a parent can only attach a
--   receipt to their child's payment.
--
--   Messages: you see only conversations you are part of (direct messages you
--   sent or received, and groups you belong to). Admins/staff still see all
--   (the Messages Oversight page).
--
-- How: each rule is a "restrictive" policy. It is checked IN ADDITION to the
-- Phase 3b school rule, so nothing here can widen access. To undo, run
-- phase3c_rollback.sql: it removes these extra rules and leaves Phase 3b on.
--
-- BEFORE YOU RUN IT: the app update from this pull request must be live
-- (students' contact lists and class pages use the new student directory).
-- Safe to run more than once. Runs as one transaction: all or nothing.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Who is the caller? (small helpers used by the rules below)
-- -----------------------------------------------------------------------------

create or replace function public.app_kind()
returns text
language sql stable security definer set search_path = public
as $$ select public.app_person() ->> 'kind' $$;

-- admins, owners, staff and student-service staff: the whole school
create or replace function public.app_is_staff()
returns boolean
language sql stable security definer set search_path = public
as $$ select coalesce(public.app_kind() in ('owner', 'admin', 'staff', 'student_service'), false) $$;

-- admins, owners, staff: may read every message (Messages Oversight)
create or replace function public.app_is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$ select coalesce(public.app_kind() in ('owner', 'admin', 'staff'), false) $$;

create or replace function public.app_is_teacher()
returns boolean
language sql stable security definer set search_path = public
as $$ select coalesce(public.app_kind() = 'teacher', false) $$;

-- staff or teacher
create or replace function public.app_can_teach()
returns boolean
language sql stable security definer set search_path = public
as $$ select coalesce(public.app_kind() in ('owner', 'admin', 'staff', 'student_service', 'teacher'), false) $$;

-- students the caller may see personal records of: a student -> themselves,
-- a parent -> their children, everyone else -> none (staff/teachers are
-- allowed by the rules above instead)
create or replace function public.app_student_ids()
returns text[]
language sql stable security definer set search_path = public
as $$
  select case public.app_kind()
           when 'student' then array[public.app_person() ->> 'id']
           when 'parent'  then coalesce(array(select jsonb_array_elements_text(public.app_person() -> 'student_ids')), '{}')
           else '{}'::text[]
         end
$$;

-- the parent's email (lower case), or null
create or replace function public.app_parent_email()
returns text
language sql stable security definer set search_path = public
as $$ select case when public.app_kind() = 'parent' then lower(public.app_person() ->> 'id') end $$;

-- the ids the caller uses in messages
--   student / teacher / student-service: their record id
--   parent: parent:<school id>:<email> for each school their children are in
create or replace function public.app_messaging_ids()
returns text[]
language plpgsql stable security definer set search_path = public
as $$
declare
  v_person jsonb := public.app_person();
  v_kind   text  := v_person ->> 'kind';
  v_ids    text[];
begin
  if v_kind in ('student', 'teacher', 'student_service') then
    return array[v_person ->> 'id'];
  elsif v_kind = 'parent' then
    select coalesce(array_agg(distinct 'parent:' || sid || ':' || lower(v_person ->> 'id')), '{}')
      into v_ids
      from (
        select v_person ->> 'school_id' as sid
        union
        select s.school_id::text from public.students s
         where s.id::text in (select jsonb_array_elements_text(v_person -> 'student_ids'))
      ) x
     where sid is not null;
    return v_ids;
  end if;
  return '{}'::text[];
end;
$$;

-- message groups the caller created or belongs to
create or replace function public.app_group_ids()
returns text[]
language sql stable security definer set search_path = public
as $$
  select coalesce(array_agg(distinct gid), '{}')
  from (
    select g.id::text as gid from public.message_groups g
     where g.created_by::text = any(public.app_messaging_ids())
    union
    select m.group_id::text from public.message_group_members m
     where m.user_id::text = any(public.app_messaging_ids())
  ) x
$$;

-- message groups the caller created
create or replace function public.app_created_group_ids()
returns text[]
language sql stable security definer set search_path = public
as $$
  select coalesce(array_agg(g.id::text), '{}') from public.message_groups g
   where g.created_by::text = any(public.app_messaging_ids())
$$;

do $$
declare f text;
begin
  foreach f in array array['app_kind', 'app_is_staff', 'app_is_admin', 'app_is_teacher',
                           'app_can_teach', 'app_student_ids', 'app_parent_email',
                           'app_messaging_ids', 'app_group_ids', 'app_created_group_ids'] loop
    execute format('revoke execute on function public.%I() from public, anon', f);
    execute format('grant execute on function public.%I() to authenticated', f);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. A safe student list for students (contacts, class pages): names, emails
--    and pictures only; no birthdays, phone numbers, addresses or parents.
-- -----------------------------------------------------------------------------
create or replace function public.school_student_directory(p_class_id text default null)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id::text,
           'name', s.name,
           'email', s.email,
           'avatar', to_jsonb(s) ->> 'avatar',
           'studentschool_id', to_jsonb(s) ->> 'studentschool_id')
           order by s.name), '[]'::jsonb)
  from public.students s
  where public.app_school_id() is not null
    and s.school_id::text = public.app_school_id()
    and (p_class_id is null
         or coalesce(to_jsonb(s) -> 'assigned_class_ids', '[]'::jsonb) ? p_class_id)
$$;

revoke execute on function public.school_student_directory(text) from public, anon;
grant execute on function public.school_student_directory(text) to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Column guard: people who are not staff may change only some columns
--    (a student: their picture; a parent: the receipt on a payment).
--    Changes made inside database functions (e.g. deleting a student) are not
--    affected.
-- -----------------------------------------------------------------------------
create or replace function public._guard_columns()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_allowed text[] := array['updated_at'] || coalesce(tg_argv::text[], '{}');
begin
  if current_user <> 'authenticated' or public.app_is_staff() then
    return new;
  end if;
  -- teachers may change teaching records freely; the guard only limits
  -- students and parents there (argument list starts with 'teachers_ok')
  if 'teachers_ok' = any(v_allowed) and public.app_is_teacher() then
    return new;
  end if;
  if (to_jsonb(new) - v_allowed) is distinct from (to_jsonb(old) - v_allowed) then
    raise exception 'You are not allowed to change these details.' using errcode = '42501';
  end if;
  if tg_table_name = 'student_payments'
     and (to_jsonb(new) ->> 'receipt_status') is distinct from (to_jsonb(old) ->> 'receipt_status')
     and (to_jsonb(new) ->> 'receipt_status') is distinct from 'pending_verification' then
    raise exception 'A receipt can only be sent for checking.' using errcode = '42501';
  end if;
  return new;
end;
$$;

do $$
begin
  if to_regclass('public.students') is not null then
    drop trigger if exists zzz_guard_columns on public.students;
    create trigger zzz_guard_columns before update on public.students
      for each row execute function public._guard_columns('avatar');
  end if;
  if to_regclass('public.student_payments') is not null then
    drop trigger if exists zzz_guard_columns on public.student_payments;
    create trigger zzz_guard_columns before update on public.student_payments
      for each row execute function public._guard_columns('receipt_url', 'receipt_status', 'receipt_uploaded_at');
  end if;
  if to_regclass('public.homework_submissions') is not null then
    drop trigger if exists zzz_guard_columns on public.homework_submissions;
    create trigger zzz_guard_columns before update on public.homework_submissions
      for each row execute function public._guard_columns(
        'teachers_ok', 'submission_url', 'comment', 'status', 'submitted_at', 'file_name', 'file_url');
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. The rules, table by table
-- -----------------------------------------------------------------------------
create or replace function pg_temp.within_school(
  p_table text, p_select text, p_insert text, p_update text, p_delete text)
returns void
language plpgsql
as $$
declare pol record;
begin
  if to_regclass('public.' || p_table) is null then
    raise notice 'skipped % (table does not exist)', p_table;
    return;
  end if;
  for pol in
    select policyname from pg_policies
     where schemaname = 'public' and tablename = p_table and policyname like 'within_school_%'
  loop
    execute format('drop policy %I on public.%I', pol.policyname, p_table);
  end loop;
  execute format('create policy %I on public.%I as restrictive for select to authenticated using (%s)',
                 'within_school_read_' || p_table, p_table, p_select);
  execute format('create policy %I on public.%I as restrictive for insert to authenticated with check (%s)',
                 'within_school_add_' || p_table, p_table, p_insert);
  execute format('create policy %I on public.%I as restrictive for update to authenticated using (%s) with check (%s)',
                 'within_school_change_' || p_table, p_table, p_update, p_update);
  execute format('create policy %I on public.%I as restrictive for delete to authenticated using (%s)',
                 'within_school_remove_' || p_table, p_table, p_delete);
end;
$$;

do $$
declare
  t        text;
  staff    text := '(select public.app_is_staff())';
  admin    text := '(select public.app_is_admin())';
  teach    text := '(select public.app_can_teach())';
  everyone text := 'true';
  own_sid  text := 'student_id::text = any((select public.app_student_ids())::text[])';
  msg_ids  text := '(select public.app_messaging_ids())::text[]';
  groups   text := '(select public.app_group_ids())::text[]';
begin
  -- notices, events, payment QR codes: everyone reads, staff changes
  foreach t in array array['events', 'notice_board', 'parent_announcements', 'live_intel',
                           'school_payment_qrs'] loop
    perform pg_temp.within_school(t, everyone, staff, staff, staff);
  end loop;

  -- classes, courses, exams, homework, resources, class announcements, calendar:
  -- everyone reads, teachers and staff change
  foreach t in array array['classes', 'class_courses', 'class_course_teachers', 'exams',
                           'homework_assignments', 'resources_buckets', 'class_announcements',
                           'live_calendar_events', 'student_activities'] loop
    perform pg_temp.within_school(t, everyone, teach, teach, teach);
  end loop;

  -- personal school records: teachers/staff, or the student / their parent reads
  foreach t in array array['attendance_records', 'exam_grades', 'report_cards',
                           'student_achievements', 'class_course_students'] loop
    perform pg_temp.within_school(t, format('%s or %s', teach, own_sid), teach, teach, teach);
  end loop;

  -- homework handed in: the student hands in and edits their own
  perform pg_temp.within_school('homework_submissions',
    format('%s or %s', teach, own_sid),
    format('%s or %s', teach, own_sid),
    format('%s or %s', teach, own_sid),
    teach);

  -- money: staff only; the student / parent reads their own, and a parent can
  -- attach a receipt (columns limited by the guard above)
  perform pg_temp.within_school('student_payments',
    format('%s or %s', staff, own_sid), staff, format('%s or %s', staff, own_sid), staff);
  perform pg_temp.within_school('payment_receipts',
    format('%s or %s', staff, own_sid), format('%s or %s', staff, own_sid), staff, staff);
  perform pg_temp.within_school('cash_records', staff, staff, staff, staff);
  perform pg_temp.within_school('parents', teach, staff, staff, staff);

  -- people
  perform pg_temp.within_school('students',
    format('%s or id::text = any((select public.app_student_ids())::text[])', teach),
    staff,
    format('%s or (id::text = any((select public.app_student_ids())::text[]) and (select public.app_kind()) = ''student'')', staff),
    staff);
  perform pg_temp.within_school('teachers', everyone, staff, staff, staff);
  perform pg_temp.within_school('student_services', everyone, staff, staff, staff);

  -- parent questions: a parent sees and sends their own
  perform pg_temp.within_school('parent_inquiries',
    format('%s or lower(parent_email) = (select public.app_parent_email())', staff),
    format('%s or lower(parent_email) = (select public.app_parent_email())', staff),
    staff, staff);

  -- messages: only your own conversations (admins/staff see all)
  perform pg_temp.within_school('messages',
    format('%1$s or sender_id::text = any(%2$s) or receiver_id::text = any(%2$s) or group_id::text = any(%3$s)', admin, msg_ids, groups),
    format('%1$s or (sender_id::text = any(%2$s) and (group_id is null or group_id::text = any(%3$s)))', admin, msg_ids, groups),
    format('%1$s or sender_id::text = any(%2$s) or receiver_id::text = any(%2$s) or group_id::text = any(%3$s)', admin, msg_ids, groups),
    format('%1$s or sender_id::text = any(%2$s)', admin, msg_ids));

  -- groups: teachers keep the whole list (one-click class chats need it);
  -- students and parents see the groups they created or belong to
  perform pg_temp.within_school('message_groups',
    format('%1$s or created_by::text = any(%2$s) or id::text = any(%3$s)', teach, msg_ids, groups),
    format('%1$s or created_by::text = any(%2$s)', teach, msg_ids),
    format('%1$s or created_by::text = any(%2$s)', teach, msg_ids),
    format('%1$s or created_by::text = any(%2$s)', teach, msg_ids));
  perform pg_temp.within_school('message_group_members',
    format('%1$s or group_id::text = any(%2$s)', teach, groups),
    format('%1$s or group_id::text = any(%2$s)', teach, groups),
    format('%1$s or group_id::text = any((select public.app_created_group_ids())::text[])', teach),
    format('%1$s or user_id::text = any(%2$s) or group_id::text = any((select public.app_created_group_ids())::text[])', teach, msg_ids));
end;
$$;

commit;

notify pgrst, 'reload schema';

-- -----------------------------------------------------------------------------
-- CHECK (one result): each table should show 4 within_school rules.
-- -----------------------------------------------------------------------------
select tablename,
       count(*) filter (where policyname like 'within_school_%') as within_school_rules,
       count(*) filter (where policyname like 'school_lock_%')   as school_lock_rules
from pg_policies
where schemaname = 'public'
  and (policyname like 'within_school_%' or policyname like 'school_lock_%')
group by tablename
order by within_school_rules, tablename;

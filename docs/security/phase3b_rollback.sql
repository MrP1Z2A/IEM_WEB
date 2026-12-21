-- =============================================================================
-- PHASE 3b ROLLBACK: reopen everything as it was before the lock
-- =============================================================================
-- Use only if something stops working after phase3b_school_lock.sql or
-- phase3b_storage_lock.sql. It puts back the old "open to everyone" rules, so
-- the app behaves exactly as before. Logins (Phase 1 / 3a) are not touched.
-- Run PART 1 to undo the table lock, PART 2 to undo the storage lock.
-- =============================================================================

-- ------------------------------- PART 1: tables ------------------------------
begin;

do $$
declare
  t   text;
  pol record;
begin
  foreach t in array array[
    'attendance_records', 'cash_records', 'class_announcements',
    'class_course_students', 'class_course_teachers', 'class_courses', 'classes',
    'events', 'exam_grades', 'exams', 'homework_assignments',
    'homework_submissions', 'live_calendar_events', 'live_intel',
    'message_group_members', 'message_groups', 'messages', 'notice_board',
    'parent_announcements', 'parent_inquiries', 'parents', 'payment_receipts',
    'profiles', 'report_cards', 'resources_buckets', 'school_payment_qrs',
    'student_achievements', 'student_activities', 'student_payments',
    'student_services', 'students', 'teachers'
  ] loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;

    for pol in
      select policyname from pg_policies
       where schemaname = 'public' and tablename = t and policyname like 'school_lock_%'
    loop
      execute format('drop policy %I on public.%I', pol.policyname, t);
    end loop;

    execute format('drop policy if exists %I on public.%I', 'open_access_' || t, t);
    execute format(
      'create policy %I on public.%I for all to anon, authenticated using (true) with check (true)',
      'open_access_' || t, t);
    execute format('grant select, insert, update, delete on public.%I to anon, authenticated', t);
    execute format('drop trigger if exists aa_fill_school_id on public.%I', t);
  end loop;
end;
$$;

-- the app goes back to "sessions optional"
drop function if exists public.school_lock_active();

commit;

notify pgrst, 'reload schema';

-- ------------------------------- PART 2: storage -----------------------------
-- (run on its own if only the storage lock should be undone)
begin;

drop policy if exists school_lock_files_read    on storage.objects;
drop policy if exists school_lock_files_upload  on storage.objects;
drop policy if exists school_lock_files_replace on storage.objects;
drop policy if exists school_lock_files_delete  on storage.objects;

drop policy if exists open_files_read    on storage.objects;
drop policy if exists open_files_upload  on storage.objects;
drop policy if exists open_files_replace on storage.objects;
drop policy if exists open_files_delete  on storage.objects;

create policy open_files_read on storage.objects for select to anon, authenticated
  using (bucket_id in ('announcements', 'class_image', 'class_timetable', 'course_profile',
                       'exam_files', 'homework_files', 'homework-submissions', 'notice_files',
                       'payment_receipts', 'profiles', 'report_cards', 'resources',
                       'student_profile'));
create policy open_files_upload on storage.objects for insert to anon, authenticated
  with check (bucket_id in ('announcements', 'class_image', 'class_timetable', 'course_profile',
                            'exam_files', 'homework_files', 'homework-submissions', 'notice_files',
                            'payment_receipts', 'profiles', 'report_cards', 'resources',
                            'student_profile'));
create policy open_files_replace on storage.objects for update to anon, authenticated
  using (bucket_id in ('announcements', 'class_image', 'class_timetable', 'course_profile',
                       'exam_files', 'homework_files', 'homework-submissions', 'notice_files',
                       'payment_receipts', 'profiles', 'report_cards', 'resources',
                       'student_profile'));
create policy open_files_delete on storage.objects for delete to anon, authenticated
  using (bucket_id in ('announcements', 'class_image', 'class_timetable', 'course_profile',
                       'exam_files', 'homework_files', 'homework-submissions', 'notice_files',
                       'payment_receipts', 'profiles', 'report_cards', 'resources',
                       'student_profile'));

commit;

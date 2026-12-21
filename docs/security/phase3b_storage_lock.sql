-- =============================================================================
-- PHASE 3b: STORAGE LOCK (uploaded files)
-- =============================================================================
-- Today anyone on the internet can upload, overwrite and delete files in the
-- school buckets (receipts, report cards, homework, photos...).
--
-- After this script, only people who are logged in AND belong to a school can
-- upload, replace, delete or list files. Opening a file by its link keeps
-- working exactly as today, so pictures and PDFs already shown in the app are
-- not affected. (Making the sensitive buckets fully private comes in Phase 3c.)
--
-- Run it AFTER phase3b_school_lock.sql has worked for a day or two.
-- Safe to run more than once. ROLLBACK: phase3b_rollback.sql (part 2).
-- =============================================================================

begin;

do $$
declare
  pol record;
begin
  -- remove every existing file policy (all of them are "open" ones)
  for pol in
    select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects'
  loop
    execute format('drop policy %I on storage.objects', pol.policyname);
  end loop;
end;
$$;

create policy school_lock_files_read on storage.objects
  for select to authenticated
  using (bucket_id in ('announcements', 'class_image', 'class_timetable', 'course_profile',
                       'exam_files', 'homework_files', 'homework-submissions', 'notice_files',
                       'payment_receipts', 'profiles', 'report_cards', 'resources',
                       'student_profile')
         and (select public.app_school_id()) is not null);

create policy school_lock_files_upload on storage.objects
  for insert to authenticated
  with check (bucket_id in ('announcements', 'class_image', 'class_timetable', 'course_profile',
                            'exam_files', 'homework_files', 'homework-submissions', 'notice_files',
                            'payment_receipts', 'profiles', 'report_cards', 'resources',
                            'student_profile')
              and (select public.app_school_id()) is not null);

create policy school_lock_files_replace on storage.objects
  for update to authenticated
  using (bucket_id in ('announcements', 'class_image', 'class_timetable', 'course_profile',
                       'exam_files', 'homework_files', 'homework-submissions', 'notice_files',
                       'payment_receipts', 'profiles', 'report_cards', 'resources',
                       'student_profile')
         and (select public.app_school_id()) is not null)
  with check (bucket_id in ('announcements', 'class_image', 'class_timetable', 'course_profile',
                            'exam_files', 'homework_files', 'homework-submissions', 'notice_files',
                            'payment_receipts', 'profiles', 'report_cards', 'resources',
                            'student_profile')
              and (select public.app_school_id()) is not null);

create policy school_lock_files_delete on storage.objects
  for delete to authenticated
  using (bucket_id in ('announcements', 'class_image', 'class_timetable', 'course_profile',
                       'exam_files', 'homework_files', 'homework-submissions', 'notice_files',
                       'payment_receipts', 'profiles', 'report_cards', 'resources',
                       'student_profile')
         and (select public.app_school_id()) is not null);

commit;

-- CHECK (one result): should list exactly the four school_lock_files_* policies.
select policyname, cmd, roles::text
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
order by policyname;

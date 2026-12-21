-- =============================================================================
-- PHASE 3b pre-check (READ-ONLY, one result table, counts only)
-- =============================================================================
-- Phase 3b will show each signed-in person only the rows of their own school.
-- Rows without a valid school_id would then be invisible to everyone, and an
-- admin/staff account without a school would be locked out. This counts both.
-- It changes nothing and returns no names or data.
-- =============================================================================

select check_name, value from (
  select 'portal sessions created so far' as check_name, (select count(*) from public.portal_sessions)::text as value
  union all
  select 'portal sessions by kind', coalesce((select string_agg(person_kind || '=' || n, ', ') from (select person_kind, count(*) n from public.portal_sessions group by 1) k), 'none')
  union all
  select 'admin/owner/staff profiles with NO school', (select count(*) from public.profiles where role in ('owner', 'admin', 'staff') and school_id is null)::text
  union all
  select 'profiles by role', (select string_agg(coalesce(role, 'null') || '=' || n, ', ') from (select role, count(*) n from public.profiles group by 1) r)
  union all
  select 'student-service staff with a login but no school in their profile', (select count(*) from public.student_services x left join public.profiles p on p.id = x.auth_user_id where x.auth_user_id is not null and p.school_id is null)::text
  union all
  select 'message group members whose group has no school', (select count(*) from public.message_group_members m left join public.message_groups g on g.id::text = m.group_id::text where g.school_id is null)::text
  union all
  select 'attendance_records: rows with no school_id', (select count(*) from public.attendance_records where school_id is null)::text
  union all
  select 'attendance_records: rows whose school_id is not a real school', (select count(*) from public.attendance_records x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'cash_records: rows with no school_id', (select count(*) from public.cash_records where school_id is null)::text
  union all
  select 'cash_records: rows whose school_id is not a real school', (select count(*) from public.cash_records x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'class_announcements: rows with no school_id', (select count(*) from public.class_announcements where school_id is null)::text
  union all
  select 'class_announcements: rows whose school_id is not a real school', (select count(*) from public.class_announcements x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'class_course_students: rows with no school_id', (select count(*) from public.class_course_students where school_id is null)::text
  union all
  select 'class_course_students: rows whose school_id is not a real school', (select count(*) from public.class_course_students x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'class_course_teachers: rows with no school_id', (select count(*) from public.class_course_teachers where school_id is null)::text
  union all
  select 'class_course_teachers: rows whose school_id is not a real school', (select count(*) from public.class_course_teachers x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'class_courses: rows with no school_id', (select count(*) from public.class_courses where school_id is null)::text
  union all
  select 'class_courses: rows whose school_id is not a real school', (select count(*) from public.class_courses x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'classes: rows with no school_id', (select count(*) from public.classes where school_id is null)::text
  union all
  select 'classes: rows whose school_id is not a real school', (select count(*) from public.classes x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'events: rows with no school_id', (select count(*) from public.events where school_id is null)::text
  union all
  select 'events: rows whose school_id is not a real school', (select count(*) from public.events x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'exam_grades: rows with no school_id', (select count(*) from public.exam_grades where school_id is null)::text
  union all
  select 'exam_grades: rows whose school_id is not a real school', (select count(*) from public.exam_grades x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'exams: rows with no school_id', (select count(*) from public.exams where school_id is null)::text
  union all
  select 'exams: rows whose school_id is not a real school', (select count(*) from public.exams x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'homework_assignments: rows with no school_id', (select count(*) from public.homework_assignments where school_id is null)::text
  union all
  select 'homework_assignments: rows whose school_id is not a real school', (select count(*) from public.homework_assignments x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'homework_submissions: rows with no school_id', (select count(*) from public.homework_submissions where school_id is null)::text
  union all
  select 'homework_submissions: rows whose school_id is not a real school', (select count(*) from public.homework_submissions x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'live_calendar_events: rows with no school_id', (select count(*) from public.live_calendar_events where school_id is null)::text
  union all
  select 'live_calendar_events: rows whose school_id is not a real school', (select count(*) from public.live_calendar_events x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'live_intel: rows with no school_id', (select count(*) from public.live_intel where school_id is null)::text
  union all
  select 'live_intel: rows whose school_id is not a real school', (select count(*) from public.live_intel x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'message_groups: rows with no school_id', (select count(*) from public.message_groups where school_id is null)::text
  union all
  select 'message_groups: rows whose school_id is not a real school', (select count(*) from public.message_groups x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'messages: rows with no school_id', (select count(*) from public.messages where school_id is null)::text
  union all
  select 'messages: rows whose school_id is not a real school', (select count(*) from public.messages x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'notice_board: rows with no school_id', (select count(*) from public.notice_board where school_id is null)::text
  union all
  select 'notice_board: rows whose school_id is not a real school', (select count(*) from public.notice_board x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'parent_announcements: rows with no school_id', (select count(*) from public.parent_announcements where school_id is null)::text
  union all
  select 'parent_announcements: rows whose school_id is not a real school', (select count(*) from public.parent_announcements x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'parent_inquiries: rows with no school_id', (select count(*) from public.parent_inquiries where school_id is null)::text
  union all
  select 'parent_inquiries: rows whose school_id is not a real school', (select count(*) from public.parent_inquiries x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'parents: rows with no school_id', (select count(*) from public.parents where school_id is null)::text
  union all
  select 'parents: rows whose school_id is not a real school', (select count(*) from public.parents x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'payment_receipts: rows with no school_id', (select count(*) from public.payment_receipts where school_id is null)::text
  union all
  select 'payment_receipts: rows whose school_id is not a real school', (select count(*) from public.payment_receipts x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'profiles: rows with no school_id', (select count(*) from public.profiles where school_id is null)::text
  union all
  select 'profiles: rows whose school_id is not a real school', (select count(*) from public.profiles x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'report_cards: rows with no school_id', (select count(*) from public.report_cards where school_id is null)::text
  union all
  select 'report_cards: rows whose school_id is not a real school', (select count(*) from public.report_cards x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'resources_buckets: rows with no school_id', (select count(*) from public.resources_buckets where school_id is null)::text
  union all
  select 'resources_buckets: rows whose school_id is not a real school', (select count(*) from public.resources_buckets x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'school_payment_qrs: rows with no school_id', (select count(*) from public.school_payment_qrs where school_id is null)::text
  union all
  select 'school_payment_qrs: rows whose school_id is not a real school', (select count(*) from public.school_payment_qrs x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'student_achievements: rows with no school_id', (select count(*) from public.student_achievements where school_id is null)::text
  union all
  select 'student_achievements: rows whose school_id is not a real school', (select count(*) from public.student_achievements x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'student_activities: rows with no school_id', (select count(*) from public.student_activities where school_id is null)::text
  union all
  select 'student_activities: rows whose school_id is not a real school', (select count(*) from public.student_activities x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'student_payments: rows with no school_id', (select count(*) from public.student_payments where school_id is null)::text
  union all
  select 'student_payments: rows whose school_id is not a real school', (select count(*) from public.student_payments x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'student_services: rows with no school_id', (select count(*) from public.student_services where school_id is null)::text
  union all
  select 'student_services: rows whose school_id is not a real school', (select count(*) from public.student_services x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'students: rows with no school_id', (select count(*) from public.students where school_id is null)::text
  union all
  select 'students: rows whose school_id is not a real school', (select count(*) from public.students x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
  union all
  select 'teachers: rows with no school_id', (select count(*) from public.teachers where school_id is null)::text
  union all
  select 'teachers: rows whose school_id is not a real school', (select count(*) from public.teachers x where x.school_id is not null and not exists (select 1 from public.schools s where s.id::text = x.school_id::text))::text
) checks
order by (value <> '0') desc, check_name;

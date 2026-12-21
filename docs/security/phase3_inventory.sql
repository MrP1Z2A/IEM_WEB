-- =============================================================================
-- PHASE 3: table inventory (READ-ONLY)
-- =============================================================================
-- Lists every table the app can reach, with:
--   - its school_id column type (how a table is tied to a school), or the
--     columns it could be tied through instead
--   - whether row security is on, and each policy (who / what / condition)
--   - the number of rows (a count only, no data)
-- plus the file-storage buckets and their policies.
--
-- It changes nothing. Run it in the Supabase SQL Editor and send the results
-- (Export -> CSV, or screenshots). It contains no personal data.
-- =============================================================================

-- PART 1: tables
with tables as (
  select c.oid, c.relname as table_name, c.relrowsecurity as rls_on,
         coalesce(s.n_live_tup, 0) as approx_rows
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  left join pg_stat_user_tables s on s.relid = c.oid
  where n.nspname = 'public' and c.relkind in ('r', 'p', 'v')
),
cols as (
  select table_name,
         max(case when column_name = 'school_id' then data_type end) as school_id_type,
         string_agg(column_name, ', ' order by column_name)
           filter (where column_name in (
             'student_id', 'teacher_id', 'class_id', 'class_course_id', 'course_id',
             'exam_id', 'group_id', 'sender_id', 'receiver_id', 'user_id',
             'auth_user_id', 'parent_email', 'homework_id', 'assignment_id'
           )) as link_columns
  from information_schema.columns
  where table_schema = 'public'
  group by table_name
),
pols as (
  select tablename,
         string_agg(
           policyname || ' [' || cmd || ' to ' || array_to_string(roles, ',') || '] '
             || coalesce('USING ' || qual, '') || coalesce(' CHECK ' || with_check, ''),
           E'\n' order by policyname
         ) as policies
  from pg_policies
  where schemaname = 'public'
  group by tablename
)
select t.table_name,
       coalesce(c.school_id_type, '— none —') as school_id_type,
       c.link_columns,
       t.rls_on,
       t.approx_rows,
       has_table_privilege('anon', t.oid, 'select') as anon_can_select,
       has_table_privilege('anon', t.oid, 'insert,update,delete') as anon_can_write,
       p.policies
from tables t
left join cols c on c.table_name = t.table_name
left join pols p on p.tablename = t.table_name
order by t.table_name;

-- PART 2: file storage (buckets and their policies)
select b.id as bucket, b.public as public_bucket,
       (select string_agg(
                 policyname || ' [' || cmd || ' to ' || array_to_string(roles, ',') || '] '
                   || coalesce('USING ' || qual, '') || coalesce(' CHECK ' || with_check, ''),
                 E'\n' order by policyname)
          from pg_policies
         where schemaname = 'storage' and tablename = 'objects'
           and (coalesce(qual, '') || coalesce(with_check, '')) ilike '%' || b.id || '%') as policies
from storage.buckets b
order by b.id;

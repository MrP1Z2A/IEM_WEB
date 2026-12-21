-- READ-ONLY security check. Safe to run in the Supabase SQL Editor.
-- It reads only permission / policy settings and function code.
-- It never selects table rows, so no names, emails or passwords are shown.
--
-- Run PART 1 and PART 2 separately (select one part, then press Run),
-- because the SQL Editor only shows the result of the last query.

-- ============================== PART 1 ==============================
-- One table answering: can anonymous visitors read/change passwords,
-- is row security on, which rules apply, which password functions exist.
select 'a. password column' as check_type,
       table_name::text as name,
       'anon can READ: ' || has_column_privilege('anon', format('public.%I', table_name), 'temp_password', 'SELECT')
       || ' | anon can UPDATE: ' || has_column_privilege('anon', format('public.%I', table_name), 'temp_password', 'UPDATE') as result
from information_schema.columns
where table_schema = 'public' and column_name = 'temp_password'
union all
select 'b. row security', c.relname::text, 'enabled: ' || c.relrowsecurity
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('students', 'teachers', 'student_services', 'parents', 'profiles', 'schools', 'admin_security_settings')
union all
select 'c. rule', tablename || ' / ' || policyname,
       cmd || ' for ' || array_to_string(roles, ',') || ' when ' || coalesce(qual, '(no condition)')
from pg_policies
where schemaname = 'public'
  and tablename in ('students', 'teachers', 'student_services', 'parents', 'profiles', 'schools', 'admin_security_settings')
union all
select 'd. password function', p.proname::text,
       'anon can run: ' || has_function_privilege('anon', p.oid, 'EXECUTE') || ' | runs as owner: ' || p.prosecdef
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname ilike '%password%'
order by 1, 2;

-- ============================== PART 2 ==============================
-- The code of the password functions (two of them are not in the repo).
select p.proname as function_name, pg_get_functiondef(p.oid) as code
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname ilike '%password%'
order by 1;

-- =============================================================================
-- PHASE 3c ROLLBACK: remove the "inside a school" rules
-- =============================================================================
-- Use only if something stops working after phase3c_within_school.sql.
-- It removes the Phase 3c rules and column guards. The Phase 3b "own school
-- only" lock stays on, so other schools and visitors are still kept out.
-- =============================================================================

begin;

do $$
declare
  pol record;
  t   text;
begin
  for pol in
    select tablename, policyname from pg_policies
     where schemaname = 'public' and policyname like 'within_school_%'
  loop
    execute format('drop policy %I on public.%I', pol.policyname, pol.tablename);
  end loop;

  foreach t in array array['students', 'student_payments', 'homework_submissions'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists zzz_guard_columns on public.%I', t);
    end if;
  end loop;
end;
$$;

commit;

notify pgrst, 'reload schema';

-- CHECK: should return 0.
select count(*) as within_school_rules_left
from pg_policies
where schemaname = 'public' and policyname like 'within_school_%';

-- =============================================================================
-- PACKAGE-BASED MENUS: let each app read its own school's package.
-- =============================================================================
-- Run AFTER owner_console.sql (and after the Phase 3b security SQL, which adds
-- app_school_uuid()). Safe to run more than once.
--
-- school_plan() returns only the signed-in person's own school's package,
-- edition and add-ons, never prices or other schools. Schools without a saved
-- package get Full School, so nothing changes for them.
-- =============================================================================

create or replace function public.school_plan()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select jsonb_build_object('package', s.package, 'edition', s.edition, 'addons', s.addons)
       from public.school_subscriptions s
      where s.school_id = public.app_school_uuid()),
    jsonb_build_object('package', 'full_school', 'edition', 'cloud', 'addons', '{}'::jsonb))
$$;

revoke execute on function public.school_plan() from public, anon;
grant execute on function public.school_plan() to authenticated;

notify pgrst, 'reload schema';

-- CHECK (one result): how many schools have a saved package, by package.
select coalesce(package, 'full_school (default)') as package, count(*) as schools
  from public.schools sc
  left join public.school_subscriptions s on s.school_id = sc.id
 group by 1 order by 1;

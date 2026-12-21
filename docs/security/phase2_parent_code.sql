-- =============================================================================
-- PHASE 2: parent sign-in codes (database part)
-- =============================================================================
-- Adds one small function the parent login uses before emailing a code:
--   parent_email_registered(email) -> true / false
-- It answers only "is this a parent email on any student?" and returns no
-- names or data. That way the login keeps working after Phase 3 locks the
-- students table.
--
-- Safe to run more than once, and safe to run before or after the app update.
-- =============================================================================

create or replace function public.parent_email_registered(p_email text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.students s
    where lower(btrim(s.parent_email)) = lower(btrim(coalesce(p_email, '')))
       or lower(btrim(s.secondary_parent_email)) = lower(btrim(coalesce(p_email, '')))
  )
  and btrim(coalesce(p_email, '')) <> '';
$$;

revoke execute on function public.parent_email_registered(text) from public;
grant execute on function public.parent_email_registered(text) to anon, authenticated;

notify pgrst, 'reload schema';

-- CHECK: should return false (nobody uses this address).
select public.parent_email_registered('nobody-here@example.invalid') as should_be_false;

-- ROLLBACK (copy without "-- "):
-- drop function if exists public.parent_email_registered(text);

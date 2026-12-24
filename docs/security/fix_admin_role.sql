-- =============================================================================
-- FIX: school admins see empty Students / Parents lists
-- =============================================================================
-- Cause: when an admin enters a school (name + school password), the database
-- links their login to the school with a profile row. Only the school's first
-- login got role 'owner'; every later login kept the default role 'student'.
-- Since Phase 3c only owner / admin / staff may read the student list, those
-- admins saw empty lists.
--
-- This script:
--   1. Gives role 'admin' to existing school logins that got 'student' by
--      mistake (anonymous school logins that are linked to a school, are not a
--      student's own account). Their old role is saved in a backup table.
--   2. Adds a safety rule so future school logins get 'admin' automatically.
--
-- Nothing is deleted. Safe to run more than once.
-- Undo: docs/security/fix_admin_role_rollback.sql
-- =============================================================================

begin;

-- Backup of every profile this script changes (for the undo script).
create table if not exists public._fix_admin_role_backup (
  profile_id uuid primary key,
  old_role   text,
  school_id  uuid,
  fixed_at   timestamptz not null default now()
);
alter table public._fix_admin_role_backup enable row level security;
revoke all on public._fix_admin_role_backup from public, anon, authenticated;

-- Is this login a school admin login? Anonymous (made by the school login page)
-- and not a student's own account.
create or replace function public._is_school_admin_login(p_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
           select 1 from auth.users u
            where u.id = p_id
              and coalesce((to_jsonb(u) ->> 'is_anonymous')::boolean, false))
     and not exists (
           select 1 from public.students s
            where to_jsonb(s) ->> 'auth_user_id' = p_id::text)
$$;
revoke execute on function public._is_school_admin_login(uuid) from public, anon, authenticated;

-- Future logins: a school login linked to a school becomes 'admin', not 'student'.
-- (The browser cannot write profiles; only the school password login does.)
create or replace function public._school_login_role()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.school_id is not null
     and coalesce(new.role, 'student') = 'student'
     and public._is_school_admin_login(new.id) then
    new.role := 'admin';
    insert into public._fix_admin_role_backup (profile_id, old_role, school_id)
    values (new.id, 'student', new.school_id)
    on conflict (profile_id) do nothing;
  end if;
  return new;
end;
$$;
revoke execute on function public._school_login_role() from public, anon, authenticated;

drop trigger if exists zz_school_login_role on public.profiles;
create trigger zz_school_login_role
  before insert or update of school_id, role on public.profiles
  for each row execute function public._school_login_role();

-- Existing logins: fix them now (old role saved first).
insert into public._fix_admin_role_backup (profile_id, old_role, school_id)
select p.id, p.role, p.school_id
  from public.profiles p
 where p.school_id is not null
   and coalesce(p.role, 'student') = 'student'
   and public._is_school_admin_login(p.id)
on conflict (profile_id) do nothing;

update public.profiles p
   set role = 'admin'
 where p.school_id is not null
   and coalesce(p.role, 'student') = 'student'
   and public._is_school_admin_login(p.id);

commit;

notify pgrst, 'reload schema';

-- CHECK (one result): admin logins per school after the fix.
select sc.name as school,
       count(p.id) filter (where p.role in ('owner', 'admin', 'staff')) as admin_logins,
       count(b.profile_id) as fixed_now
  from public.schools sc
  left join public.profiles p on p.school_id = sc.id
  left join public._fix_admin_role_backup b on b.profile_id = p.id
 group by sc.name
 order by sc.name;

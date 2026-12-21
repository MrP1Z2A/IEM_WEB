-- =============================================================================
-- PHASE 1: passwords leave the browser
-- =============================================================================
-- What this does, in plain words:
--   1. Creates a locked table, portal_credentials, that nobody can read from a
--      browser. Student / teacher / student-service passwords are kept there as
--      bcrypt hashes. The password an admin handed out is also kept (only until the
--      user changes it) so the admin can still look it up.
--   2. Moves every existing temp_password into that table, then empties the
--      temp_password column in students / teachers / student_services.
--      Downloading those tables no longer reveals any password.
--   3. A trigger catches any password the SMS writes into temp_password (new
--      student, bulk import, ...) and moves it into the locked table, so the
--      admin screens keep working unchanged. Only a school owner/admin/staff
--      member may CHANGE an existing person's password this way.
--   4. New server-side functions:
--        portal_login(identifier, password)        login check, never returns a password
--        portal_change_password(kind, id, old, new) "change password" in the LMS
--        admin_get_issued_password(kind, id)       the admin "View" button
--      Ten wrong passwords in a row lock that account for 15 minutes.
--
-- Users notice nothing: same name/email, same password.
--
-- ORDER: deploy the app code first (it falls back to the old way while these
-- functions are missing), THEN run this file in the Supabase SQL Editor.
-- Safe to run more than once. The ROLLBACK block is at the bottom.
-- =============================================================================

begin;

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- 1. The locked table
-- ---------------------------------------------------------------------------
create table if not exists public.portal_credentials (
  person_kind     text not null check (person_kind in ('student', 'teacher', 'student_service')),
  person_id       text not null,
  school_id       text,
  password_hash   text not null,
  issued_password text,          -- admin-issued password; cleared when the user changes it
  issued_at       timestamptz,
  failed_attempts integer not null default 0,
  locked_until    timestamptz,
  last_login_at   timestamptz,
  updated_at      timestamptz not null default now(),
  primary key (person_kind, person_id)
);

alter table public.portal_credentials enable row level security;
-- No policies on purpose: only the functions below (running as the owner) touch it.
revoke all on public.portal_credentials from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Move existing passwords (only rows not moved yet)
-- ---------------------------------------------------------------------------
insert into public.portal_credentials (person_kind, person_id, school_id, password_hash, issued_password, issued_at)
select 'student', s.id::text, s.school_id::text,
       extensions.crypt(s.temp_password, extensions.gen_salt('bf', 8)),
       s.temp_password, coalesce(s.temp_password_created_at, now())
from public.students s
where coalesce(s.temp_password, '') <> ''
on conflict (person_kind, person_id) do nothing;

insert into public.portal_credentials (person_kind, person_id, school_id, password_hash, issued_password, issued_at)
select 'teacher', t.id::text, t.school_id::text,
       extensions.crypt(t.temp_password, extensions.gen_salt('bf', 8)),
       t.temp_password, coalesce(t.temp_password_created_at, now())
from public.teachers t
where coalesce(t.temp_password, '') <> ''
on conflict (person_kind, person_id) do nothing;

insert into public.portal_credentials (person_kind, person_id, school_id, password_hash, issued_password, issued_at)
select 'student_service', x.id::text, x.school_id::text,
       extensions.crypt(x.temp_password, extensions.gen_salt('bf', 8)),
       x.temp_password, coalesce(x.temp_password_created_at, now())
from public.student_services x
where coalesce(x.temp_password, '') <> ''
on conflict (person_kind, person_id) do nothing;

-- Make sure every password was copied before the originals are emptied.
do $$
declare
  missing integer;
begin
  select
    (select count(*) from public.students s
      where coalesce(s.temp_password, '') <> ''
        and not exists (select 1 from public.portal_credentials c
                        where c.person_kind = 'student' and c.person_id = s.id::text))
  + (select count(*) from public.teachers t
      where coalesce(t.temp_password, '') <> ''
        and not exists (select 1 from public.portal_credentials c
                        where c.person_kind = 'teacher' and c.person_id = t.id::text))
  + (select count(*) from public.student_services x
      where coalesce(x.temp_password, '') <> ''
        and not exists (select 1 from public.portal_credentials c
                        where c.person_kind = 'student_service' and c.person_id = x.id::text))
  into missing;

  if missing > 0 then
    raise exception 'Stopped: % password(s) were not copied. Nothing was changed.', missing;
  end if;
end
$$;

-- Empty the readable copies (the capture trigger below does not exist yet on a
-- first run; on a re-run it ignores empty values).
update public.students         set temp_password = null where temp_password is not null;
update public.teachers         set temp_password = null where temp_password is not null;
update public.student_services set temp_password = null where temp_password is not null;

-- ---------------------------------------------------------------------------
-- 3. Capture passwords the SMS writes, and clean up on delete
-- ---------------------------------------------------------------------------
create or replace function public.portal_capture_password()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_kind text := tg_argv[0];
  v_password text := nullif(new.temp_password, '');
  v_is_school_admin boolean;
begin
  new.temp_password := null;

  if v_password is null then
    return new;
  end if;

  v_is_school_admin :=
    coalesce(public.current_profile_role() in ('owner', 'admin', 'staff'), false)
    and new.school_id::text = public.current_school_id()::text;

  if tg_op = 'UPDATE' and not v_is_school_admin then
    raise exception 'Only a school admin can change this password.'
      using errcode = '42501';
  end if;

  if v_is_school_admin then
    insert into public.portal_credentials as c
      (person_kind, person_id, school_id, password_hash, issued_password, issued_at)
    values
      (v_kind, new.id::text, new.school_id::text,
       extensions.crypt(v_password, extensions.gen_salt('bf', 8)), v_password, now())
    on conflict (person_kind, person_id) do update
      set school_id       = excluded.school_id,
          password_hash   = excluded.password_hash,
          issued_password = excluded.issued_password,
          issued_at       = excluded.issued_at,
          failed_attempts = 0,
          locked_until    = null,
          updated_at      = now();
  else
    -- Not an admin of this school: may create a password for a brand-new
    -- person only, never replace an existing one.
    insert into public.portal_credentials
      (person_kind, person_id, school_id, password_hash, issued_password, issued_at)
    values
      (v_kind, new.id::text, new.school_id::text,
       extensions.crypt(v_password, extensions.gen_salt('bf', 8)), v_password, now())
    on conflict (person_kind, person_id) do nothing;
  end if;

  new.temp_password_created_at := now();
  return new;
end
$$;

create or replace function public.portal_forget_credentials()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.portal_credentials
  where person_kind = tg_argv[0] and person_id = old.id::text;
  return old;
end
$$;

revoke execute on function public.portal_capture_password() from public, anon, authenticated;
revoke execute on function public.portal_forget_credentials() from public, anon, authenticated;

-- "zz_" so this runs after any other BEFORE trigger that looks at temp_password.
drop trigger if exists zz_portal_capture_password on public.students;
create trigger zz_portal_capture_password
  before insert or update of temp_password on public.students
  for each row execute function public.portal_capture_password('student');

drop trigger if exists zz_portal_capture_password on public.teachers;
create trigger zz_portal_capture_password
  before insert or update of temp_password on public.teachers
  for each row execute function public.portal_capture_password('teacher');

drop trigger if exists zz_portal_capture_password on public.student_services;
create trigger zz_portal_capture_password
  before insert or update of temp_password on public.student_services
  for each row execute function public.portal_capture_password('student_service');

drop trigger if exists portal_forget_credentials on public.students;
create trigger portal_forget_credentials
  after delete on public.students
  for each row execute function public.portal_forget_credentials('student');

drop trigger if exists portal_forget_credentials on public.teachers;
create trigger portal_forget_credentials
  after delete on public.teachers
  for each row execute function public.portal_forget_credentials('teacher');

drop trigger if exists portal_forget_credentials on public.student_services;
create trigger portal_forget_credentials
  after delete on public.student_services
  for each row execute function public.portal_forget_credentials('student_service');

-- ---------------------------------------------------------------------------
-- 4a. Login
-- ---------------------------------------------------------------------------
-- Returns the matching person(s) (student first, then teacher, then student
-- service) or no rows. Never returns a password.
create or replace function public.portal_login(p_identifier text, p_password text)
returns table (
  person_kind  text,
  person_id    text,
  name         text,
  email        text,
  school_id    text,
  auth_user_id text
)
language plpgsql
security definer
set search_path = public, extensions
as $$
#variable_conflict use_column
declare
  v_identifier text := btrim(coalesce(p_identifier, ''));
  v_password text := coalesce(p_password, '');
  r record;
  c public.portal_credentials%rowtype;
  v_locked boolean := false;
  v_found boolean := false;
begin
  if v_identifier = '' or v_password = '' then
    return;
  end if;

  for r in
    select 1 as ord, 'student' as k, s.id::text as pid, s.name::text as pname,
           s.email::text as pemail, s.school_id::text as psid, s.auth_user_id::text as pauth
    from public.students s
    where s.name = v_identifier or lower(s.email) = lower(v_identifier)
    union all
    select 2, 'teacher', t.id::text, t.name::text, t.email::text, t.school_id::text, t.auth_user_id::text
    from public.teachers t
    where t.name = v_identifier or lower(t.email) = lower(v_identifier)
    union all
    select 3, 'student_service', x.id::text, x.name::text, x.email::text, x.school_id::text, x.auth_user_id::text
    from public.student_services x
    where x.name = v_identifier or lower(x.email) = lower(v_identifier)
    order by 1
  loop
    select * into c
    from public.portal_credentials pc
    where pc.person_kind = r.k and pc.person_id = r.pid
    for update;

    if not found then
      continue;
    end if;

    if c.locked_until is not null and c.locked_until > now() then
      v_locked := true;
      continue;
    end if;

    if extensions.crypt(v_password, c.password_hash) = c.password_hash then
      update public.portal_credentials pc
      set failed_attempts = 0, locked_until = null, last_login_at = now()
      where pc.person_kind = r.k and pc.person_id = r.pid;

      person_kind := r.k;
      person_id := r.pid;
      name := r.pname;
      email := r.pemail;
      school_id := r.psid;
      auth_user_id := r.pauth;
      v_found := true;
      return next;
    else
      update public.portal_credentials pc
      set failed_attempts = pc.failed_attempts + 1,
          locked_until = case when pc.failed_attempts + 1 >= 10
                              then now() + interval '15 minutes' end
      where pc.person_kind = r.k and pc.person_id = r.pid;
    end if;
  end loop;

  if not v_found and v_locked then
    raise exception 'Too many wrong passwords. Please wait 15 minutes and try again.'
      using errcode = 'P0001';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 4b. Change password (LMS "Change password" form)
-- ---------------------------------------------------------------------------
create or replace function public.portal_change_password(
  p_kind text, p_person_id text, p_old_password text, p_new_password text
)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
#variable_conflict use_column
declare
  c public.portal_credentials%rowtype;
begin
  if length(coalesce(p_new_password, '')) < 6 then
    raise exception 'Password must be at least 6 characters.' using errcode = 'P0001';
  end if;

  select * into c
  from public.portal_credentials pc
  where pc.person_kind = p_kind and pc.person_id = p_person_id
  for update;

  if not found then
    return false;
  end if;

  if c.locked_until is not null and c.locked_until > now() then
    raise exception 'Too many wrong passwords. Please wait 15 minutes and try again.'
      using errcode = 'P0001';
  end if;

  if extensions.crypt(coalesce(p_old_password, ''), c.password_hash) <> c.password_hash then
    update public.portal_credentials pc
    set failed_attempts = pc.failed_attempts + 1,
        locked_until = case when pc.failed_attempts + 1 >= 10
                            then now() + interval '15 minutes' end
    where pc.person_kind = p_kind and pc.person_id = p_person_id;
    return false;
  end if;

  update public.portal_credentials pc
  set password_hash   = extensions.crypt(p_new_password, extensions.gen_salt('bf', 8)),
      issued_password = null,      -- a password the user chose is never kept readable
      failed_attempts = 0,
      locked_until    = null,
      updated_at      = now()
  where pc.person_kind = p_kind and pc.person_id = p_person_id;

  return true;
end
$$;

-- ---------------------------------------------------------------------------
-- 4c. Admin "View" button in the student directory
-- ---------------------------------------------------------------------------
-- Returns {"has_password": bool, "issued_password": text|null}.
-- issued_password is null once the user has chosen their own password.
create or replace function public.admin_get_issued_password(p_kind text, p_person_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  c public.portal_credentials%rowtype;
begin
  if auth.uid() is null
     or coalesce(public.current_profile_role() not in ('owner', 'admin', 'staff'), true) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;

  select * into c
  from public.portal_credentials pc
  where pc.person_kind = p_kind and pc.person_id = p_person_id;

  if not found then
    return jsonb_build_object('has_password', false, 'issued_password', null);
  end if;

  if c.school_id is distinct from public.current_school_id()::text then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;

  return jsonb_build_object('has_password', true, 'issued_password', c.issued_password);
end
$$;

revoke execute on function public.portal_login(text, text) from public;
revoke execute on function public.portal_change_password(text, text, text, text) from public;
revoke execute on function public.admin_get_issued_password(text, text) from public, anon;
grant execute on function public.portal_login(text, text) to anon, authenticated;
grant execute on function public.portal_change_password(text, text, text, text) to anon, authenticated;
grant execute on function public.admin_get_issued_password(text, text) to authenticated;

commit;

-- Ask PostgREST to notice the new functions right away.
notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- CHECK (read-only). Expected:
--   passwords_left_in_tables = 0
--   anyone_can_read_credentials = false
--   people_with_password = how many people can log in (about your user count)
-- ---------------------------------------------------------------------------
select
  (select count(*) from public.students where coalesce(temp_password, '') <> '')
  + (select count(*) from public.teachers where coalesce(temp_password, '') <> '')
  + (select count(*) from public.student_services where coalesce(temp_password, '') <> '')
    as passwords_left_in_tables,
  has_table_privilege('anon', 'public.portal_credentials', 'select')
    or has_table_privilege('authenticated', 'public.portal_credentials', 'select')
    as anyone_can_read_credentials,
  (select count(*) from public.portal_credentials) as people_with_password;

-- =============================================================================
-- ROLLBACK (only if logins break). Copy WITHOUT the leading "-- " and run.
-- Puts admin-issued passwords back into temp_password. People who changed their
-- own password after this file ran will need the admin to set a new one.
-- =============================================================================
-- begin;
-- drop trigger if exists zz_portal_capture_password on public.students;
-- drop trigger if exists zz_portal_capture_password on public.teachers;
-- drop trigger if exists zz_portal_capture_password on public.student_services;
-- update public.students s set temp_password = c.issued_password from public.portal_credentials c
--   where c.person_kind = 'student' and c.person_id = s.id::text and c.issued_password is not null;
-- update public.teachers t set temp_password = c.issued_password from public.portal_credentials c
--   where c.person_kind = 'teacher' and c.person_id = t.id::text and c.issued_password is not null;
-- update public.student_services x set temp_password = c.issued_password from public.portal_credentials c
--   where c.person_kind = 'student_service' and c.person_id = x.id::text and c.issued_password is not null;
-- drop function if exists public.portal_login(text, text);
-- drop function if exists public.portal_change_password(text, text, text, text);
-- drop function if exists public.admin_get_issued_password(text, text);
-- commit;
-- notify pgrst, 'reload schema';

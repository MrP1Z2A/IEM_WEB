-- =============================================================================
-- PHASE 3a: real database sessions for students, teachers and parents
-- =============================================================================
-- Why: today the LMS and the parent app talk to the database as "anyone", so
-- the tables cannot be locked without breaking them. After this step every
-- login also gets a Supabase session, and the database records who that
-- session belongs to:
--
--   portal_sessions            session id -> student / teacher / parent + school
--   portal_start_session(...)  checks the password again, then records the session
--   parent_start_session(...)  records a parent session (email only, like today)
--   portal_end_session()       logout
--   app_school_id()            "which school is the caller in?" (admins AND portal users)
--   app_person()               "who is the caller?" (used by Phase 3c policies)
--
-- NOTHING IS LOCKED in this step. It only adds things. Locking comes in 3b,
-- once sessions are confirmed to work for everyone.
--
-- Needs: Supabase -> Authentication -> Sign In / Providers ->
--        "Allow anonymous sign-ins" ON. The app falls back to the old way if it
--        is off, so nothing breaks, but 3b cannot start until it is on.
-- Safe to run more than once. ROLLBACK at the bottom.
-- =============================================================================

begin;

create table if not exists public.portal_sessions (
  auth_uid     uuid primary key,
  person_kind  text not null check (person_kind in ('student', 'teacher', 'student_service', 'parent')),
  person_id    text not null,            -- record id; for parents: the parent email
  school_id    text,
  student_ids  text[] not null default '{}',  -- parents: their children
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index if not exists portal_sessions_person_idx
  on public.portal_sessions (person_kind, person_id);

alter table public.portal_sessions enable row level security;
revoke all on public.portal_sessions from public, anon, authenticated;

-- Only throw-away "anonymous" sessions may be bound to a portal user, so a
-- signed-in admin account can never be turned into a student session.
create or replace function public._is_anonymous_session()
returns boolean
language sql
stable
as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)
$$;

-- ---------------------------------------------------------------------------
-- Start a student / teacher / student-service session
-- ---------------------------------------------------------------------------
create or replace function public.portal_start_session(p_identifier text, p_password text)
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
set search_path = public
as $$
#variable_conflict use_column
declare
  r record;
begin
  if auth.uid() is null or not public._is_anonymous_session() then
    raise exception 'Start a fresh session first.' using errcode = '42501';
  end if;

  -- Same check as the login (wrong-password counter and lockout included).
  select * into r from public.portal_login(p_identifier, p_password) limit 1;
  if not found then
    return;
  end if;

  insert into public.portal_sessions as s (auth_uid, person_kind, person_id, school_id, student_ids)
  values (auth.uid(), r.person_kind, r.person_id, r.school_id, '{}')
  on conflict (auth_uid) do update
    set person_kind = excluded.person_kind,
        person_id = excluded.person_id,
        school_id = excluded.school_id,
        student_ids = excluded.student_ids,
        last_seen_at = now();

  person_kind := r.person_kind;
  person_id := r.person_id;
  name := r.name;
  email := r.email;
  school_id := r.school_id;
  auth_user_id := r.auth_user_id;
  return next;
end
$$;

-- ---------------------------------------------------------------------------
-- Start a parent session (email only, same as today's parent login)
-- ---------------------------------------------------------------------------
create or replace function public.parent_start_session(p_email text)
returns table (
  id                     text,
  name                   text,
  parent_name            text,
  parent_email           text,
  secondary_parent_name  text,
  secondary_parent_email text,
  school_id              text
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_ids text[];
  v_school text;
begin
  if auth.uid() is null or not public._is_anonymous_session() then
    raise exception 'Start a fresh session first.' using errcode = '42501';
  end if;
  if v_email = '' then
    return;
  end if;

  select array_agg(s.id::text order by s.id::text), min(s.school_id::text)
  into v_ids, v_school
  from public.students s
  where lower(btrim(s.parent_email)) = v_email
     or lower(btrim(s.secondary_parent_email)) = v_email;

  if v_ids is null then
    return;
  end if;

  insert into public.portal_sessions as ps (auth_uid, person_kind, person_id, school_id, student_ids)
  values (auth.uid(), 'parent', v_email, v_school, v_ids)
  on conflict (auth_uid) do update
    set person_kind = 'parent',
        person_id = excluded.person_id,
        school_id = excluded.school_id,
        student_ids = excluded.student_ids,
        last_seen_at = now();

  return query
  select s.id::text, s.name::text, s.parent_name::text, s.parent_email::text,
         s.secondary_parent_name::text, s.secondary_parent_email::text, s.school_id::text
  from public.students s
  where s.id::text = any (v_ids);
end
$$;

-- ---------------------------------------------------------------------------
-- Logout, and helpers for the policies in 3b / 3c
-- ---------------------------------------------------------------------------
create or replace function public.portal_end_session()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.portal_sessions where auth_uid = auth.uid();
$$;

-- Which school is the caller in? Admin/staff (profiles) first, then portal users.
create or replace function public.app_school_id()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select p.school_id::text from public.profiles p where p.id = auth.uid() limit 1),
    (select s.school_id from public.portal_sessions s where s.auth_uid = auth.uid())
  )
$$;

-- Who is the caller? {"kind": "...", "id": "...", "school_id": "...", "student_ids": [...]}
-- Admin/staff come back as kind = their profile role.
create or replace function public.app_person()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select jsonb_build_object('kind', p.role, 'id', p.id::text,
                               'school_id', p.school_id::text, 'student_ids', '[]'::jsonb)
       from public.profiles p where p.id = auth.uid() and p.role in ('owner', 'admin', 'staff') limit 1),
    (select jsonb_build_object('kind', s.person_kind, 'id', s.person_id,
                               'school_id', s.school_id, 'student_ids', to_jsonb(s.student_ids))
       from public.portal_sessions s where s.auth_uid = auth.uid())
  )
$$;

revoke execute on function public._is_anonymous_session() from public, anon;
revoke execute on function public.portal_start_session(text, text) from public, anon;
revoke execute on function public.parent_start_session(text) from public, anon;
revoke execute on function public.portal_end_session() from public, anon;
revoke execute on function public.app_school_id() from public, anon;
revoke execute on function public.app_person() from public, anon;

grant execute on function public._is_anonymous_session() to authenticated;
grant execute on function public.portal_start_session(text, text) to authenticated;
grant execute on function public.parent_start_session(text) to authenticated;
grant execute on function public.portal_end_session() to authenticated;
grant execute on function public.app_school_id() to authenticated;
grant execute on function public.app_person() to authenticated;

commit;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- CHECK. Run this again a few days after the app update: every kind of user
-- who logged in since should appear here. (Counts only, no names.)
-- ---------------------------------------------------------------------------
select person_kind,
       count(*)                                                      as sessions,
       count(*) filter (where last_seen_at > now() - interval '1 day') as last_24h
from public.portal_sessions
group by person_kind
order by person_kind;

-- =============================================================================
-- ROLLBACK (copy without "-- "). The app keeps working without these.
-- =============================================================================
-- drop function if exists public.portal_start_session(text, text);
-- drop function if exists public.parent_start_session(text);
-- drop function if exists public.portal_end_session();
-- drop function if exists public.app_person();
-- drop function if exists public.app_school_id();
-- drop function if exists public._is_anonymous_session();
-- drop table if exists public.portal_sessions;
-- notify pgrst, 'reload schema';

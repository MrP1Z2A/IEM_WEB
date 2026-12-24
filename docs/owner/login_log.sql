-- =============================================================================
-- LOGIN LOG for the Owner console (iemsms.com/owner → Logins)
-- =============================================================================
-- Records one line every time someone logs in:
--   student, teacher, student service   (LMS login)
--   parent                              (parent app login)
--   school admin / owner / staff        (SMS: school name + school password,
--                                         or their own email login)
-- and also when someone opens an app with a saved login (at most once every
-- 30 minutes per person).
-- with the school, the person's name and the date and time.
--
-- Only the IEM owner can read it (in the Owner console). Schools cannot.
-- Lines older than 180 days are removed automatically.
-- No passwords are stored. Nothing existing is changed.
--
-- Needs: owner_console.sql (is_platform_owner) and phase3a_portal_sessions.sql.
-- Safe to run more than once. Undo: docs/owner/login_log_rollback.sql
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. The log (locked: no one reads it directly, only the owner function below)
-- -----------------------------------------------------------------------------
create table if not exists public.login_events (
  id         bigserial primary key,
  at         timestamptz not null default now(),
  school_id  text,
  kind       text not null,     -- student | teacher | student_service | parent | owner | admin | staff
  person_id  text,              -- record id; parent: email; admin: login id
  name       text
);
create index if not exists login_events_at_idx on public.login_events (at desc);
create index if not exists login_events_school_idx on public.login_events (school_id, at desc);

alter table public.login_events enable row level security;
revoke all on public.login_events from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. Write one line (skips a repeat of the same person within 2 minutes)
-- -----------------------------------------------------------------------------
create or replace function public._log_login(p_kind text, p_person text, p_school text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name  text;
  v_table text;
begin
  if p_kind is null or p_person is null then
    return;
  end if;

  if exists (select 1 from public.login_events e
              where e.kind = p_kind and e.person_id = p_person
                and e.school_id is not distinct from p_school
                and e.at > now() - interval '2 minutes') then
    return;
  end if;

  begin
    v_table := case p_kind when 'student' then 'students'
                           when 'teacher' then 'teachers'
                           when 'student_service' then 'student_services' end;
    if v_table is not null then
      execute format('select coalesce(to_jsonb(t) ->> ''name'', to_jsonb(t) ->> ''full_name'') from public.%I t where t.id::text = $1', v_table)
        into v_name using p_person;
    elsif p_kind = 'parent' then
      select coalesce(
               max(case when lower(s.parent_email) = lower(p_person) then s.parent_name end),
               max(case when lower(to_jsonb(s) ->> 'secondary_parent_email') = lower(p_person)
                        then to_jsonb(s) ->> 'secondary_parent_name' end))
        into v_name
        from public.students s
       where lower(s.parent_email) = lower(p_person)
          or lower(to_jsonb(s) ->> 'secondary_parent_email') = lower(p_person);
      v_name := coalesce(nullif(trim(v_name), ''), p_person);
    else
      select u.email into v_name from auth.users u where u.id::text = p_person;
      v_name := coalesce(nullif(trim(v_name), ''), 'School login (name + password)');
    end if;
  exception when others then
    v_name := null;   -- a name we cannot find never stops a login
  end;

  insert into public.login_events (school_id, kind, person_id, name)
  values (p_school, p_kind, p_person, nullif(trim(coalesce(v_name, '')), ''));

  -- now and then, forget lines older than 180 days
  if random() < 0.02 then
    delete from public.login_events where at < now() - interval '180 days';
  end if;
exception when others then
  return;   -- logging must never block a login
end
$$;
revoke execute on function public._log_login(text, text, text) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. When it is written
-- -----------------------------------------------------------------------------
-- LMS and parent app: every login records a session.
create or replace function public._log_portal_login()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._log_login(new.person_kind, new.person_id, new.school_id);
  return null;
end
$$;
revoke execute on function public._log_portal_login() from public, anon, authenticated;

drop trigger if exists zz_log_login on public.portal_sessions;
create trigger zz_log_login
  after insert or update of person_kind, person_id, school_id on public.portal_sessions
  for each row execute function public._log_portal_login();

-- SMS school login (school name + password): the login links itself to the school.
-- Only the person's own login counts, not an admin editing someone else.
create or replace function public._log_school_login()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.school_id is not null
     and new.role in ('owner', 'admin', 'staff')
     and new.id = auth.uid() then
    perform public._log_login(new.role, new.id::text, new.school_id::text);
  end if;
  return null;
end
$$;
revoke execute on function public._log_school_login() from public, anon, authenticated;

drop trigger if exists zz_log_login on public.profiles;
create trigger zz_log_login
  after insert or update of school_id on public.profiles
  for each row execute function public._log_school_login();

-- SMS email login (staff with their own email and password).
create or replace function public._log_email_login()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  p record;
begin
  if new.last_sign_in_at is distinct from old.last_sign_in_at
     and coalesce(new.is_anonymous, false) = false then
    select pr.role, pr.school_id into p from public.profiles pr where pr.id = new.id;
    if p.school_id is not null and p.role in ('owner', 'admin', 'staff') then
      perform public._log_login(p.role, new.id::text, p.school_id::text);
    end if;
  end if;
  return null;
exception when others then
  return null;
end
$$;
revoke execute on function public._log_email_login() from public, anon, authenticated;

drop trigger if exists zz_iem_log_login on auth.users;
create trigger zz_iem_log_login
  after update of last_sign_in_at on auth.users
  for each row execute function public._log_email_login();

-- Opening an app with a saved login (no new login needed): the SMS, LMS and
-- parent app call this once per browser tab. Counted at most once every
-- 30 minutes per person, so reloading pages does not fill the log.
create or replace function public.log_app_open()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v jsonb;
begin
  if auth.uid() is null then
    return;
  end if;
  v := public.app_person();
  if v is null or coalesce(v ->> 'school_id', '') = '' then
    return;
  end if;
  if exists (select 1 from public.login_events e
              where e.kind = v ->> 'kind' and e.person_id = v ->> 'id'
                and e.at > now() - interval '30 minutes') then
    return;
  end if;
  perform public._log_login(v ->> 'kind', v ->> 'id', v ->> 'school_id');
exception when others then
  return;
end
$$;
revoke execute on function public.log_app_open() from public, anon;
grant execute on function public.log_app_open() to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Start with the sessions we already know about (only the first time)
-- -----------------------------------------------------------------------------
insert into public.login_events (at, school_id, kind, person_id, name)
select s.created_at, s.school_id, s.person_kind, s.person_id, null
  from public.portal_sessions s
 where not exists (select 1 from public.login_events);

-- -----------------------------------------------------------------------------
-- 5. What the Owner console reads
-- -----------------------------------------------------------------------------
-- Logins between p_from and p_to, optionally for one school and/or one kind.
-- Returns {"events": [...newest first, at most p_limit], "by_kind": {...},
--          "by_school": [...], "total": n}
create or replace function public.owner_login_log(
  p_from   timestamptz default now() - interval '7 days',
  p_to     timestamptz default now(),
  p_school text default null,
  p_kind   text default null,
  p_limit  int default 500
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v jsonb;
begin
  perform public._owner_only();

  with f as (
    select e.*, coalesce(sc.name, '(deleted school)') as school
      from public.login_events e
      left join public.schools sc on sc.id::text = e.school_id
     where e.at >= p_from and e.at < p_to
       and (p_school is null or e.school_id = p_school)
       and (p_kind is null or e.kind = p_kind
            or (p_kind = 'admin' and e.kind in ('owner', 'admin', 'staff')))
  )
  select jsonb_build_object(
    'total', (select count(*) from f),
    'people', (select count(distinct (kind, person_id)) from f),
    'by_kind', coalesce((select jsonb_object_agg(k, n) from (select kind k, count(*) n from f group by kind) x), '{}'::jsonb),
    'by_school', coalesce((select jsonb_agg(jsonb_build_object('school_id', school_id, 'school', school, 'logins', n) order by n desc)
                             from (select school_id, school, count(*) n from f group by school_id, school) y), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('at', at, 'school_id', school_id, 'school', school,
                                                            'kind', kind, 'name', name) order by at desc)
                          from (select * from f order by at desc limit greatest(1, least(coalesce(p_limit, 500), 2000))) z), '[]'::jsonb)
  ) into v;
  return v;
end
$$;
revoke execute on function public.owner_login_log(timestamptz, timestamptz, text, text, int) from public, anon;
grant execute on function public.owner_login_log(timestamptz, timestamptz, text, text, int) to authenticated;

commit;

notify pgrst, 'reload schema';

-- CHECK (one row): login_log_ready = true, and how many lines it starts with
select to_regclass('public.login_events') is not null
       and exists (select 1 from pg_trigger where tgname = 'zz_log_login' and tgrelid = 'public.portal_sessions'::regclass)
       and exists (select 1 from pg_trigger where tgname = 'zz_log_login' and tgrelid = 'public.profiles'::regclass)
       and exists (select 1 from pg_proc where proname = 'owner_login_log')
       and exists (select 1 from pg_proc where proname = 'log_app_open') as login_log_ready,
       (select count(*) from public.login_events) as lines_so_far;

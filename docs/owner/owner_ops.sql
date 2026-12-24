-- =============================================================================
-- OWNER CONSOLE (technical) + FINANCE CONSOLE roles
-- =============================================================================
-- Run AFTER owner_console.sql. Safe to run more than once.
--
--   iemsms.com/finance  Finance console: schools' packages, bills, invoices,
--                       payments, price list. For the owner and finance staff.
--   iemsms.com/owner    Owner console: usage of every school (students vs paid
--                       tier, storage vs allowance, logins, activity), platform
--                       health, database size, and who may use the consoles.
--                       For the owner only.
--
-- Everything here is read-only for school data. Nothing is changed or deleted
-- in any school.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- Roles: 'owner' (everything) or 'finance' (finance console only).
-- Existing rows stay 'owner'.
-- -----------------------------------------------------------------------------
alter table public.platform_owners add column if not exists role text not null default 'owner';
alter table public.platform_owners drop constraint if exists platform_owners_role_chk;
alter table public.platform_owners add constraint platform_owners_role_chk check (role in ('owner', 'finance'));

create or replace function public.platform_role()
returns text
language sql stable security definer set search_path = public
as $$
  select o.role from public.platform_owners o
   where o.user_id = auth.uid()
     and auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
$$;

create or replace function public._real_owner_only()
returns void
language plpgsql stable security definer set search_path = public
as $$
begin
  if public.platform_role() is distinct from 'owner' then
    raise exception 'Only the owner can do this.' using errcode = '42501';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Settings the owner console uses (kept in the price list JSON, added once).
--   storage_included_gb  storage each package includes before Extra Storage
--   platform             your Supabase plan's limits, to warn before you hit them
-- -----------------------------------------------------------------------------
update public.owner_price_list
   set prices = prices || jsonb_build_object('storage_included_gb',
         jsonb_build_object('full_school', 50, 'tuition_center', 20, 'language_center', 10, 'tutor', 5))
 where id = 1 and not (prices ? 'storage_included_gb');

update public.owner_price_list
   set prices = prices || jsonb_build_object('platform',
         jsonb_build_object('plan', 'free', 'db_limit_mb', 500, 'storage_limit_gb', 1))
 where id = 1 and not (prices ? 'platform');

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
-- Row counts per school for one table, as {"<school id>": n}. Skips tables or
-- columns that do not exist, so it works on every version of the database.
create or replace function public._ops_counts(p_table text, p_since_col text default null, p_days int default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_where text := '';
  v_out jsonb;
begin
  if to_regclass('public.' || p_table) is null then return '{}'::jsonb; end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = p_table and column_name = 'school_id') then
    return '{}'::jsonb;
  end if;
  if p_since_col is not null then
    if not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = p_table and column_name = p_since_col) then
      return '{}'::jsonb;
    end if;
    v_where := format(' and %I >= now() - make_interval(days => %s)', p_since_col, coalesce(p_days, 30));
  end if;
  execute format(
    'select coalesce(jsonb_object_agg(k, n), ''{}''::jsonb) from (
       select school_id::text k, count(*) n from public.%I where school_id is not null %s group by 1) x',
    p_table, v_where) into v_out;
  return v_out;
exception when others then
  return '{}'::jsonb;
end;
$$;

-- Storage per school (estimated). Each file is matched to a school by, in order:
-- its uploader's login, or any folder in its path that is a school, student or
-- class id. Files that match nothing are counted as "unassigned".
create or replace function public._ops_storage()
returns jsonb
language plpgsql stable security definer set search_path = public, storage
as $$
declare
  v_ids text := 'select id::text as k, id::text as school from public.schools
                 union all select id::text, school_id::text from public.students where school_id is not null';
  v_out jsonb;
begin
  if to_regclass('storage.objects') is null then
    return jsonb_build_object('available', false);
  end if;
  -- optional sources, only if they exist
  if to_regclass('public.classes') is not null then
    v_ids := v_ids || ' union all select id::text, school_id::text from public.classes where school_id is not null';
  end if;
  if to_regclass('public.profiles') is not null then
    v_ids := v_ids || ' union all select id::text, school_id::text from public.profiles where school_id is not null';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'students' and column_name = 'auth_user_id') then
    v_ids := v_ids || ' union all select auth_user_id::text, school_id::text from public.students where auth_user_id is not null and school_id is not null';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'teachers' and column_name = 'auth_user_id') then
    v_ids := v_ids || ' union all select auth_user_id::text, school_id::text from public.teachers where auth_user_id is not null and school_id is not null';
  end if;
  if to_regclass('public.portal_sessions') is not null then
    v_ids := v_ids || ' union all select auth_uid::text, school_id::text from public.portal_sessions where school_id is not null';
  end if;

  -- Matching uses plain equality joins, so it stays fast with many files.
  execute format($q$
    with ids as (select k, min(school) as school from (%s) s where k is not null group by k),
    objs as (
      select o.id::text as oid, o.bucket_id, o.name,
             coalesce((o.metadata ->> 'size')::bigint, 0) as bytes,
             coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') as uploader
        from storage.objects o
    ),
    segs as (
      select ob.oid, seg.pos, seg.part
        from objs ob, unnest(string_to_array(ob.name, '/')) with ordinality as seg(part, pos)
    ),
    cands as (
      select oid, 0::bigint as pos, uploader as key from objs where uploader is not null
      union all select oid, pos, regexp_replace(part, '^(class-|school_qrs_)', '') from segs
      union all select oid, pos, split_part(part, '_', 1) from segs
    ),
    hit as (
      select distinct on (c.oid) c.oid, i.school
        from cands c join ids i on i.k = c.key
       order by c.oid, c.pos
    ),
    matched as (
      select ob.bucket_id, ob.bytes, h.school
        from objs ob left join hit h on h.oid = ob.oid
    )
    select jsonb_build_object(
      'available', true,
      'total_bytes', coalesce((select sum(bytes) from matched), 0),
      'files', (select count(*) from matched),
      'by_school', coalesce((select jsonb_object_agg(school, jsonb_build_object('bytes', b, 'files', f))
                               from (select school, sum(bytes) b, count(*) f from matched where school is not null group by school) x), '{}'::jsonb),
      'unassigned_bytes', coalesce((select sum(bytes) from matched where school is null), 0),
      'by_bucket', coalesce((select jsonb_object_agg(bucket_id, jsonb_build_object('bytes', b, 'files', f))
                               from (select bucket_id, sum(bytes) b, count(*) f from matched group by bucket_id) y), '{}'::jsonb))
  $q$, v_ids) into v_out;
  return v_out;
exception when others then
  return jsonb_build_object('available', false, 'error', sqlerrm);
end;
$$;

-- Distinct parent emails per school (primary and secondary).
create or replace function public._ops_parents()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare v_out jsonb; v_sql text;
begin
  v_sql := 'select school_id::text s, lower(trim(parent_email)) e from public.students
             where school_id is not null and coalesce(trim(parent_email), '''') <> ''''';
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'students' and column_name = 'secondary_parent_email') then
    v_sql := v_sql || ' union select school_id::text, lower(trim(secondary_parent_email)) from public.students
                         where school_id is not null and coalesce(trim(secondary_parent_email), '''') <> ''''';
  end if;
  execute format('select coalesce(jsonb_object_agg(s, n), ''{}''::jsonb) from (select s, count(distinct e) n from (%s) p group by s) x', v_sql)
    into v_out;
  return v_out;
exception when others then
  return '{}'::jsonb;
end;
$$;

-- Last activity per school: newest school data row, portal login/page view,
-- or admin sign-in/session (same as in school_archive.sql).
create or replace function public._ops_last_activity()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_out   jsonb := '{}'::jsonb;
  v_part  jsonb;
  v_sql   text;
  v_parts text[] := array[]::text[];
  t       record;
begin
  for t in
    select c.table_name
      from information_schema.columns c
      join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
     where c.table_schema = 'public' and c.column_name = 'created_at' and tb.table_type = 'BASE TABLE'
       and c.table_name not in ('owner_invoices', 'owner_payments', 'school_subscriptions', 'school_archive',
                                'school_purge_files', '_fix_admin_role_backup', 'schools')
       and exists (select 1 from information_schema.columns s
                    where s.table_schema = 'public' and s.table_name = c.table_name and s.column_name = 'school_id')
  loop
    v_parts := v_parts || format(
      'select school_id::text s, max(created_at)::timestamptz t from public.%I where school_id is not null group by 1',
      t.table_name);
  end loop;

  if to_regclass('public.portal_sessions') is not null then
    v_parts := v_parts || 'select school_id s, max(last_seen_at) t from public.portal_sessions where school_id is not null group by 1'::text;
  end if;
  v_parts := v_parts || 'select p.school_id::text s, max(u.last_sign_in_at) t from public.profiles p join auth.users u on u.id = p.id where p.school_id is not null group by 1'::text;
  v_parts := v_parts || $q$select p.school_id::text s,
                                  max(coalesce((to_jsonb(se) ->> 'refreshed_at')::timestamptz,
                                               (to_jsonb(se) ->> 'updated_at')::timestamptz,
                                               (to_jsonb(se) ->> 'created_at')::timestamptz)) t
                             from public.profiles p join auth.sessions se on se.user_id = p.id
                            where p.school_id is not null group by 1$q$::text;

  foreach v_sql in array v_parts loop
    begin
      execute format('select coalesce(jsonb_object_agg(s, t), ''{}''::jsonb) from (%s) q where s is not null and t is not null', v_sql)
        into v_part;
    exception when others then
      v_part := '{}'::jsonb;   -- a table that does not fit is skipped
    end;
    -- keep the later time per school
    select coalesce(jsonb_object_agg(k, to_jsonb(m)), '{}'::jsonb) into v_out
      from (select k, max(v::timestamptz) m
              from (select key k, value #>> '{}' v from jsonb_each(v_out)
                    union all select key, value #>> '{}' from jsonb_each(v_part)) z
             group by k) w;
  end loop;
  return v_out;
end;
$$;

-- Platform health: things worth knowing as the owner.
create or replace function public._ops_health()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v jsonb := '{}'::jsonb;
  v_tmp jsonb;
begin
  -- tables anyone could read because Row Level Security is off
  select coalesce(jsonb_agg(c.relname order by c.relname), '[]'::jsonb) into v_tmp
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
  v := v || jsonb_build_object('tables_without_rls', v_tmp);

  -- private file buckets
  begin
    select coalesce(jsonb_object_agg(id, public), '{}'::jsonb) into v_tmp
      from storage.buckets where id in ('payment_receipts', 'report_cards');
    v := v || jsonb_build_object('private_buckets', v_tmp);
  exception when others then null;
  end;

  -- school lock (Phase 3b)
  begin
    execute 'select public.school_lock_active()' into v_tmp;
    v := v || jsonb_build_object('school_lock', v_tmp);
  exception when others then
    v := v || jsonb_build_object('school_lock', null);
  end;

  -- logins
  begin
    select v || jsonb_build_object(
             'auth_users', count(*),
             'anonymous_users', count(*) filter (where coalesce((to_jsonb(u) ->> 'is_anonymous')::boolean, false)),
             'anonymous_users_old', count(*) filter (where coalesce((to_jsonb(u) ->> 'is_anonymous')::boolean, false)
                                                      and coalesce(u.last_sign_in_at, u.created_at) < now() - interval '30 days'))
      into v
      from auth.users u;
  exception when others then null;
  end;

  if to_regclass('public.portal_sessions') is not null then
    v := v || jsonb_build_object(
      'sessions_24h', (select count(*) from public.portal_sessions where last_seen_at > now() - interval '24 hours'),
      'sessions_7d', (select count(*) from public.portal_sessions where last_seen_at > now() - interval '7 days'),
      'sessions_total', (select count(*) from public.portal_sessions));
  end if;

  -- database size and the biggest tables
  v := v || jsonb_build_object(
    'db_bytes', pg_database_size(current_database()),
    'biggest_tables', (select coalesce(jsonb_agg(t), '[]'::jsonb) from (
        select c.relname as name, pg_total_relation_size(c.oid) as bytes, greatest(c.reltuples, 0)::bigint as rows
          from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relkind = 'r'
         order by pg_total_relation_size(c.oid) desc limit 10) t));
  return v;
end;
$$;

-- -----------------------------------------------------------------------------
-- Owner console: one call returns everything the page shows.
-- -----------------------------------------------------------------------------
create or replace function public.owner_ops_overview()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_prices   jsonb;
  v_storage  jsonb;
  v_students jsonb := public._ops_counts('students');
  v_teachers jsonb := public._ops_counts('teachers');
  v_staff    jsonb := public._ops_counts('student_services');
  v_classes  jsonb := public._ops_counts('classes');
  v_msgs     jsonb := public._ops_counts('messages', 'created_at', 30);
  v_attend   jsonb := public._ops_counts('attendance_records', 'created_at', 30);
  v_hw       jsonb := public._ops_counts('homework_assignments', 'created_at', 30);
  v_parents  jsonb := public._ops_parents();
  v_active   jsonb := public._ops_last_activity();
  v_schools  jsonb;
begin
  perform public._real_owner_only();
  v_prices := (select prices from public.owner_price_list where id = 1);
  v_storage := public._ops_storage();

  select coalesce(jsonb_agg(row order by row ->> 'name'), '[]'::jsonb) into v_schools
  from (
    select jsonb_build_object(
      'id', sc.id::text,
      'name', sc.name,
      'email', to_jsonb(sc) ->> 'email',
      'created_at', to_jsonb(sc) ->> 'created_at',
      'package', sub ->> 'package',
      'edition', sub ->> 'edition',
      'state', public._owner_state(sub),
      'paid_until', sub ->> 'paid_until',
      'students', coalesce((v_students ->> sc.id::text)::int, 0),
      'student_limit', lim.student_limit,
      'teachers', coalesce((v_teachers ->> sc.id::text)::int, 0),
      'staff', coalesce((v_staff ->> sc.id::text)::int, 0),
      'parents', coalesce((v_parents ->> sc.id::text)::int, 0),
      'classes', coalesce((v_classes ->> sc.id::text)::int, 0),
      'messages_30d', coalesce((v_msgs ->> sc.id::text)::int, 0),
      'attendance_30d', coalesce((v_attend ->> sc.id::text)::int, 0),
      'homework_30d', coalesce((v_hw ->> sc.id::text)::int, 0),
      'last_activity', v_active ->> sc.id::text,
      'storage_bytes', coalesce((v_storage -> 'by_school' -> sc.id::text ->> 'bytes')::bigint, 0),
      'storage_files', coalesce((v_storage -> 'by_school' -> sc.id::text ->> 'files')::int, 0),
      'storage_limit_gb',
         coalesce((v_prices -> 'storage_included_gb' ->> (sub ->> 'package'))::numeric, 0)
         + 50 * coalesce((sub -> 'addons' ->> 'extra_storage')::numeric, 0)
    ) as row
    from public.schools sc
    cross join lateral (select public._owner_subscription(sc.id) as sub) s
    cross join lateral (
      -- Paid student limit: the tier on the latest bill ("Up to 300"), plus
      -- Extra Students blocks. "Above ..." tiers and schools with no bill have no limit.
      select case
               when inv.first_label ~ 'Up to [0-9]+' then
                 substring(inv.first_label from 'Up to ([0-9]+)')::int
                 + coalesce((sub -> 'addons' ->> 'extra_students')::int, 0)
                   * coalesce((v_prices -> 'addons' -> 'extra_students' ->> 'block')::int, 50)
               else null
             end as student_limit
        from (select (select i.lines -> 0 ->> 'label' from public.owner_invoices i
                        where i.school_id = sc.id and i.status <> 'void'
                        order by i.period desc, i.created_at desc limit 1) as first_label) inv
    ) lim
  ) x;

  return jsonb_build_object(
    'schools', v_schools,
    'storage', v_storage - 'by_school',
    'health', public._ops_health(),
    'platform', coalesce(v_prices -> 'platform', '{}'::jsonb),
    'storage_included_gb', coalesce(v_prices -> 'storage_included_gb', '{}'::jsonb),
    'generated_at', now());
end;
$$;

create or replace function public.owner_ops_save_platform(p_plan text, p_db_limit_mb int, p_storage_limit_gb int)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  perform public._real_owner_only();
  update public.owner_price_list
     set prices = prices || jsonb_build_object('platform', jsonb_build_object(
           'plan', coalesce(nullif(trim(p_plan), ''), 'free'),
           'db_limit_mb', greatest(coalesce(p_db_limit_mb, 500), 1),
           'storage_limit_gb', greatest(coalesce(p_storage_limit_gb, 1), 1))),
         updated_at = now()
   where id = 1;
  return (select prices -> 'platform' from public.owner_price_list where id = 1);
end;
$$;

-- -----------------------------------------------------------------------------
-- Team: who may open the consoles.
-- The person needs a login first (Supabase > Authentication > Users > Add user).
-- -----------------------------------------------------------------------------
create or replace function public.owner_team_list()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public._real_owner_only();
  return coalesce((
    select jsonb_agg(jsonb_build_object('user_id', o.user_id, 'email', u.email, 'role', o.role,
                                        'added_at', o.added_at, 'last_sign_in_at', u.last_sign_in_at,
                                        'is_me', o.user_id = auth.uid())
                     order by o.role desc, u.email)
      from public.platform_owners o left join auth.users u on u.id = o.user_id), '[]'::jsonb);
end;
$$;

create or replace function public.owner_team_add(p_email text, p_role text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_user uuid;
begin
  perform public._real_owner_only();
  if p_role not in ('owner', 'finance') then
    raise exception 'Role must be owner or finance.' using errcode = '22023';
  end if;
  select id into v_user from auth.users where lower(email) = lower(trim(p_email)) limit 1;
  if v_user is null then
    raise exception 'No login with that email. Create it first in Supabase > Authentication > Users.' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles p where p.id = v_user and p.school_id is not null) then
    raise exception 'That login belongs to a school. Use a separate login for console staff.' using errcode = '22023';
  end if;
  insert into public.platform_owners (user_id, role) values (v_user, p_role)
  on conflict (user_id) do update set role = excluded.role;
  return public.owner_team_list();
end;
$$;

create or replace function public.owner_team_remove(p_user uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  perform public._real_owner_only();
  if p_user = auth.uid() then
    raise exception 'You cannot remove yourself.' using errcode = '22023';
  end if;
  delete from public.platform_owners where user_id = p_user;
  return public.owner_team_list();
end;
$$;

-- -----------------------------------------------------------------------------
-- Permissions
-- -----------------------------------------------------------------------------
revoke execute on function public._real_owner_only()            from public, anon, authenticated;
revoke execute on function public._ops_counts(text, text, int)  from public, anon, authenticated;
revoke execute on function public._ops_storage()                from public, anon, authenticated;
revoke execute on function public._ops_parents()                from public, anon, authenticated;
revoke execute on function public._ops_last_activity()          from public, anon, authenticated;
revoke execute on function public._ops_health()                 from public, anon, authenticated;

revoke execute on function public.platform_role()                          from public, anon;
revoke execute on function public.owner_ops_overview()                     from public, anon;
revoke execute on function public.owner_ops_save_platform(text, int, int)  from public, anon;
revoke execute on function public.owner_team_list()                        from public, anon;
revoke execute on function public.owner_team_add(text, text)               from public, anon;
revoke execute on function public.owner_team_remove(uuid)                  from public, anon;

grant execute on function public.platform_role()                          to authenticated;
grant execute on function public.owner_ops_overview()                     to authenticated;
grant execute on function public.owner_ops_save_platform(text, int, int)  to authenticated;
grant execute on function public.owner_team_list()                        to authenticated;
grant execute on function public.owner_team_add(text, text)               to authenticated;
grant execute on function public.owner_team_remove(uuid)                  to authenticated;

commit;

notify pgrst, 'reload schema';

-- CHECK (one result): console staff by role.
select role, count(*) as people from public.platform_owners group by role order by role;

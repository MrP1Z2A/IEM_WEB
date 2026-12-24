-- =============================================================================
-- UNDO school_archive.sql
-- =============================================================================
-- Every ARCHIVED school works again at once (its data was never touched).
-- Schools already DELETED FOR GOOD stay deleted: their data is gone. They stay
-- impossible to log into, because their school password was removed.
-- =============================================================================

begin;

-- Phase 3d's report-card rules back to exactly how they were.
do $$
declare
  b record;
  v_cmd text;
begin
  if to_regclass('public._school_archive_policy_backup') is null then
    return;
  end if;
  for b in select * from public._school_archive_policy_backup loop
    select lower(cmd) into v_cmd from pg_policies
     where schemaname = 'storage' and tablename = 'objects' and policyname = b.policyname;
    if v_cmd is null then
      continue;
    end if;
    execute format('drop policy %I on storage.objects', b.policyname);
    execute format('create policy %I on storage.objects as restrictive for %s to authenticated using (%s)',
                   b.policyname, v_cmd, b.qual);
  end loop;
end;
$$;

drop policy if exists owner_purge_files_read on storage.objects;
drop policy if exists owner_purge_files_delete on storage.objects;

drop trigger if exists a_block_archived_school on public.profiles;
drop trigger if exists a_block_archived_school on public.portal_sessions;

-- The three lock functions exactly as before: the saved originals if there are
-- any, otherwise the versions from Phase 3a / school setup (below).
create or replace function public.app_school_id()
returns text
language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select p.school_id::text from public.profiles p where p.id = auth.uid() limit 1),
    (select s.school_id from public.portal_sessions s where s.auth_uid = auth.uid())
  )
$$;

create or replace function public.app_person()
returns jsonb
language sql stable security definer set search_path = public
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

create or replace function public.current_school_id()
returns uuid
language sql stable security definer set search_path = public
as $$
  select p.school_id
  from public.profiles p
  where p.id = auth.uid()
  limit 1
$$;

do $$
declare b record;
begin
  if to_regclass('public._school_archive_function_backup') is null then
    return;
  end if;
  for b in select * from public._school_archive_function_backup loop
    execute b.def;
  end loop;
end;
$$;

drop function if exists public.owner_school_purge_files(uuid);
drop function if exists public.owner_school_purge(uuid, text);
drop function if exists public.owner_school_restore(uuid);
drop function if exists public.owner_school_archive(uuid);
drop function if exists public.owner_school_archive_list();
drop function if exists public._school_files(uuid);
drop function if exists public._owner_purge_file(text, text);
drop function if exists public._block_archived_school();
drop function if exists public._school_is_archived(text);

drop table if exists public.school_purge_files;
drop table if exists public.school_archive;
drop table if exists public._school_archive_policy_backup;
drop table if exists public._school_archive_function_backup;

commit;

notify pgrst, 'reload schema';

-- CHECK (one result): removed = true.
select to_regclass('public.school_archive') is null as removed;

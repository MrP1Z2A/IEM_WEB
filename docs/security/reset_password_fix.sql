-- =============================================================================
-- FIX: "Reset password" in the SMS says "The new password could not be saved"
-- =============================================================================
-- Until now the Reset button changed the student's row and the database turned
-- the password into a login password in the background. When the database
-- silently refused that change, the screen could only guess why.
--
-- This adds ONE database step that does the whole reset itself:
--   admin_reset_portal_password(kind, person_id, new_password)
-- It checks that you are an owner / admin / staff of the person's school, then
-- saves the new password (scrambled for login, readable for "View" until the
-- person changes it). If something is wrong it says exactly what.
--
-- Nothing else changes. Safe to run more than once.
-- Undo: docs/security/reset_password_fix_rollback.sql
-- =============================================================================

begin;

create or replace function public.admin_reset_portal_password(p_kind text, p_person_id text, p_password text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_role   text := public.current_profile_role();
  v_school uuid := public.current_school_id();
  v_table  text;
  v_person_school text;
begin
  if auth.uid() is null then
    raise exception 'You are not logged in. Log out and back in, then try again.' using errcode = '42501';
  end if;
  if coalesce(v_role, '') not in ('owner', 'admin', 'staff') then
    raise exception 'This login is "%", not a school admin. Log out and back in with the school name and school password, then try again.',
      coalesce(v_role, 'not linked') using errcode = '42501';
  end if;
  if v_school is null then
    raise exception 'This login is not linked to an active school. Log out and back in, then try again.' using errcode = '42501';
  end if;

  v_table := case p_kind when 'student' then 'students'
                         when 'teacher' then 'teachers'
                         when 'student_service' then 'student_services' end;
  if v_table is null then
    raise exception 'Unknown kind of person.' using errcode = '22023';
  end if;
  if length(coalesce(p_password, '')) < 6 then
    raise exception 'The new password must have at least 6 characters.' using errcode = '22023';
  end if;

  execute format('select school_id::text from public.%I where id::text = $1', v_table)
    into v_person_school using p_person_id;
  if v_person_school is null then
    raise exception 'This person was not found (they may have been deleted). Refresh the page and try again.' using errcode = 'P0002';
  end if;
  if v_person_school <> v_school::text then
    raise exception 'This person belongs to another school.' using errcode = '42501';
  end if;

  insert into public.portal_credentials as c
    (person_kind, person_id, school_id, password_hash, issued_password, issued_at)
  values
    (p_kind, p_person_id, v_person_school,
     extensions.crypt(p_password, extensions.gen_salt('bf', 8)), p_password, now())
  on conflict (person_kind, person_id) do update
    set school_id       = excluded.school_id,
        password_hash   = excluded.password_hash,
        issued_password = excluded.issued_password,
        issued_at       = excluded.issued_at,
        failed_attempts = 0,
        locked_until    = null,
        updated_at      = now();

  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = v_table and column_name = 'temp_password_created_at') then
    execute format('update public.%I set temp_password_created_at = now() where id::text = $1', v_table) using p_person_id;
  end if;

  return jsonb_build_object('ok', true);
end
$$;

revoke execute on function public.admin_reset_portal_password(text, text, text) from public, anon;
grant execute on function public.admin_reset_portal_password(text, text, text) to authenticated;

commit;

notify pgrst, 'reload schema';

-- CHECK (one row): reset_step_installed = true
select exists (select 1 from pg_proc where proname = 'admin_reset_portal_password') as reset_step_installed;

-- =============================================================================
-- SSD edition, stage 2: licence for the offline desktop app
-- =============================================================================
-- Run once in Supabase -> SQL Editor (paste the whole file, press Run).
-- Safe to run again. It adds; it does not change or delete school data.
--
-- What it adds:
--   * A secret key that never leaves the database. Each SSD school gets its own
--     key made from it; licences and backup codes are signed with that key, so
--     a PC can check them without internet.
--   * ssd_devices: the PCs (and IEM USB sticks) linked to each SSD school.
--   * ssd_link_device / ssd_check_in: called by the desktop app (first setup and
--     whenever the PC has internet) to pick up the school's "Paid until" date.
--   * owner_ssd_status / owner_ssd_add_months / owner_ssd_unlink: the SSD panel
--     in the Owner console (+ months, backup code, linked PCs).
-- =============================================================================

begin;

-- 1. The secret key (only database functions can read it) ---------------------
create schema if not exists iem_private;
revoke all on schema iem_private from public, anon, authenticated;

create table if not exists iem_private.ssd_secret (
  id     integer primary key check (id = 1),
  master bytea   not null
);
insert into iem_private.ssd_secret (id, master)
values (1, extensions.gen_random_bytes(32))
on conflict (id) do nothing;
revoke all on iem_private.ssd_secret from public, anon, authenticated;

-- 2. Linked PCs ----------------------------------------------------------------
create table if not exists public.ssd_devices (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  token_hash    text not null unique,
  dongle_id     text,
  dongle_serial text,
  computer      text,
  platform      text,
  app_version   text,
  linked_at     timestamptz not null default now(),
  last_seen_at  timestamptz,
  revoked_at    timestamptz
);
create index if not exists ssd_devices_school_idx on public.ssd_devices (school_id);
alter table public.ssd_devices enable row level security;
revoke all on public.ssd_devices from anon, authenticated;

-- 3. Helpers (not callable from the website) -----------------------------------
create or replace function public._ssd_school_key(p_school uuid)
returns bytea
language sql stable security definer
set search_path = public, extensions
as $$
  select extensions.hmac(convert_to('iem-ssd-school:' || p_school::text, 'UTF8'),
                         (select master from iem_private.ssd_secret where id = 1), 'sha256')
$$;

-- The signed licence a PC keeps. The PC checks the signature with the school key.
create or replace function public._ssd_licence(p_school uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public, extensions
as $$
declare
  v_sub    record;
  v_until  text;
  v_status text;
  v_pkg    text;
  v_issued bigint := floor(extract(epoch from now()))::bigint;
  v_grace  integer := coalesce((select (prices ->> 'grace_days')::int from public.owner_price_list where id = 1), 7);
  v_text   text;
begin
  select s.paid_until, s.status, s.package, s.addons, s.edition into v_sub
    from public.school_subscriptions s where s.school_id = p_school;
  v_until  := coalesce(to_char(v_sub.paid_until, 'YYYY-MM-DD'), '');
  v_status := case when public._school_is_archived(p_school::text) then 'suspended'
                   else coalesce(v_sub.status, 'active') end;
  v_pkg    := coalesce(v_sub.package, 'tutor');
  v_text   := concat_ws('|', 'iem-licence-1', p_school::text, v_until, v_status, v_pkg, v_grace::text, v_issued::text);
  return jsonb_build_object(
    'school_id', p_school::text,
    'paid_until', nullif(v_until, ''),
    'status', v_status,
    'package', v_pkg,
    'addons', coalesce(v_sub.addons, '{}'::jsonb),
    'grace_days', v_grace,
    'issued_at', v_issued,
    'sig', encode(extensions.hmac(convert_to(v_text, 'UTF8'), public._ssd_school_key(p_school), 'sha256'), 'hex'));
end;
$$;

-- Backup code for a "Paid until" date: 12 letters/numbers, e.g. 4F7K-2M9Q-XA3B.
-- It holds the date (days since 2020-01-01) and part of a signature.
create or replace function public._ssd_code(p_school uuid, p_until date)
returns text
language plpgsql stable security definer
set search_path = public, extensions
as $$
declare
  v_days  integer := p_until - date '2020-01-01';
  v_mac   bytea;
  v_bits  varbit;
  v_abc   text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_out   text := '';
  i       integer;
begin
  if p_until is null or v_days < 0 or v_days > 65535 then
    return null;
  end if;
  v_mac  := extensions.hmac(convert_to('iem-code-1:' || p_school::text || ':' || v_days::text, 'UTF8'),
                            public._ssd_school_key(p_school), 'sha256');
  v_bits := v_days::bit(16)::varbit;
  for i in 0..4 loop
    v_bits := v_bits || get_byte(v_mac, i)::bit(8)::varbit;
  end loop;
  v_bits := v_bits || B'0000';                     -- 56 + 4 = 60 bits = 12 letters
  for i in 0..11 loop
    v_out := v_out || substr(v_abc, substring(v_bits from i * 5 + 1 for 5)::bit(5)::int + 1, 1);
  end loop;
  return substr(v_out, 1, 4) || '-' || substr(v_out, 5, 4) || '-' || substr(v_out, 9, 4);
end;
$$;

revoke execute on function public._ssd_school_key(uuid) from public, anon, authenticated;
revoke execute on function public._ssd_licence(uuid) from public, anon, authenticated;
revoke execute on function public._ssd_code(uuid, date) from public, anon, authenticated;

-- 4. Called by the desktop app -------------------------------------------------
-- First setup (or a new IEM USB): checks the school like the School Login and
-- links this PC. Returns the PC's own token and the school key.
create or replace function public.ssd_link_device(p_name text, p_slug text, p_password_hash text, p_device jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_school public.schools%rowtype;
  v_hash   text := trim(coalesce(p_password_hash, ''));
  v_token  text;
  v_dev    jsonb := coalesce(p_device, '{}'::jsonb);
begin
  if trim(coalesce(p_name, '')) = '' or trim(coalesce(p_slug, '')) = '' then
    raise exception 'Enter the school name and short name.' using errcode = '22023';
  end if;
  if v_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'School password is required.' using errcode = '22023';
  end if;

  select * into v_school from public.schools s
   where lower(trim(s.name)) = lower(trim(p_name)) and s.slug = lower(trim(p_slug))
   limit 1;
  if v_school.id is null then
    raise exception 'School not found. Check the name and short name, or ask IEM to create your school first.' using errcode = 'P0002';
  end if;
  if public._school_is_archived(v_school.id::text) then
    raise exception 'This school has been archived. Please contact IEM to restore it.' using errcode = 'P0001';
  end if;
  if coalesce(nullif(trim(v_school.password_hash), ''), '') = '' then
    update public.schools set password_hash = v_hash where id = v_school.id;   -- first login sets it, as on the website
  elsif v_school.password_hash <> v_hash then
    raise exception 'Invalid school password.' using errcode = '28P01';
  end if;
  if not exists (select 1 from public.school_subscriptions s where s.school_id = v_school.id and s.edition = 'ssd') then
    raise exception 'This school is not on the SSD (offline) edition. Ask IEM to switch it in the Finance console.' using errcode = 'P0001';
  end if;

  -- Registering again from the same PC (e.g. a new IEM USB) replaces its old link.
  if coalesce(v_dev ->> 'previous_token', '') <> '' then
    update public.ssd_devices set revoked_at = now()
     where school_id = v_school.id and revoked_at is null
       and token_hash = encode(extensions.digest(v_dev ->> 'previous_token', 'sha256'), 'hex');
  end if;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.ssd_devices (school_id, token_hash, dongle_id, dongle_serial, computer, platform, app_version, last_seen_at)
  values (v_school.id, encode(extensions.digest(v_token, 'sha256'), 'hex'),
          left(v_dev ->> 'dongle_id', 100), left(v_dev ->> 'dongle_serial', 100), left(v_dev ->> 'computer', 100),
          left(v_dev ->> 'platform', 40), left(v_dev ->> 'app_version', 40), now());

  return jsonb_build_object(
    'school_id', v_school.id::text,
    'name', v_school.name,
    'slug', v_school.slug,
    'device_token', v_token,
    'school_key', encode(public._ssd_school_key(v_school.id), 'hex'),
    'licence', public._ssd_licence(v_school.id),
    'server_time', floor(extract(epoch from now()))::bigint);
end;
$$;

-- Whenever the PC has internet: returns the latest licence.
create or replace function public.ssd_check_in(p_token text, p_device jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_dev  public.ssd_devices%rowtype;
  v_info jsonb := coalesce(p_device, '{}'::jsonb);
begin
  select * into v_dev from public.ssd_devices
   where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
  if v_dev.id is null or v_dev.revoked_at is not null then
    raise exception 'This PC is not linked to a school any more. Register it again.' using errcode = '28000';
  end if;
  update public.ssd_devices
     set last_seen_at = now(),
         app_version = coalesce(left(v_info ->> 'app_version', 40), app_version),
         computer = coalesce(left(v_info ->> 'computer', 100), computer)
   where id = v_dev.id;
  return jsonb_build_object('licence', public._ssd_licence(v_dev.school_id),
                            'server_time', floor(extract(epoch from now()))::bigint);
end;
$$;

revoke execute on function public.ssd_link_device(text, text, text, jsonb) from public;
revoke execute on function public.ssd_check_in(text, jsonb) from public;
grant execute on function public.ssd_link_device(text, text, text, jsonb) to anon, authenticated;
grant execute on function public.ssd_check_in(text, jsonb) to anon, authenticated;

-- 5. Owner console ---------------------------------------------------------------
create or replace function public.owner_ssd_status(p_school uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public, extensions
as $$
declare
  v_sub record;
begin
  perform public._owner_only();
  select s.edition, s.paid_until, s.status into v_sub from public.school_subscriptions s where s.school_id = p_school;
  return jsonb_build_object(
    'edition', coalesce(v_sub.edition, 'cloud'),
    'paid_until', v_sub.paid_until,
    'status', coalesce(v_sub.status, 'active'),
    'state', public._owner_state(public._owner_subscription(p_school)),
    'code', case when v_sub.edition = 'ssd' then public._ssd_code(p_school, v_sub.paid_until) end,
    'devices', coalesce((select jsonb_agg(jsonb_build_object(
                  'id', d.id, 'computer', d.computer, 'platform', d.platform, 'app_version', d.app_version,
                  'dongle_id', d.dongle_id, 'linked_at', d.linked_at, 'last_seen_at', d.last_seen_at,
                  'revoked_at', d.revoked_at) order by d.revoked_at nulls first, d.last_seen_at desc nulls last)
                 from public.ssd_devices d where d.school_id = p_school), '[]'::jsonb));
end;
$$;

-- "+ months": extends Paid until (from today if it has already passed).
create or replace function public.owner_ssd_add_months(p_school uuid, p_months integer)
returns jsonb
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_from date;
begin
  perform public._owner_only();
  if coalesce(p_months, 0) < 1 or p_months > 24 then
    raise exception 'Add between 1 and 24 months.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.school_subscriptions s where s.school_id = p_school and s.edition = 'ssd') then
    raise exception 'This school is not on the SSD edition. Switch it in the Finance console first.' using errcode = '22023';
  end if;
  select case when paid_until is not null and paid_until >= current_date then paid_until else current_date end
    into v_from from public.school_subscriptions where school_id = p_school;
  update public.school_subscriptions
     set paid_until = (v_from + make_interval(months => p_months))::date,
         status = case when status = 'trial' then 'active' else status end,
         updated_at = now()
   where school_id = p_school;
  return public.owner_ssd_status(p_school);
end;
$$;

-- Unlink a PC (lost, replaced). It keeps working offline until its licence runs out.
create or replace function public.owner_ssd_unlink(p_device uuid)
returns jsonb
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_school uuid;
begin
  perform public._owner_only();
  update public.ssd_devices set revoked_at = now() where id = p_device and revoked_at is null
  returning school_id into v_school;
  if v_school is null then
    raise exception 'That PC is already unlinked.' using errcode = '22023';
  end if;
  return public.owner_ssd_status(v_school);
end;
$$;

revoke execute on function public.owner_ssd_status(uuid) from public, anon;
revoke execute on function public.owner_ssd_add_months(uuid, integer) from public, anon;
revoke execute on function public.owner_ssd_unlink(uuid) from public, anon;
grant execute on function public.owner_ssd_status(uuid) to authenticated;
grant execute on function public.owner_ssd_add_months(uuid, integer) to authenticated;
grant execute on function public.owner_ssd_unlink(uuid) to authenticated;

commit;

-- Tell the API about the new functions straight away.
notify pgrst, 'reload schema';

-- Check: should list 8 functions (_ssd_code ... ssd_link_device).
-- select proname from pg_proc where proname like '%ssd%' order by 1;

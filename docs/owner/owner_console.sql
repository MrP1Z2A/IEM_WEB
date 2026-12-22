-- =============================================================================
-- OWNER CONSOLE (iemsms.com/owner): packages, prices, invoices, payments
-- =============================================================================
-- Adds the data behind your private Owner console. Schools never see any of it
-- (decision A in the build plan): every table here is locked, and the console
-- reaches it only through functions that first check you are a platform owner.
--
--   platform_owners      who may open the console (your login)
--   owner_price_list     the price list from "IEM Price Update" (editable)
--   school_subscriptions each school's edition, package, add-ons, paid-until
--   owner_invoices       monthly bills (a frozen copy of each line)
--   owner_payments       payments you record (KBZPay, WavePay, bank, cash)
--
-- Schools that have no subscription yet count as "Full School, cloud", so
-- nothing changes for current schools (build plan, phase 1).
--
-- STEP 2 at the bottom adds YOUR login as the platform owner: type your email
-- there before running. Safe to run more than once.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- Tables (all locked: no direct access from the browser)
-- -----------------------------------------------------------------------------
create table if not exists public.platform_owners (
  user_id  uuid primary key,
  added_at timestamptz not null default now()
);

create table if not exists public.owner_price_list (
  id         int primary key default 1 check (id = 1),
  prices     jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.school_subscriptions (
  school_id  uuid primary key references public.schools(id) on delete cascade,
  edition    text not null default 'cloud' check (edition in ('cloud', 'ssd')),
  package    text not null default 'full_school'
             check (package in ('full_school', 'tuition_center', 'language_center', 'tutor')),
  addons     jsonb not null default '{}'::jsonb,
  paid_until date,
  status     text not null default 'active' check (status in ('trial', 'active', 'suspended')),
  notes      text,
  updated_at timestamptz not null default now(),
  constraint ssd_is_tutor check (edition = 'cloud' or package = 'tutor')
);

create table if not exists public.owner_invoices (
  id         uuid primary key default gen_random_uuid(),
  number     bigint generated always as identity,
  school_id  uuid not null references public.schools(id) on delete cascade,
  period     text not null check (period ~ '^\d{4}-\d{2}$'),
  lines      jsonb not null,
  total_mmk  bigint not null,
  status     text not null default 'unpaid' check (status in ('unpaid', 'paid', 'void')),
  created_at timestamptz not null default now(),
  paid_at    timestamptz
);
create index if not exists owner_invoices_school_idx on public.owner_invoices (school_id, period);

create table if not exists public.owner_payments (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  invoice_id uuid references public.owner_invoices(id) on delete set null,
  amount_mmk bigint not null check (amount_mmk >= 0),
  method     text not null check (method in ('kbzpay', 'wavepay', 'bank', 'cash', 'other')),
  paid_on    date not null default current_date,
  months     int not null default 1 check (months between 0 and 24),
  note       text,
  created_at timestamptz not null default now()
);
create index if not exists owner_payments_school_idx on public.owner_payments (school_id, paid_on);

do $$
declare t text;
begin
  foreach t in array array['platform_owners', 'owner_price_list', 'school_subscriptions',
                           'owner_invoices', 'owner_payments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end;
$$;

-- The price list from "IEM Price Update" (only inserted the first time).
insert into public.owner_price_list (id, prices) values (1, $json$
{
  "packages": {
    "full_school":     {"label": "Full School",     "tiers": [{"max": 100, "price": 171000}, {"max": 300, "price": 510000}, {"max": 500, "price": 805000}, {"max": 800, "price": 1264000}, {"max": 1000, "price": 1520000}], "above_rate": 1200},
    "tuition_center":  {"label": "Tuition Center",  "tiers": [{"max": 100, "price": 130000}, {"max": 300, "price": 330000}, {"max": 500, "price": 535000}, {"max": 800, "price": 840000},  {"max": 1000, "price": 998000}],  "above_rate": 800},
    "language_center": {"label": "Language Center", "tiers": [{"max": 100, "price": 70000},  {"max": 300, "price": 207000}, {"max": 500, "price": 335000}, {"max": 800, "price": 520000},  {"max": 1000, "price": 600000}],  "above_rate": 500},
    "tutor":           {"label": "Tutor",           "tiers": [{"max": 100, "price": 41000},  {"max": 300, "price": 120000}, {"max": 500, "price": 195000}, {"max": 800, "price": 308000},  {"max": 1000, "price": 370000}],  "above_rate": 300}
  },
  "addons": {
    "parent_portal":   {"label": "Parent Portal",   "price": 50000, "included_in": ["full_school", "tuition_center"]},
    "student_service": {"label": "Student Service", "price": 50000, "included_in": ["full_school"]},
    "extra_storage":   {"label": "Extra Storage (per 50 GB)", "price": 75000},
    "extra_students":  {"label": "Extra Students (per 50)", "block": 50, "discount": 0.5}
  },
  "services": {
    "full_school":     {"installation": 0, "onsite_training": 300000, "online_training": 0},
    "tuition_center":  {"installation": 0, "onsite_training": 300000, "online_training": 0},
    "language_center": {"installation": 0, "onsite_training": 150000, "online_training": 0},
    "tutor":           {"installation": 0, "onsite_training": 50000,  "online_training": 0}
  },
  "ssd": {"once": 400000, "per_student": 100},
  "grace_days": 7
}
$json$::jsonb)
on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- Who is the owner?
-- -----------------------------------------------------------------------------
create or replace function public.is_platform_owner()
returns boolean
language sql stable security definer set search_path = public
as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
     and exists (select 1 from public.platform_owners o where o.user_id = auth.uid())
$$;

create or replace function public._owner_only()
returns void
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_platform_owner() then
    raise exception 'Only the platform owner can do this.' using errcode = '42501';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- The bill (build plan 2.5). One place, used by the console and by invoices.
-- -----------------------------------------------------------------------------
create or replace function public._owner_students(p_school uuid)
returns int
language sql stable security definer set search_path = public
as $$ select count(*)::int from public.students s where s.school_id::text = p_school::text $$;

create or replace function public._owner_subscription(p_school uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select jsonb_build_object('edition', s.edition, 'package', s.package, 'addons', s.addons,
                               'paid_until', s.paid_until, 'status', s.status, 'notes', s.notes,
                               'saved', true)
       from public.school_subscriptions s where s.school_id = p_school),
    jsonb_build_object('edition', 'cloud', 'package', 'full_school', 'addons', '{}'::jsonb,
                       'paid_until', null, 'status', 'active', 'notes', null, 'saved', false))
$$;

create or replace function public._owner_quote(p_school uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_prices   jsonb := (select prices from public.owner_price_list where id = 1);
  v_sub      jsonb := public._owner_subscription(p_school);
  v_pkg_key  text  := v_sub ->> 'package';
  v_pkg      jsonb := v_prices -> 'packages' -> (v_sub ->> 'package');
  v_addons   jsonb := coalesce(v_sub -> 'addons', '{}'::jsonb);
  v_students int   := public._owner_students(p_school);
  v_lines    jsonb := '[]'::jsonb;
  v_tier     jsonb;
  v_last     jsonb;
  v_base     bigint;
  v_tier_lbl text;
  v_per      numeric;
  v_qty      int;
begin
  if v_sub ->> 'edition' = 'ssd' then
    v_base := v_students * (v_prices -> 'ssd' ->> 'per_student')::bigint;
    v_lines := v_lines || jsonb_build_object(
      'label', format('SSD edition: %s students × %s MMK', v_students, v_prices -> 'ssd' ->> 'per_student'),
      'amount', v_base);
    return jsonb_build_object('students', v_students, 'tier', 'SSD', 'lines', v_lines,
                              'total', v_base, 'package', v_pkg_key, 'edition', 'ssd');
  end if;

  -- smallest tier that fits; above the last tier: rate × all students
  select t into v_tier from jsonb_array_elements(v_pkg -> 'tiers') t
   where (t ->> 'max')::int >= v_students
   order by (t ->> 'max')::int limit 1;
  select t into v_last from jsonb_array_elements(v_pkg -> 'tiers') t
   order by (t ->> 'max')::int desc limit 1;

  if v_tier is not null then
    v_base := (v_tier ->> 'price')::bigint;
    v_tier_lbl := 'Up to ' || (v_tier ->> 'max');
    v_per := (v_tier ->> 'price')::numeric / greatest((v_tier ->> 'max')::numeric, 1);
  else
    v_base := v_students * (v_pkg ->> 'above_rate')::bigint;
    v_tier_lbl := 'Above ' || (v_last ->> 'max');
    v_per := (v_pkg ->> 'above_rate')::numeric;
  end if;

  v_lines := v_lines || jsonb_build_object(
    'label', format('%s (%s students, %s)', v_pkg ->> 'label', v_students, v_tier_lbl),
    'amount', v_base);

  -- on/off add-ons, skipped when the package already includes them

  if coalesce((v_addons ->> 'parent_portal')::boolean, false)
     and not (v_prices -> 'addons' -> 'parent_portal' -> 'included_in') ? v_pkg_key then
    v_lines := v_lines || jsonb_build_object('label', v_prices -> 'addons' -> 'parent_portal' ->> 'label',
                                             'amount', (v_prices -> 'addons' -> 'parent_portal' ->> 'price')::bigint);
  end if;
  if coalesce((v_addons ->> 'student_service')::boolean, false)
     and not (v_prices -> 'addons' -> 'student_service' -> 'included_in') ? v_pkg_key then
    v_lines := v_lines || jsonb_build_object('label', v_prices -> 'addons' -> 'student_service' ->> 'label',
                                             'amount', (v_prices -> 'addons' -> 'student_service' ->> 'price')::bigint);
  end if;

  v_qty := coalesce((v_addons ->> 'extra_storage')::int, 0);
  if v_qty > 0 then
    v_lines := v_lines || jsonb_build_object(
      'label', format('%s × %s', v_prices -> 'addons' -> 'extra_storage' ->> 'label', v_qty),
      'amount', v_qty * (v_prices -> 'addons' -> 'extra_storage' ->> 'price')::bigint);
  end if;

  -- extra students: per block of 50, at a discount on this tier's per-student price
  v_qty := coalesce((v_addons ->> 'extra_students')::int, 0);
  if v_qty > 0 then
    v_lines := v_lines || jsonb_build_object(
      'label', format('%s × %s', v_prices -> 'addons' -> 'extra_students' ->> 'label', v_qty),
      'amount', round(v_qty * (v_prices -> 'addons' -> 'extra_students' ->> 'block')::numeric
                      * v_per * (1 - (v_prices -> 'addons' -> 'extra_students' ->> 'discount')::numeric))::bigint);
  end if;

  return jsonb_build_object(
    'students', v_students, 'tier', v_tier_lbl, 'lines', v_lines, 'package', v_pkg_key, 'edition', 'cloud',
    'total', (select coalesce(sum((l ->> 'amount')::bigint), 0) from jsonb_array_elements(v_lines) l));
end;
$$;

-- trial / active / grace / overdue / suspended / no date
create or replace function public._owner_state(p_sub jsonb)
returns text
language sql stable security definer set search_path = public
as $$
  select case
    when p_sub ->> 'status' = 'suspended' then 'suspended'
    when p_sub ->> 'status' = 'trial' and (p_sub ->> 'paid_until') is null then 'trial'
    when (p_sub ->> 'paid_until') is null then 'no_date'
    when (p_sub ->> 'paid_until')::date >= current_date then
      case when p_sub ->> 'status' = 'trial' then 'trial' else 'active' end
    when (p_sub ->> 'paid_until')::date + coalesce(
           (select (prices ->> 'grace_days')::int from public.owner_price_list where id = 1), 7)
         >= current_date then 'grace'
    else 'overdue'
  end
$$;

-- -----------------------------------------------------------------------------
-- Console functions (each one checks you are the owner first)
-- -----------------------------------------------------------------------------
create or replace function public.owner_overview()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public._owner_only();
  return coalesce((
    select jsonb_agg(row order by row ->> 'name')
    from (
      select jsonb_build_object(
               'id', sc.id::text,
               'name', sc.name,
               'slug', to_jsonb(sc) ->> 'slug',
               'email', to_jsonb(sc) ->> 'email',
               'phone', to_jsonb(sc) ->> 'phone',
               'created_at', to_jsonb(sc) ->> 'created_at',
               'teachers', (select count(*) from public.teachers t where t.school_id::text = sc.id::text),
               'subscription', public._owner_subscription(sc.id),
               'state', public._owner_state(public._owner_subscription(sc.id)),
               'quote', public._owner_quote(sc.id),
               'unpaid_invoices', (select count(*) from public.owner_invoices i
                                    where i.school_id = sc.id and i.status = 'unpaid')) as row
      from public.schools sc
    ) x
  ), '[]'::jsonb);
end;
$$;

create or replace function public.owner_school_detail(p_school uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public._owner_only();
  return jsonb_build_object(
    'subscription', public._owner_subscription(p_school),
    'state', public._owner_state(public._owner_subscription(p_school)),
    'quote', public._owner_quote(p_school),
    'invoices', coalesce((select jsonb_agg(to_jsonb(i) order by i.created_at desc)
                            from public.owner_invoices i where i.school_id = p_school), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(p) order by p.paid_on desc, p.created_at desc)
                            from public.owner_payments p where p.school_id = p_school), '[]'::jsonb));
end;
$$;

create or replace function public.owner_save_subscription(
  p_school uuid, p_edition text, p_package text, p_addons jsonb,
  p_paid_until date, p_status text, p_notes text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  perform public._owner_only();
  insert into public.school_subscriptions as s
         (school_id, edition, package, addons, paid_until, status, notes, updated_at)
  values (p_school, coalesce(p_edition, 'cloud'), coalesce(p_package, 'full_school'),
          coalesce(p_addons, '{}'::jsonb), p_paid_until, coalesce(p_status, 'active'),
          nullif(trim(coalesce(p_notes, '')), ''), now())
  on conflict (school_id) do update
     set edition = excluded.edition, package = excluded.package, addons = excluded.addons,
         paid_until = excluded.paid_until, status = excluded.status, notes = excluded.notes,
         updated_at = now();
  return public.owner_school_detail(p_school);
end;
$$;

-- p_extra_lines: one-time items, e.g. [{"label": "On-site training", "amount": 300000}]
create or replace function public.owner_create_invoice(p_school uuid, p_period text, p_extra_lines jsonb default '[]'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_lines jsonb;
  v_extra jsonb := '[]'::jsonb;
  v_line  jsonb;
begin
  perform public._owner_only();
  if p_period !~ '^\d{4}-\d{2}$' then
    raise exception 'The month must look like 2026-12.' using errcode = '22023';
  end if;
  if exists (select 1 from public.owner_invoices
              where school_id = p_school and period = p_period and status <> 'void') then
    raise exception 'This school already has a bill for %. Void it first to make a new one.', p_period
      using errcode = '23505';
  end if;

  for v_line in select l from jsonb_array_elements(coalesce(p_extra_lines, '[]'::jsonb)) l loop
    if trim(coalesce(v_line ->> 'label', '')) <> '' and coalesce((v_line ->> 'amount')::bigint, 0) <> 0 then
      v_extra := v_extra || jsonb_build_object('label', trim(v_line ->> 'label'),
                                               'amount', (v_line ->> 'amount')::bigint, 'one_time', true);
    end if;
  end loop;

  v_lines := (public._owner_quote(p_school) -> 'lines') || v_extra;
  insert into public.owner_invoices (school_id, period, lines, total_mmk)
  values (p_school, p_period, v_lines,
          (select coalesce(sum((l ->> 'amount')::bigint), 0) from jsonb_array_elements(v_lines) l));
  return public.owner_school_detail(p_school);
end;
$$;

create or replace function public.owner_void_invoice(p_invoice uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_school uuid;
begin
  perform public._owner_only();
  update public.owner_invoices set status = 'void'
   where id = p_invoice and status = 'unpaid'
  returning school_id into v_school;
  if v_school is null then
    raise exception 'Only an unpaid bill can be voided.' using errcode = '22023';
  end if;
  return public.owner_school_detail(v_school);
end;
$$;

-- Recording a payment moves paid-until forward by p_months (from today if it had lapsed).
create or replace function public.owner_record_payment(
  p_school uuid, p_invoice uuid, p_amount bigint, p_method text,
  p_paid_on date, p_months int, p_note text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_from date;
begin
  perform public._owner_only();
  insert into public.owner_payments (school_id, invoice_id, amount_mmk, method, paid_on, months, note)
  values (p_school, p_invoice, p_amount, p_method, coalesce(p_paid_on, current_date),
          coalesce(p_months, 1), nullif(trim(coalesce(p_note, '')), ''));

  if p_invoice is not null then
    update public.owner_invoices set status = 'paid', paid_at = now()
     where id = p_invoice and school_id = p_school and status = 'unpaid';
  end if;

  if coalesce(p_months, 1) > 0 then
    insert into public.school_subscriptions (school_id) values (p_school)
    on conflict (school_id) do nothing;
    select case when paid_until is not null and paid_until >= current_date then paid_until
                else current_date end
      into v_from
      from public.school_subscriptions where school_id = p_school;
    update public.school_subscriptions
       set paid_until = (v_from + make_interval(months => coalesce(p_months, 1)))::date,
           status = case when status = 'trial' then 'active' else status end,
           updated_at = now()
     where school_id = p_school;
  end if;
  return public.owner_school_detail(p_school);
end;
$$;

create or replace function public.owner_get_price_list()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public._owner_only();
  return (select prices from public.owner_price_list where id = 1);
end;
$$;

create or replace function public.owner_save_price_list(p_prices jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare k text;
begin
  perform public._owner_only();
  foreach k in array array['full_school', 'tuition_center', 'language_center', 'tutor'] loop
    if coalesce(jsonb_typeof(p_prices -> 'packages' -> k -> 'tiers'), '') <> 'array'
       or jsonb_array_length(p_prices -> 'packages' -> k -> 'tiers') = 0 then
      raise exception 'Price list is missing the tiers for %.', k using errcode = '22023';
    end if;
  end loop;
  update public.owner_price_list set prices = p_prices, updated_at = now() where id = 1;
  return p_prices;
end;
$$;

-- -----------------------------------------------------------------------------
-- Only you can change a school's plan/status fields (build plan, phase 1).
-- School admins could change them before.
-- -----------------------------------------------------------------------------
create or replace function public._guard_school_plan()
returns trigger
language plpgsql security invoker set search_path = public
as $$
begin
  if current_user = 'authenticated'
     and ((to_jsonb(new) ->> 'plan') is distinct from (to_jsonb(old) ->> 'plan')
          or (to_jsonb(new) ->> 'status') is distinct from (to_jsonb(old) ->> 'status'))
     and not public.is_platform_owner() then
    raise exception 'Only the platform owner can change a school''s plan or status.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists zzz_guard_school_plan on public.schools;
create trigger zzz_guard_school_plan before update on public.schools
  for each row execute function public._guard_school_plan();

-- -----------------------------------------------------------------------------
-- Permissions: helpers are private; console functions need a login (and then
-- refuse anyone who is not a platform owner).
-- -----------------------------------------------------------------------------
revoke execute on function public._owner_only()                   from public, anon, authenticated;
revoke execute on function public._owner_students(uuid)           from public, anon, authenticated;
revoke execute on function public._owner_subscription(uuid)       from public, anon, authenticated;
revoke execute on function public._owner_quote(uuid)              from public, anon, authenticated;
revoke execute on function public._owner_state(jsonb)             from public, anon, authenticated;
revoke execute on function public._guard_school_plan()            from public, anon, authenticated;

revoke execute on function public.is_platform_owner()             from public, anon;
revoke execute on function public.owner_overview()                from public, anon;
revoke execute on function public.owner_school_detail(uuid)       from public, anon;
revoke execute on function public.owner_save_subscription(uuid, text, text, jsonb, date, text, text) from public, anon;
revoke execute on function public.owner_create_invoice(uuid, text, jsonb) from public, anon;
revoke execute on function public.owner_void_invoice(uuid)        from public, anon;
revoke execute on function public.owner_record_payment(uuid, uuid, bigint, text, date, int, text) from public, anon;
revoke execute on function public.owner_get_price_list()          from public, anon;
revoke execute on function public.owner_save_price_list(jsonb)    from public, anon;

grant execute on function public.is_platform_owner()              to authenticated;
grant execute on function public.owner_overview()                 to authenticated;
grant execute on function public.owner_school_detail(uuid)        to authenticated;
grant execute on function public.owner_save_subscription(uuid, text, text, jsonb, date, text, text) to authenticated;
grant execute on function public.owner_create_invoice(uuid, text, jsonb) to authenticated;
grant execute on function public.owner_void_invoice(uuid)         to authenticated;
grant execute on function public.owner_record_payment(uuid, uuid, bigint, text, date, int, text) to authenticated;
grant execute on function public.owner_get_price_list()           to authenticated;
grant execute on function public.owner_save_price_list(jsonb)     to authenticated;

commit;

notify pgrst, 'reload schema';

-- =============================================================================
-- STEP 2: make YOUR login the platform owner.
-- Replace your-login@example.com with the email you use to log in to the SMS
-- admin app, then run just this statement. It should say "INSERT 0 1".
-- =============================================================================
-- insert into public.platform_owners (user_id)
-- select id from auth.users where lower(email) = lower('your-login@example.com')
-- on conflict do nothing;

-- CHECK (one result): your owner login(s), and how many schools the console sees.
select (select count(*) from public.platform_owners) as owners,
       (select count(*) from public.schools)         as schools,
       (select count(*) from public.school_subscriptions) as subscriptions_saved;

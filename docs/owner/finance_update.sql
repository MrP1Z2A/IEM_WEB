-- =============================================================================
-- FINANCE CONSOLE: discount % and tax % on invoices, and per-school feature
-- switches priced per student
-- =============================================================================
-- Run AFTER owner_console.sql. Safe to run more than once.
-- Undo: finance_update_rollback.sql
--
-- 1. FEATURE SWITCHES. In a school's "What this school sees" list the owner can
--    switch a feature ON that its package lacks, or OFF that it has. Each
--    switch changes the monthly bill by 100 MMK x the school's students
--    (editable in the price list: "Feature on/off, per student"):
--      Features switched on: Library, Live Intel (2 x 100 MMK x 300 students)   +60,000
--      Features switched off: Report Cards (1 x 100 MMK x 300 students)         -30,000
--
-- 2. DISCOUNT AND TAX. "Make an invoice" gets two boxes: Discount % and Tax %. They are saved on the
-- invoice as their own lines, so the printed invoice and the total show them:
--
--   Monthly package ...                 300,000
--   On-site training (one-time)         100,000
--   Discount 10%                        -40,000   (10% of everything above)
--   Tax 5%                              +18,000   (5% after the discount)
--   Total                               378,000
--
-- Existing invoices are not changed.
-- =============================================================================

begin;

-- the old version had no discount/tax; replace it (same name, two new boxes)
drop function if exists public.owner_create_invoice(uuid, text, jsonb);
drop function if exists public.owner_create_invoice(uuid, text, jsonb, numeric, numeric);

-- p_extra_lines: one-time items, e.g. [{"label": "On-site training", "amount": 300000}]
-- p_discount_pct / p_tax_pct: 0 to 100 (0 = none)
create function public.owner_create_invoice(
  p_school uuid, p_period text, p_extra_lines jsonb default '[]'::jsonb,
  p_discount_pct numeric default 0, p_tax_pct numeric default 0)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_lines    jsonb;
  v_extra    jsonb := '[]'::jsonb;
  v_line     jsonb;
  v_sub      bigint;
  v_discount bigint := 0;
  v_tax      bigint := 0;
  v_disc_pct numeric := coalesce(p_discount_pct, 0);
  v_tax_pct  numeric := coalesce(p_tax_pct, 0);
begin
  perform public._owner_only();
  if p_period !~ '^\d{4}-\d{2}$' then
    raise exception 'The month must look like 2026-12.' using errcode = '22023';
  end if;
  if v_disc_pct < 0 or v_disc_pct > 100 then
    raise exception 'Discount must be between 0 and 100 %%.' using errcode = '22023';
  end if;
  if v_tax_pct < 0 or v_tax_pct > 100 then
    raise exception 'Tax must be between 0 and 100 %%.' using errcode = '22023';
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
  v_sub := (select coalesce(sum((l ->> 'amount')::bigint), 0) from jsonb_array_elements(v_lines) l);

  if v_disc_pct > 0 then
    v_discount := round(v_sub * v_disc_pct / 100);
    v_lines := v_lines || jsonb_build_object('label', format('Discount %s%%', trim_scale(v_disc_pct)),
                                             'amount', -v_discount, 'kind', 'discount', 'pct', v_disc_pct);
  end if;
  if v_tax_pct > 0 then
    v_tax := round((v_sub - v_discount) * v_tax_pct / 100);
    v_lines := v_lines || jsonb_build_object('label', format('Tax %s%%', trim_scale(v_tax_pct)),
                                             'amount', v_tax, 'kind', 'tax', 'pct', v_tax_pct);
  end if;

  insert into public.owner_invoices (school_id, period, lines, total_mmk)
  values (p_school, p_period, v_lines, v_sub - v_discount + v_tax);
  return public.owner_school_detail(p_school);
end;
$$;

revoke execute on function public.owner_create_invoice(uuid, text, jsonb, numeric, numeric) from public, anon;
grant execute on function public.owner_create_invoice(uuid, text, jsonb, numeric, numeric) to authenticated;


-- -----------------------------------------------------------------------------
-- 1. Feature switches
-- -----------------------------------------------------------------------------
update public.owner_price_list
   set prices = prices || jsonb_build_object('feature_toggle', jsonb_build_object('per_student', 100))
 where id = 1 and not (prices ? 'feature_toggle');

-- the bill as it was, saved once so the rollback can put it back exactly
create table if not exists public._finance_update_backup (fn text primary key, def text not null);
alter table public._finance_update_backup enable row level security;
revoke all on public._finance_update_backup from public, anon, authenticated;
insert into public._finance_update_backup (fn, def)
select p.proname, pg_get_functiondef(p.oid)
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname = '_owner_quote'
   and pg_get_functiondef(p.oid) not like '%_owner_feature_lines%'
on conflict (fn) do nothing;

-- Bill lines for the switched features: {"homework": false, "library": true}.
-- (The console saves only real changes from the package.) Switching features
-- off never takes the bill below zero: p_bill is the bill before these lines.
drop function if exists public._owner_feature_lines(jsonb, int, jsonb);
create or replace function public._owner_feature_lines(p_addons jsonb, p_students int, p_prices jsonb, p_bill bigint)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_rate  numeric := coalesce((p_prices -> 'feature_toggle' ->> 'per_student')::numeric, 100);
  v_on    text[];
  v_off   text[];
  v_lines jsonb := '[]'::jsonb;
  v_plus  bigint := 0;
  v_minus bigint;
begin
  if jsonb_typeof(p_addons -> 'extras') <> 'object' or v_rate <= 0 or coalesce(p_students, 0) <= 0 then
    return v_lines;
  end if;
  select array_agg(initcap(replace(key, '_', ' ')) order by key) filter (where value = 'true'),
         array_agg(initcap(replace(key, '_', ' ')) order by key) filter (where value = 'false')
    into v_on, v_off
    from jsonb_each_text(p_addons -> 'extras');
  if cardinality(v_on) > 0 then
    v_lines := v_lines || jsonb_build_object(
      'label', format('Features switched on: %s (%s × %s MMK × %s students)',
                      array_to_string(v_on, ', '), cardinality(v_on), trim_scale(v_rate), p_students),
      'amount', round(cardinality(v_on) * v_rate * p_students)::bigint);
    v_plus := round(cardinality(v_on) * v_rate * p_students)::bigint;
  end if;
  if cardinality(v_off) > 0 then
    v_minus := least(round(cardinality(v_off) * v_rate * p_students)::bigint, greatest(coalesce(p_bill, 0) + v_plus, 0));
    v_lines := v_lines || jsonb_build_object(
      'label', format('Features switched off: %s (%s × %s MMK × %s students%s)',
                      array_to_string(v_off, ', '), cardinality(v_off), trim_scale(v_rate), p_students,
                      case when v_minus < round(cardinality(v_off) * v_rate * p_students) then ', up to the bill' else '' end),
      'amount', -v_minus);
  end if;
  return v_lines;
end;
$$;

-- Same as owner_console.sql, plus the feature lines (both editions).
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
    v_lines := v_lines || public._owner_feature_lines(v_addons, v_students, v_prices, v_base);
    return jsonb_build_object('students', v_students, 'tier', 'SSD', 'lines', v_lines, 'package', v_pkg_key, 'edition', 'ssd',
                              'total', (select coalesce(sum((l ->> 'amount')::bigint), 0) from jsonb_array_elements(v_lines) l));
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

  -- features switched on/off for this school
  v_lines := v_lines || public._owner_feature_lines(v_addons, v_students, v_prices,
               (select coalesce(sum((l ->> 'amount')::bigint), 0) from jsonb_array_elements(v_lines) l)::bigint);

  return jsonb_build_object(
    'students', v_students, 'tier', v_tier_lbl, 'lines', v_lines, 'package', v_pkg_key, 'edition', 'cloud',
    'total', (select coalesce(sum((l ->> 'amount')::bigint), 0) from jsonb_array_elements(v_lines) l));
end;
$$;

revoke execute on function public._owner_feature_lines(jsonb, int, jsonb, bigint) from public, anon, authenticated;

commit;

notify pgrst, 'reload schema';

-- CHECK (one result): both = true.
select to_regprocedure('public.owner_create_invoice(uuid, text, jsonb, numeric, numeric)') is not null as discount_and_tax,
       to_regprocedure('public._owner_feature_lines(jsonb, int, jsonb, bigint)') is not null as feature_prices;

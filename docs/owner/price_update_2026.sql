-- =============================================================================
-- NEW PRICES 2026 ("Final Price Amount IEM 2026")
-- =============================================================================
-- Run AFTER finance_update.sql. Safe to run more than once.
-- Undo: price_update_2026_rollback.sql (puts the old prices and rules back).
--
-- 1. Package prices per tier (100 / 300 / 500 / 800 / 1000 / above 1000):
--      Full School     171,000  397,000  510,000  699,000  799,000  750 / student
--      Tuition Center  130,000  330,000  450,000  640,000  750,000  700 / student
--      Language Center  70,000  207,000  335,000  520,000  600,000  500 / student
--      Tutor            41,000  120,000  195,000  308,000  370,000  300 / student
-- 2. Extra students: the tier at or below the school's students, plus each extra
--    student at the package's per-student rate, never more than the next tier:
--      Tuition, 110 students: 130,000 + 10 x 700 = 137,000
--      Tuition, 299 students: 130,000 + 199 x 700 = 269,300 (the 300 tier is 330,000)
--    (Replaces the old "Extra Students (per 50)" add-on.)
-- 3. SSD edition: 400,000 MMK once (lifetime) + 15,000 MMK service charge a month.
-- 4. Invoices: tax and discount as a % or as an amount; every line has
--    Qty x Price = Amount, like the invoice sample.
-- =============================================================================

begin;

-- what was there before, saved once for the rollback
create table if not exists public._price_update_2026_backup (name text primary key, def text not null);
alter table public._price_update_2026_backup enable row level security;
revoke all on public._price_update_2026_backup from public, anon, authenticated;
insert into public._price_update_2026_backup (name, def)
select 'prices', prices::text from public.owner_price_list where id = 1
on conflict (name) do nothing;
insert into public._price_update_2026_backup (name, def)
select 'fn:' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', pg_get_functiondef(p.oid)
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('_owner_quote', 'owner_create_invoice', '_owner_feature_lines')
   and pg_get_functiondef(p.oid) not like '%_owner_line(%'          -- not this file's versions
   and pg_get_function_identity_arguments(p.oid) not like '%bigint, p_tax_mmk%'
on conflict (name) do nothing;

-- -----------------------------------------------------------------------------
-- 1 + 3. The new prices
-- -----------------------------------------------------------------------------
update public.owner_price_list
   set prices = jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(prices,
         '{packages,full_school,tiers}', '[{"max":100,"price":171000},{"max":300,"price":397000},{"max":500,"price":510000},{"max":800,"price":699000},{"max":1000,"price":799000}]'),
         '{packages,full_school,above_rate}', '750'),
         '{packages,tuition_center,tiers}', '[{"max":100,"price":130000},{"max":300,"price":330000},{"max":500,"price":450000},{"max":800,"price":640000},{"max":1000,"price":750000}]'),
         '{packages,tuition_center,above_rate}', '700'),
         '{packages,language_center,tiers}', '[{"max":100,"price":70000},{"max":300,"price":207000},{"max":500,"price":335000},{"max":800,"price":520000},{"max":1000,"price":600000}]')
       || jsonb_build_object('ssd', jsonb_build_object('once', 400000, 'monthly', 15000))
       || jsonb_build_object('feature_toggle', coalesce(prices -> 'feature_toggle', '{"per_student": 100}'::jsonb))
       || jsonb_build_object('addons', (prices -> 'addons') - 'extra_students'
            || jsonb_build_object('parent_portal', coalesce(prices -> 'addons' -> 'parent_portal', '{}'::jsonb) || '{"price": 50000}'::jsonb,
                                  'student_service', coalesce(prices -> 'addons' -> 'student_service', '{}'::jsonb) || '{"price": 50000}'::jsonb,
                                  'extra_storage', coalesce(prices -> 'addons' -> 'extra_storage', '{}'::jsonb) || '{"price": 75000}'::jsonb))
 where id = 1;
update public.owner_price_list
   set prices = jsonb_set(jsonb_set(prices,
         '{packages,tutor,tiers}', '[{"max":100,"price":41000},{"max":300,"price":120000},{"max":500,"price":195000},{"max":800,"price":308000},{"max":1000,"price":370000}]'),
         '{packages,tutor,above_rate}', '300')
       || jsonb_build_object('services', jsonb_build_object(
            'full_school',     jsonb_build_object('installation', 0, 'onsite_training', 300000, 'online_training', 0),
            'tuition_center',  jsonb_build_object('installation', 0, 'onsite_training', 300000, 'online_training', 0),
            'language_center', jsonb_build_object('installation', 0, 'onsite_training', 150000, 'online_training', 0),
            'tutor',           jsonb_build_object('installation', 0, 'onsite_training', 50000,  'online_training', 0)))
 where id = 1;
update public.owner_price_list
   set prices = jsonb_set(prices, '{packages,language_center,above_rate}', '500')
 where id = 1;

-- -----------------------------------------------------------------------------
-- 2. The monthly bill
-- -----------------------------------------------------------------------------
create or replace function public._owner_line(p_label text, p_qty numeric, p_price numeric, p_amount bigint)
returns jsonb
language sql immutable set search_path = public
as $$ select jsonb_build_object('label', p_label, 'qty', p_qty, 'price', p_price, 'amount', p_amount) $$;
revoke execute on function public._owner_line(text, numeric, numeric, bigint) from public, anon, authenticated;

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
  v_floor    jsonb;
  v_next     jsonb;
  v_rate     bigint := coalesce((v_pkg ->> 'above_rate')::bigint, 0);
  v_extra    int;
  v_extra_amt bigint;
  v_tier_lbl text;
  v_qty      int;
  v_price    bigint;
begin
  if v_sub ->> 'edition' = 'ssd' then
    v_price := coalesce((v_prices -> 'ssd' ->> 'monthly')::bigint, 15000);
    v_lines := v_lines || public._owner_line('SSD edition: service charge (monthly)', 1, v_price, v_price);
    v_lines := v_lines || public._owner_feature_lines(v_addons, v_students, v_prices, v_price);
    return jsonb_build_object('students', v_students, 'tier', 'SSD', 'lines', v_lines, 'package', v_pkg_key, 'edition', 'ssd',
                              'total', (select coalesce(sum((l ->> 'amount')::bigint), 0) from jsonb_array_elements(v_lines) l));
  end if;

  -- the biggest tier at or below the school's students (the smallest tier for small schools)
  select t into v_floor from jsonb_array_elements(v_pkg -> 'tiers') t
   where (t ->> 'max')::int <= v_students order by (t ->> 'max')::int desc limit 1;
  if v_floor is null then
    select t into v_floor from jsonb_array_elements(v_pkg -> 'tiers') t order by (t ->> 'max')::int limit 1;
  end if;
  select t into v_next from jsonb_array_elements(v_pkg -> 'tiers') t
   where (t ->> 'max')::int > (v_floor ->> 'max')::int order by (t ->> 'max')::int limit 1;

  v_tier_lbl := 'up to ' || (v_floor ->> 'max');
  v_lines := v_lines || public._owner_line(
    format('%s (%s students, %s)', v_pkg ->> 'label', v_students, v_tier_lbl), 1,
    (v_floor ->> 'price')::bigint, (v_floor ->> 'price')::bigint);

  -- extra students above that tier, never more than the next tier's price
  v_extra := greatest(v_students - (v_floor ->> 'max')::int, 0);
  if v_extra > 0 then
    v_extra_amt := v_extra * v_rate;
    if v_next is not null and (v_floor ->> 'price')::bigint + v_extra_amt > (v_next ->> 'price')::bigint then
      v_extra_amt := (v_next ->> 'price')::bigint - (v_floor ->> 'price')::bigint;
      v_lines := v_lines || public._owner_line(
        format('Extra students: %s (capped at the up to %s price)', v_extra, v_next ->> 'max'), 1, v_extra_amt, v_extra_amt);
      v_tier_lbl := 'up to ' || (v_next ->> 'max');
    else
      v_lines := v_lines || public._owner_line('Extra students', v_extra, v_rate, v_extra_amt);
    end if;
  end if;

  -- "More Function" add-ons, skipped when the package already includes them
  if coalesce((v_addons ->> 'parent_portal')::boolean, false)
     and not (v_prices -> 'addons' -> 'parent_portal' -> 'included_in') ? v_pkg_key then
    v_price := (v_prices -> 'addons' -> 'parent_portal' ->> 'price')::bigint;
    v_lines := v_lines || public._owner_line(v_prices -> 'addons' -> 'parent_portal' ->> 'label', 1, v_price, v_price);
  end if;
  if coalesce((v_addons ->> 'student_service')::boolean, false)
     and not (v_prices -> 'addons' -> 'student_service' -> 'included_in') ? v_pkg_key then
    v_price := (v_prices -> 'addons' -> 'student_service' ->> 'price')::bigint;
    v_lines := v_lines || public._owner_line(v_prices -> 'addons' -> 'student_service' ->> 'label', 1, v_price, v_price);
  end if;

  v_qty := coalesce((v_addons ->> 'extra_storage')::int, 0);
  if v_qty > 0 then
    v_price := (v_prices -> 'addons' -> 'extra_storage' ->> 'price')::bigint;
    v_lines := v_lines || public._owner_line(v_prices -> 'addons' -> 'extra_storage' ->> 'label', v_qty, v_price, v_qty * v_price);
  end if;

  -- features switched on/off for this school
  v_lines := v_lines || public._owner_feature_lines(v_addons, v_students, v_prices,
               (select coalesce(sum((l ->> 'amount')::bigint), 0) from jsonb_array_elements(v_lines) l)::bigint);

  return jsonb_build_object(
    'students', v_students, 'tier', v_tier_lbl, 'lines', v_lines, 'package', v_pkg_key, 'edition', 'cloud',
    'total', (select coalesce(sum((l ->> 'amount')::bigint), 0) from jsonb_array_elements(v_lines) l));
end;
$$;

-- feature lines get Qty (features) and Price (100 MMK x students) too
create or replace function public._owner_feature_lines(p_addons jsonb, p_students int, p_prices jsonb, p_bill bigint)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_rate  numeric := coalesce((p_prices -> 'feature_toggle' ->> 'per_student')::numeric, 100);
  v_each  bigint;
  v_on    text[];
  v_off   text[];
  v_lines jsonb := '[]'::jsonb;
  v_plus  bigint := 0;
  v_minus bigint;
begin
  if jsonb_typeof(p_addons -> 'extras') <> 'object' or v_rate <= 0 or coalesce(p_students, 0) <= 0 then
    return v_lines;
  end if;
  v_each := round(v_rate * p_students)::bigint;
  select array_agg(initcap(replace(key, '_', ' ')) order by key) filter (where value = 'true'),
         array_agg(initcap(replace(key, '_', ' ')) order by key) filter (where value = 'false')
    into v_on, v_off
    from jsonb_each_text(p_addons -> 'extras');
  if cardinality(v_on) > 0 then
    v_plus := cardinality(v_on) * v_each;
    v_lines := v_lines || public._owner_line(
      format('Add on features: %s (%s MMK × %s students each)', array_to_string(v_on, ', '), trim_scale(v_rate), p_students),
      cardinality(v_on), v_each, v_plus);
  end if;
  if cardinality(v_off) > 0 then
    v_minus := least(cardinality(v_off) * v_each, greatest(coalesce(p_bill, 0) + v_plus, 0));
    v_lines := v_lines || public._owner_line(
      format('Features switched off: %s%s', array_to_string(v_off, ', '),
             case when v_minus < cardinality(v_off) * v_each then ' (up to the bill)' else '' end),
      cardinality(v_off), -v_each, -v_minus);
  end if;
  return v_lines;
end;
$$;
revoke execute on function public._owner_feature_lines(jsonb, int, jsonb, bigint) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. Invoices: tax and discount as % or amount; extra lines with qty x price
-- -----------------------------------------------------------------------------
drop function if exists public.owner_create_invoice(uuid, text, jsonb);
drop function if exists public.owner_create_invoice(uuid, text, jsonb, numeric, numeric);
drop function if exists public.owner_create_invoice(uuid, text, jsonb, numeric, numeric, bigint, bigint);

-- p_extra_lines: one-time items, e.g. [{"label": "On-site training", "qty": 1, "price": 300000}]
-- discount / tax: a % (0 to 100) or an amount in MMK (an amount wins when both are given)
create function public.owner_create_invoice(
  p_school uuid, p_period text, p_extra_lines jsonb default '[]'::jsonb,
  p_discount_pct numeric default 0, p_tax_pct numeric default 0,
  p_discount_mmk bigint default 0, p_tax_mmk bigint default 0)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_lines    jsonb;
  v_extra    jsonb := '[]'::jsonb;
  v_line     jsonb;
  v_qty      numeric;
  v_price    bigint;
  v_amount   bigint;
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
  if coalesce(p_discount_mmk, 0) < 0 or coalesce(p_tax_mmk, 0) < 0 then
    raise exception 'Discount and tax amounts cannot be negative.' using errcode = '22023';
  end if;
  if exists (select 1 from public.owner_invoices
              where school_id = p_school and period = p_period and status <> 'void') then
    raise exception 'This school already has a bill for %. Void it first to make a new one.', p_period
      using errcode = '23505';
  end if;

  for v_line in select l from jsonb_array_elements(coalesce(p_extra_lines, '[]'::jsonb)) l loop
    v_qty := coalesce(nullif(v_line ->> 'qty', '')::numeric, 1);
    v_price := coalesce(nullif(v_line ->> 'price', '')::bigint, nullif(v_line ->> 'amount', '')::bigint, 0);
    v_amount := case when v_line ? 'price' then round(v_qty * v_price)::bigint
                     else coalesce(nullif(v_line ->> 'amount', '')::bigint, 0) end;
    if trim(coalesce(v_line ->> 'label', '')) <> '' and v_amount <> 0 then
      v_extra := v_extra || (public._owner_line(trim(v_line ->> 'label'), v_qty, v_price, v_amount)
                             || '{"one_time": true}'::jsonb);
    end if;
  end loop;

  v_lines := (public._owner_quote(p_school) -> 'lines') || v_extra;
  v_sub := (select coalesce(sum((l ->> 'amount')::bigint), 0) from jsonb_array_elements(v_lines) l);

  if coalesce(p_discount_mmk, 0) > 0 then
    v_discount := least(p_discount_mmk, greatest(v_sub, 0));
    v_lines := v_lines || jsonb_build_object('label', 'Discount', 'amount', -v_discount, 'kind', 'discount');
  elsif v_disc_pct > 0 then
    v_discount := round(v_sub * v_disc_pct / 100);
    v_lines := v_lines || jsonb_build_object('label', format('Discount %s%%', trim_scale(v_disc_pct)),
                                             'amount', -v_discount, 'kind', 'discount', 'pct', v_disc_pct);
  end if;
  if coalesce(p_tax_mmk, 0) > 0 then
    v_tax := p_tax_mmk;
    v_lines := v_lines || jsonb_build_object('label', 'Tax', 'amount', v_tax, 'kind', 'tax');
  elsif v_tax_pct > 0 then
    v_tax := round((v_sub - v_discount) * v_tax_pct / 100);
    v_lines := v_lines || jsonb_build_object('label', format('Tax %s%%', trim_scale(v_tax_pct)),
                                             'amount', v_tax, 'kind', 'tax', 'pct', v_tax_pct);
  end if;

  insert into public.owner_invoices (school_id, period, lines, total_mmk)
  values (p_school, p_period, v_lines, v_sub - v_discount + v_tax);
  return public.owner_school_detail(p_school);
end;
$$;

revoke execute on function public.owner_create_invoice(uuid, text, jsonb, numeric, numeric, bigint, bigint) from public, anon;
grant execute on function public.owner_create_invoice(uuid, text, jsonb, numeric, numeric, bigint, bigint) to authenticated;

commit;

notify pgrst, 'reload schema';

-- CHECK (one row): tuition_100 = 130000, full_300 = 397000, ssd_monthly = 15000, invoice_ok = true
select prices -> 'packages' -> 'tuition_center' -> 'tiers' -> 0 ->> 'price' as tuition_100,
       prices -> 'packages' -> 'full_school' -> 'tiers' -> 1 ->> 'price'    as full_300,
       prices -> 'ssd' ->> 'monthly'                                         as ssd_monthly,
       to_regprocedure('public.owner_create_invoice(uuid, text, jsonb, numeric, numeric, bigint, bigint)') is not null as invoice_ok
  from public.owner_price_list where id = 1;

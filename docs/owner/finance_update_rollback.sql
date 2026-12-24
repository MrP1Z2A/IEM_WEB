-- =============================================================================
-- UNDO finance_update.sql: invoices go back to having no discount/tax boxes, and
-- feature switches stop changing the bill (menus still follow them).
-- Invoices already made keep their lines and totals.
-- =============================================================================

begin;

drop function if exists public.owner_create_invoice(uuid, text, jsonb, numeric, numeric);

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

revoke execute on function public.owner_create_invoice(uuid, text, jsonb) from public, anon;
grant execute on function public.owner_create_invoice(uuid, text, jsonb) to authenticated;


-- the bill exactly as before
do $$
declare b record;
begin
  if to_regclass('public._finance_update_backup') is null then
    return;
  end if;
  for b in select * from public._finance_update_backup loop
    execute b.def;
  end loop;
end;
$$;
drop function if exists public._owner_feature_lines(jsonb, int, jsonb, bigint);
drop function if exists public._owner_feature_lines(jsonb, int, jsonb);
drop table if exists public._finance_update_backup;

commit;

notify pgrst, 'reload schema';

-- CHECK (one result): restored = true.
select to_regprocedure('public.owner_create_invoice(uuid, text, jsonb)') is not null as restored;

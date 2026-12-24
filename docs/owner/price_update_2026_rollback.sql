-- UNDO price_update_2026.sql: the old prices, bill rules and invoice boxes come back.
-- Invoices already made keep their lines and totals.
begin;
do $$
declare b record;
begin
  if to_regclass('public._price_update_2026_backup') is null then
    raise notice 'Nothing to undo.';
    return;
  end if;
  update public.owner_price_list set prices = (select def::jsonb from public._price_update_2026_backup where name = 'prices'), updated_at = now()
   where id = 1 and exists (select 1 from public._price_update_2026_backup where name = 'prices');
  drop function if exists public.owner_create_invoice(uuid, text, jsonb, numeric, numeric, bigint, bigint);
  for b in select * from public._price_update_2026_backup where name like 'fn:%' loop
    execute b.def;
  end loop;
  if to_regprocedure('public.owner_create_invoice(uuid, text, jsonb, numeric, numeric)') is not null then
    revoke execute on function public.owner_create_invoice(uuid, text, jsonb, numeric, numeric) from public, anon;
    grant execute on function public.owner_create_invoice(uuid, text, jsonb, numeric, numeric) to authenticated;
  end if;
  revoke execute on function public._owner_feature_lines(jsonb, int, jsonb, bigint) from public, anon, authenticated;
end;
$$;
drop function if exists public._owner_line(text, numeric, numeric, bigint);
drop table if exists public._price_update_2026_backup;
commit;
notify pgrst, 'reload schema';

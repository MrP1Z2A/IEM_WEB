-- =============================================================================
-- PHASE 3d: PRIVATE FILES (payment receipts and report cards)
-- =============================================================================
-- Today anyone who has (or guesses) the link to a receipt photo or a report
-- card PDF can open it. After this script:
--
--   * the two buckets `payment_receipts` and `report_cards` are PRIVATE: the
--     old links stop working on their own; the app makes a short-lived signed
--     link each time a file is shown (code in this pull request);
--   * who may open a file:
--       report cards     admins/staff, teachers, the student, their parents
--       payment receipts admins/staff, the student, their parents,
--                        and whoever uploaded it
--       the school's payment QR code (in the receipts bucket): everyone in
--                        that school
--   * who may upload: admins/staff anywhere; teachers report cards; parents a
--     receipt into their own child's folder. Replacing / deleting: staff only
--     (and the person who uploaded the file).
--
-- Report cards are stored as  <student id>/<file>,
-- receipts as                 <school id>/<student id>/<file>,
-- the QR code as              school_qrs/<school id>_<time>.<ext>
-- which is what the rules below look at.
--
-- BEFORE YOU RUN IT
--   1. The app update from this pull request must be live.
--   2. Phase 3b file lock (phase3b_storage_lock.sql) and Phase 3c must be on.
-- Safe to run more than once. ROLLBACK: phase3d_rollback.sql.
-- =============================================================================

begin;

do $$
declare
  v_owner  text;
  v_folder text;
begin
  -- who uploaded the file (newer storage versions use owner_id, older owner)
  if exists (select 1 from information_schema.columns
              where table_schema = 'storage' and table_name = 'objects' and column_name = 'owner_id') then
    v_owner := 'owner_id = (select auth.uid())::text';
  else
    v_owner := 'owner = (select auth.uid())';
  end if;

  -- "the n-th folder of the file path"
  v_folder := 'split_part(name, ''/'', %s)';

  drop policy if exists private_files_read    on storage.objects;
  drop policy if exists private_files_upload  on storage.objects;
  drop policy if exists private_files_replace on storage.objects;
  drop policy if exists private_files_delete  on storage.objects;

  -- These are "restrictive": they only narrow the Phase 3b file rules, and
  -- only for the two private buckets.
  execute format($p$
    create policy private_files_read on storage.objects
      as restrictive for select to authenticated
      using (
        bucket_id not in ('payment_receipts', 'report_cards')
        or (select public.app_is_staff())
        or %1$s
        or (bucket_id = 'report_cards'
            and ((select public.app_is_teacher())
                 or %2$s = any((select public.app_student_ids())::text[])))
        or (bucket_id = 'payment_receipts'
            and (%3$s = any((select public.app_student_ids())::text[])
                 or name like 'school_qrs/' || (select public.app_school_id()) || '\_%%'
                 or exists (select 1 from public.student_payments sp
                             where sp.receipt_url like '%%/payment_receipts/' || objects.name)))
      )$p$,
    v_owner, format(v_folder, 1), format(v_folder, 2));

  execute format($p$
    create policy private_files_upload on storage.objects
      as restrictive for insert to authenticated
      with check (
        bucket_id not in ('payment_receipts', 'report_cards')
        or (select public.app_is_staff())
        or (bucket_id = 'report_cards' and (select public.app_is_teacher()))
        or (bucket_id = 'payment_receipts'
            and %1$s = any((select public.app_student_ids())::text[]))
      )$p$,
    format(v_folder, 2));

  execute format($p$
    create policy private_files_replace on storage.objects
      as restrictive for update to authenticated
      using (bucket_id not in ('payment_receipts', 'report_cards')
             or (select public.app_is_staff()) or %1$s)
      with check (bucket_id not in ('payment_receipts', 'report_cards')
                  or (select public.app_is_staff()) or %1$s)$p$,
    v_owner);

  execute format($p$
    create policy private_files_delete on storage.objects
      as restrictive for delete to authenticated
      using (bucket_id not in ('payment_receipts', 'report_cards')
             or (select public.app_is_staff()) or %1$s)$p$,
    v_owner);
end;
$$;

-- make the two buckets private (old public links stop working)
update storage.buckets
   set public = false
 where id in ('payment_receipts', 'report_cards');

commit;

-- CHECK (one result): both buckets public = false, and 4 private_files rules.
select b.id as bucket,
       b.public,
       (select count(*) from pg_policies p
         where p.schemaname = 'storage' and p.tablename = 'objects'
           and p.policyname like 'private_files_%') as private_files_rules
from storage.buckets b
where b.id in ('payment_receipts', 'report_cards')
order by b.id;

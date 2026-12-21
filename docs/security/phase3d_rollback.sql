-- =============================================================================
-- PHASE 3d ROLLBACK: make receipts and report cards public again
-- =============================================================================
-- Use only if files stop opening after phase3d_private_files.sql. Old links
-- work again at once. The Phase 3b / 3c rules stay on.
-- =============================================================================

begin;

drop policy if exists private_files_read    on storage.objects;
drop policy if exists private_files_upload  on storage.objects;
drop policy if exists private_files_replace on storage.objects;
drop policy if exists private_files_delete  on storage.objects;

update storage.buckets
   set public = true
 where id in ('payment_receipts', 'report_cards');

commit;

-- CHECK: both buckets should say public = true.
select id as bucket, public from storage.buckets
where id in ('payment_receipts', 'report_cards')
order by id;

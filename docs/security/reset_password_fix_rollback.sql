-- Undo reset_password_fix.sql. The Reset button then goes back to the old way.
begin;
drop function if exists public.admin_reset_portal_password(text, text, text);
commit;
notify pgrst, 'reload schema';

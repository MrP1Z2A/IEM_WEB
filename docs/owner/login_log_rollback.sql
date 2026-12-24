-- Undo login_log.sql: stops recording logins and removes the log.
begin;
drop trigger if exists zz_log_login on public.portal_sessions;
drop trigger if exists zz_log_login on public.profiles;
drop trigger if exists zz_iem_log_login on auth.users;
drop function if exists public.owner_login_log(timestamptz, timestamptz, text, text, int);
drop function if exists public.log_app_open();
drop function if exists public._log_portal_login();
drop function if exists public._log_school_login();
drop function if exists public._log_email_login();
drop function if exists public._log_login(text, text, text);
drop table if exists public.login_events;
commit;
notify pgrst, 'reload schema';

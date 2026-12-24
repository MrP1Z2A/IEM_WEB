import { supabase } from '../../sms/supabaseClient';
import { findStudentsByParentEmail, portalLogin, PortalPerson, PortalPersonKind } from './portalLogin';

/**
 * Phase 3a (docs/security/phase3a_portal_sessions.sql): students, teachers and
 * parents get a real Supabase session, recorded in the database against the
 * person who logged in. Phase 3b can then lock the tables to "your own school".
 *
 * Every step falls back to the Phase 1 behaviour when something is not set up
 * yet (SQL not run, anonymous sign-ins switched off, rate limit), so a login
 * never fails because of this file.
 */

const isMissingFunction = (error: any) =>
  error?.code === 'PGRST202' || /could not find the function/i.test(String(error?.message || ''));

const warn = (message: string, error?: unknown) => {
  // eslint-disable-next-line no-console
  console.warn(`[portal session] ${message}`, error ?? '');
};

/**
 * Makes sure the browser holds a throw-away "anonymous" session that can be
 * bound to a portal user. A real account (admin, staff) is signed out first,
 * so it is never turned into a student or parent session.
 */
const ensureAnonymousSession = async (): Promise<boolean> => {
  try {
    const { data } = await supabase.auth.getSession();
    const user = data?.session?.user as any;

    if (user?.is_anonymous) return true;
    if (user) await supabase.auth.signOut();

    const { error } = await supabase.auth.signInAnonymously();
    if (error) {
      warn('anonymous sign-in failed; continuing without a session', error);
      return false;
    }
    return true;
  } catch (error) {
    warn('could not start a session; continuing without one', error);
    return false;
  }
};

/**
 * True once the "own school only" lock (docs/security/phase3b_school_lock.sql)
 * is switched on. From then on a login without a session would only show empty
 * pages, so sessions become required. Before that the old way keeps working.
 */
const schoolLockActive = async (): Promise<boolean> => {
  try {
    const { data, error } = await supabase.rpc('school_lock_active');
    return !error && data === true;
  } catch {
    return false;
  }
};

const SESSION_FAILED_MESSAGE =
  'Could not start a secure session. Please wait a minute and try again.';

/** Student / teacher / student-service login that also records a session. */
export const startPortalSession = async (identifier: string, password: string): Promise<PortalPerson | null> => {
  const trimmed = identifier.trim();
  if (!trimmed || !password) return null;

  if (await ensureAnonymousSession()) {
    const { data, error } = await supabase.rpc('portal_start_session', {
      p_identifier: trimmed,
      p_password: password,
    });

    if (!error) {
      const row = Array.isArray(data) ? data[0] : null;
      if (!row) return null;
      return {
        kind: row.person_kind as PortalPersonKind,
        id: String(row.person_id),
        name: String(row.name || ''),
        email: row.email ? String(row.email) : null,
        schoolId: row.school_id ? String(row.school_id) : null,
        authUserId: row.auth_user_id ? String(row.auth_user_id) : null,
      };
    }

    // Wrong-password lockout and similar messages are meant for the user.
    if (!isMissingFunction(error) && error.code === 'P0001') throw error;
    warn('portal_start_session failed', error);
  }

  if (await schoolLockActive()) throw new Error(SESSION_FAILED_MESSAGE);

  return portalLogin(trimmed, password);
};

/** Parent login (email only, as today) that also records a session. */
export const startParentSession = async (email: string): Promise<any[]> => {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return [];

  if (await ensureAnonymousSession()) {
    const { data, error } = await supabase.rpc('parent_start_session', { p_email: normalized });
    if (!error) return Array.isArray(data) ? data : [];
    warn('parent_start_session failed', error);
  }

  if (await schoolLockActive()) throw new Error(SESSION_FAILED_MESSAGE);

  return findStudentsByParentEmail(normalized);
};

/** Logout for portal users: forget the session in the database, then sign out. */
export const endPortalSession = async (): Promise<void> => {
  try {
    const { data } = await supabase.auth.getSession();
    const user = data?.session?.user as any;
    if (!user?.is_anonymous) return; // never sign out an admin from here

    const { error } = await supabase.rpc('portal_end_session');
    if (error && !isMissingFunction(error)) warn('portal_end_session failed', error);
    await supabase.auth.signOut();
    try { sessionStorage.removeItem(APP_OPEN_KEY); } catch { /* ignore */ }
  } catch (error) {
    warn('logout cleanup failed', error);
  }
};

const APP_OPEN_KEY = 'iem_app_open_logged';

/**
 * Tells the Owner console's login log that this person opened the app with a
 * saved login (docs/owner/login_log.sql). Once per browser tab; never fails.
 */
export const recordAppOpen = async (): Promise<void> => {
  try {
    if (sessionStorage.getItem(APP_OPEN_KEY)) return;
    const { data } = await supabase.auth.getSession();
    if (!data?.session) return;
    const { error } = await supabase.rpc('log_app_open');
    if (!error) sessionStorage.setItem(APP_OPEN_KEY, '1');
  } catch {
    /* the log is optional: never get in the way */
  }
};

export type PortalSessionState = 'ok' | 'missing' | 'unknown';

/**
 * For users who are already "logged in" (a note in the browser):
 *  - 'ok'      the browser holds a session the database recognises
 *  - 'missing' the school lock is on but this browser has no recognised session
 *              (logged in the old way, or the session ended): log in again
 *  - 'unknown' the lock is not on yet, or the check could not run: change nothing
 */
export const checkPortalSession = async (): Promise<PortalSessionState> => {
  try {
    if (!(await schoolLockActive())) return 'unknown';

    const { data } = await supabase.auth.getSession();
    if (!data?.session) return 'missing';

    const { data: person, error } = await supabase.rpc('app_person');
    if (error) return 'unknown';
    return person ? 'ok' : 'missing';
  } catch {
    return 'unknown';
  }
};

const RELOGIN_NOTICE_KEY = 'iem_relogin_notice';

/** Remember to tell the user why they are back on the login screen. */
export const setReloginNotice = () => {
  try {
    sessionStorage.setItem(RELOGIN_NOTICE_KEY, '1');
  } catch {
    /* storage blocked: the login screen just shows no notice */
  }
};

/** The notice to show on the login screen, or null. Read-only (safe to call twice). */
export const readReloginNotice = (): string | null => {
  try {
    if (sessionStorage.getItem(RELOGIN_NOTICE_KEY)) {
      return 'For your security, please log in again.';
    }
  } catch {
    /* ignore */
  }
  return null;
};

/** Forget the notice once the login screen has shown it. */
export const clearReloginNotice = () => {
  try {
    sessionStorage.removeItem(RELOGIN_NOTICE_KEY);
  } catch {
    /* ignore */
  }
};

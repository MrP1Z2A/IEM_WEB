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
    warn('portal_start_session unavailable; using the plain login', error);
  }

  return portalLogin(trimmed, password);
};

/** Parent login (email only, as today) that also records a session. */
export const startParentSession = async (email: string): Promise<any[]> => {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return [];

  if (await ensureAnonymousSession()) {
    const { data, error } = await supabase.rpc('parent_start_session', { p_email: normalized });
    if (!error) return Array.isArray(data) ? data : [];
    warn('parent_start_session unavailable; using the plain lookup', error);
  }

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
  } catch (error) {
    warn('logout cleanup failed', error);
  }
};

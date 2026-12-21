import { supabase } from '../../sms/supabaseClient';
import { findStudentsByParentEmail } from './portalLogin';

/**
 * Parent sign-in with a one-time code sent by email (phase 2 of
 * docs/security/AUTH_MIGRATION_PLAN.md).
 *
 * Switched on by the Netlify environment variable VITE_PARENT_EMAIL_CODE=true.
 * While it is off, parents keep signing in with their email only, as before.
 * Turn it on only after custom SMTP and the email templates are set up in
 * Supabase (see docs/security/PHASE2_PARENT_CODES.md).
 */
export const PARENT_EMAIL_CODE_ENABLED =
  String(import.meta.env.VITE_PARENT_EMAIL_CODE || '').trim().toLowerCase() === 'true';

const normalizeEmail = (email: string) => email.trim().toLowerCase();

const isMissingFunction = (error: any) =>
  error?.code === 'PGRST202' || /could not find the function/i.test(String(error?.message || ''));

const friendlyAuthError = (error: any): Error => {
  const message = String(error?.message || '');
  const status = Number(error?.status || 0);

  if (status === 429 || /rate limit|too many|security purposes/i.test(message)) {
    return new Error('Too many codes were requested. Please wait a minute and try again.');
  }
  if (/expired|invalid|otp/i.test(message)) {
    return new Error('That code is wrong or has expired. Check the latest email, or send a new code.');
  }
  return new Error(message || 'Something went wrong. Please try again.');
};

/** True when this email is a parent email on at least one student. */
export const isRegisteredParentEmail = async (email: string): Promise<boolean> => {
  const { data, error } = await supabase.rpc('parent_email_registered', {
    p_email: normalizeEmail(email),
  });

  if (!error) return data === true;
  if (!isMissingFunction(error)) throw error;

  // Database function not installed yet: fall back to the direct lookup.
  const students = await findStudentsByParentEmail(normalizeEmail(email));
  return students.length > 0;
};

/** Step 1: email the parent a sign-in code. */
export const sendParentCode = async (email: string): Promise<void> => {
  const normalized = normalizeEmail(email);

  if (!(await isRegisteredParentEmail(normalized))) {
    throw new Error('No student records found linked to this parent email address.');
  }

  const { error } = await supabase.auth.signInWithOtp({
    email: normalized,
    options: { shouldCreateUser: true },
  });

  if (error) throw friendlyAuthError(error);
};

/** Step 2: check the code. On success the parent has a real Supabase session. */
export const verifyParentCode = async (email: string, code: string): Promise<void> => {
  const token = code.replace(/\s+/g, '');
  if (!/^\d{6,10}$/.test(token)) {
    throw new Error('Enter the code from the email (numbers only).');
  }

  const { data, error } = await supabase.auth.verifyOtp({
    email: normalizeEmail(email),
    token,
    type: 'email',
  });

  if (error) throw friendlyAuthError(error);
  if (!data?.session) throw new Error('Sign-in did not complete. Please send a new code.');
};

/** True when the browser holds a verified Supabase session for this parent email. */
export const hasParentSession = async (email: string | undefined | null): Promise<boolean> => {
  if (!email) return false;
  const { data } = await supabase.auth.getSession();
  const sessionEmail = data?.session?.user?.email;
  return Boolean(sessionEmail) && normalizeEmail(String(sessionEmail)) === normalizeEmail(email);
};

/** Ends the parent's Supabase session (only if it belongs to this parent). */
export const signOutParent = async (email: string | undefined | null): Promise<void> => {
  if (await hasParentSession(email)) {
    await supabase.auth.signOut();
  }
};

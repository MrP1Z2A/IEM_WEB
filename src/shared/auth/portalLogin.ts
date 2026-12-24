import { supabase } from '../../sms/supabaseClient';

/**
 * Student / teacher / student-service login and password changes.
 *
 * The password check runs inside the database (portal_login, see
 * docs/security/phase1_portal_login.sql). The browser never downloads a
 * password. Until that SQL file has been run, these helpers fall back to the
 * old table lookup so logins keep working during the switch-over.
 */

export type PortalPersonKind = 'student' | 'teacher' | 'student_service';

export interface PortalPerson {
  kind: PortalPersonKind;
  id: string;
  name: string;
  email: string | null;
  schoolId: string | null;
  authUserId: string | null;
}

// PostgREST: "function not found in the schema cache".
const isMissingFunction = (error: any) =>
  error?.code === 'PGRST202' || /could not find the function/i.test(String(error?.message || ''));

const toPerson = (row: any, kind: PortalPersonKind): PortalPerson => ({
  kind,
  id: String(row.id ?? row.person_id),
  name: String(row.name || ''),
  email: row.email ? String(row.email) : null,
  schoolId: row.school_id ? String(row.school_id) : null,
  authUserId: row.auth_user_id ? String(row.auth_user_id) : null,
});

const LEGACY_TABLES: Array<[string, PortalPersonKind]> = [
  ['students', 'student'],
  ['teachers', 'teacher'],
  ['student_services', 'student_service'],
];

/**
 * Old path, only used while the database functions are missing. Uses
 * separate .eq() filters instead of a string-built .or(), so commas or
 * brackets in what the user typed cannot change the query.
 */
const legacyLogin = async (identifier: string, password: string): Promise<PortalPerson | null> => {
  for (const [table, kind] of LEGACY_TABLES) {
    for (const column of ['name', 'email']) {
      const { data, error } = await supabase
        .from(table)
        .select('id, auth_user_id, name, email, school_id')
        .eq(column, identifier)
        .eq('temp_password', password)
        .limit(1);

      if (error) throw error;
      if (data && data.length > 0) return toPerson(data[0], kind);
    }
  }
  return null;
};

/** Returns the person whose name/email and password match, or null. */
export const portalLogin = async (identifier: string, password: string): Promise<PortalPerson | null> => {
  const trimmed = identifier.trim();
  if (!trimmed || !password) return null;

  const { data, error } = await supabase.rpc('portal_login', {
    p_identifier: trimmed,
    p_password: password,
  });

  if (error) {
    if (isMissingFunction(error)) return legacyLogin(trimmed, password);
    throw error;
  }

  const rows = Array.isArray(data) ? data : [];
  if (rows.length === 0) return null;
  // Rows come back student first, then teacher, then student service.
  return toPerson(rows[0], rows[0].person_kind as PortalPersonKind);
};

/**
 * Changes a student's or teacher's own password.
 * Returns false when the current password is wrong.
 */
export const changePortalPassword = async (
  kind: PortalPersonKind,
  personId: string,
  oldPassword: string,
  newPassword: string,
): Promise<boolean> => {
  const { data, error } = await supabase.rpc('portal_change_password', {
    p_kind: kind,
    p_person_id: personId,
    p_old_password: oldPassword,
    p_new_password: newPassword,
  });

  if (!error) return data === true;
  if (!isMissingFunction(error)) throw error;

  // Old path (database functions not installed yet).
  const table = kind === 'teacher' ? 'teachers' : kind === 'student_service' ? 'student_services' : 'students';
  const { data: row, error: checkError } = await supabase
    .from(table)
    .select('temp_password')
    .eq('id', personId)
    .maybeSingle();
  if (checkError) throw checkError;
  if (!row || row.temp_password !== oldPassword) return false;

  const { error: updateError } = await supabase
    .from(table)
    .update({ temp_password: newPassword })
    .eq('id', personId);
  if (updateError) throw updateError;
  return true;
};

/**
 * Admin "View password" in the SMS. Returns the password the school handed
 * out, or null when the person has since chosen their own password.
 * `fallback` is the value already on the row (only set before the switch-over).
 */
export const getIssuedPassword = async (
  kind: PortalPersonKind,
  personId: string,
  fallback?: unknown,
): Promise<{ hasPassword: boolean; issuedPassword: string | null }> => {
  const { data, error } = await supabase.rpc('admin_get_issued_password', {
    p_kind: kind,
    p_person_id: personId,
  });

  if (error) {
    if (isMissingFunction(error)) {
      const value = fallback ? String(fallback) : null;
      return { hasPassword: Boolean(value), issuedPassword: value };
    }
    throw error;
  }

  return {
    hasPassword: Boolean(data?.has_password),
    issuedPassword: data?.issued_password ? String(data.issued_password) : null,
  };
};

/** A new random password: 10 characters with lower, upper, digit and symbol. */
export const generatePortalPassword = (length = 10): string => {
  const sets = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '@#$%&*!'];
  const all = sets.join('');
  const random = (max: number) => {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] % max;
  };
  const chars = sets.map((set) => set[random(set.length)]);
  while (chars.length < length) chars.push(all[random(all.length)]);
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = random(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
};

/**
 * Admin "Reset password": gives the person a new password the school can see
 * (the database scrambles it for login and keeps it readable for "View" until
 * the person changes it). Returns the new password.
 */
export const adminResetPortalPassword = async (kind: PortalPersonKind, personId: string): Promise<string> => {
  const password = generatePortalPassword();

  // New way: one database step that checks the admin and saves the password,
  // and says exactly what is wrong when it can't (docs/security/reset_password_fix.sql).
  const { error: rpcError } = await supabase.rpc('admin_reset_portal_password', {
    p_kind: kind,
    p_person_id: personId,
    p_password: password,
  });
  if (!rpcError) return password;
  if (!isMissingFunction(rpcError)) throw new Error(rpcError.message || 'The new password could not be saved.');

  // Old way (that database step not installed yet).
  const table = kind === 'teacher' ? 'teachers' : kind === 'student_service' ? 'student_services' : 'students';
  const { error } = await supabase
    .from(table)
    .update({ temp_password: password, temp_password_created_at: new Date().toISOString() })
    .eq('id', personId);
  if (error) throw error;

  // Make sure it was really saved (a refused change returns no error).
  const check = await getIssuedPassword(kind, personId);
  if (check.issuedPassword !== password) {
    throw new Error('The new password could not be saved. Your login may not have admin rights; log out and back in, or ask the IEM owner.');
  }
  return password;
};

/** Escapes % and _ so an email is matched literally by .ilike(). */
const escapeLike = (value: string) => value.replace(/[\\%_]/g, (ch) => `\\${ch}`);

/**
 * Students linked to a parent email (primary or secondary), without building
 * a filter string from what the user typed.
 */
export const findStudentsByParentEmail = async (email: string) => {
  const pattern = escapeLike(email.trim());
  const columns = 'id, name, parent_name, parent_email, secondary_parent_name, secondary_parent_email, school_id';

  const [primary, secondary] = await Promise.all([
    supabase.from('students').select(columns).ilike('parent_email', pattern),
    supabase.from('students').select(columns).ilike('secondary_parent_email', pattern),
  ]);

  if (primary.error) throw primary.error;
  if (secondary.error) throw secondary.error;

  const byId = new Map<string, any>();
  for (const row of [...(primary.data || []), ...(secondary.data || [])]) {
    byId.set(String(row.id), row);
  }
  return Array.from(byId.values());
};

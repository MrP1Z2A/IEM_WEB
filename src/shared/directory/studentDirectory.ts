import { supabase } from '../../sms/supabaseClient';

/**
 * Students and parents may not read other students' full records after
 * Phase 3c (docs/security/phase3c_within_school.sql). For contact lists and
 * class pages they get this safe list instead: id, name, email, picture.
 *
 * Returns null when the database function is not installed yet, so callers
 * can fall back to reading the table as before.
 */
export type DirectoryStudent = {
  id: string;
  name: string;
  email: string | null;
  avatar: string | null;
  studentschool_id: string | null;
};

export const fetchStudentDirectory = async (classId?: string | null): Promise<DirectoryStudent[] | null> => {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.rpc('school_student_directory', {
      p_class_id: classId ? String(classId) : null,
    });
    if (error) return null;
    return Array.isArray(data) ? (data as DirectoryStudent[]) : [];
  } catch {
    return null;
  }
};

import { supabase } from '../../sms/supabaseClient';
import { buildParentMessagingUsers } from './parentMessaging';

/**
 * One-click class group chats.
 *
 * For every class (e.g. "Strawberries") we work out who belongs in its group
 * chat — the class's teachers, its students and those students' parents — and
 * whether a group chat for that class already exists. Parents use the same
 * `parent:<school>:<email>` id as the parent app, so the group shows up there
 * automatically.
 */

export type ClassGroupMember = {
  user_id: string;
  user_role: 'teacher' | 'student' | 'parent' | string;
  user_name: string;
  user_avatar?: string | null;
};

export type ClassGroupSuggestion = {
  classId: string;
  className: string;
  groupName: string;
  teachers: ClassGroupMember[];
  students: ClassGroupMember[];
  parents: ClassGroupMember[];
  /** Existing group chat for this class, if any. */
  existingGroupId: string | null;
  /** People who belong to the class but are not yet in its group chat. */
  missingMembers: ClassGroupMember[];
};

export type ClassGroupCreator = {
  id: string;
  name: string;
  role: string;
  avatar?: string | null;
  /** Add the creator as a member too (teachers: yes, school admin desk: no). */
  joinGroup?: boolean;
};

export const buildClassGroupName = (className: string) => `${className.trim() || 'Class'} · Class Chat`;

const toId = (value: unknown) => String(value ?? '').trim();

const isMissingColumnError = (error: any, column: string) => {
  const text = `${error?.message || ''} ${error?.details || ''} ${error?.hint || ''}`;
  return error?.code === '42703' || error?.code === 'PGRST204' || new RegExp(column, 'i').test(text);
};

/** Load class group suggestions. Pass `teacherId` to only see that teacher's classes. */
export async function loadClassGroupSuggestions(
  schoolId: string,
  options: { teacherId?: string } = {}
): Promise<ClassGroupSuggestion[]> {
  if (!schoolId) return [];

  const [classesRes, coursesRes, courseTeachersRes, courseStudentsRes, studentsRes, teachersRes, groupsRes] = await Promise.all([
    supabase.from('classes').select('id, name').eq('school_id', schoolId),
    supabase.from('class_courses').select('*').eq('school_id', schoolId),
    supabase.from('class_course_teachers').select('class_id, class_course_id, teacher_id').eq('school_id', schoolId),
    supabase.from('class_course_students').select('student_id, class_id, class_course_id').eq('school_id', schoolId),
    supabase
      .from('students')
      .select('id, name, avatar, parent_name, parent_email, secondary_parent_name, secondary_parent_email')
      .eq('school_id', schoolId),
    supabase.from('teachers').select('id, name, avatar').eq('school_id', schoolId),
    supabase.from('message_groups').select('*').eq('school_id', schoolId),
  ]);

  if (classesRes.error) throw classesRes.error;
  if (courseStudentsRes.error) throw courseStudentsRes.error;
  if (studentsRes.error) throw studentsRes.error;
  if (teachersRes.error) throw teachersRes.error;
  if (groupsRes.error) throw groupsRes.error;
  // class_courses / class_course_teachers are optional in older databases.

  const courseToClass = new Map<string, string>();
  const teacherIdsByClass = new Map<string, Set<string>>();
  const addTeacher = (classId: string, teacherId: string) => {
    if (!classId || !teacherId) return;
    if (!teacherIdsByClass.has(classId)) teacherIdsByClass.set(classId, new Set());
    teacherIdsByClass.get(classId)!.add(teacherId);
  };

  (coursesRes.data || []).forEach((course: any) => {
    const classId = toId(course.class_id);
    courseToClass.set(toId(course.id), classId);
    addTeacher(classId, toId(course.teacher_id)); // legacy single-teacher column
  });
  (courseTeachersRes.data || []).forEach((row: any) => {
    addTeacher(toId(row.class_id) || courseToClass.get(toId(row.class_course_id)) || '', toId(row.teacher_id));
  });

  const studentIdsByClass = new Map<string, Set<string>>();
  (courseStudentsRes.data || []).forEach((row: any) => {
    const classId = toId(row.class_id) || courseToClass.get(toId(row.class_course_id)) || '';
    const studentId = toId(row.student_id);
    if (!classId || !studentId) return;
    if (!studentIdsByClass.has(classId)) studentIdsByClass.set(classId, new Set());
    studentIdsByClass.get(classId)!.add(studentId);
  });

  const studentsById = new Map<string, any>((studentsRes.data || []).map((s: any) => [toId(s.id), s]));
  const teachersById = new Map<string, any>((teachersRes.data || []).map((t: any) => [toId(t.id), t]));

  // Existing class groups: matched by class_id when the column exists, else by name.
  const groups = groupsRes.data || [];
  const groupIds = groups.map((g: any) => toId(g.id)).filter(Boolean);
  const membersByGroup = new Map<string, Set<string>>();
  if (groupIds.length) {
    const membersRes = await supabase.from('message_group_members').select('group_id, user_id').in('group_id', groupIds);
    if (membersRes.error) throw membersRes.error;
    (membersRes.data || []).forEach((m: any) => {
      const gid = toId(m.group_id);
      if (!membersByGroup.has(gid)) membersByGroup.set(gid, new Set());
      membersByGroup.get(gid)!.add(toId(m.user_id));
    });
  }

  const teacherId = toId(options.teacherId);

  return (classesRes.data || [])
    .map((cls: any): ClassGroupSuggestion | null => {
      const classId = toId(cls.id);
      const className = String(cls.name || 'Class').trim();
      const classTeacherIds = Array.from(teacherIdsByClass.get(classId) || []);
      if (teacherId && !classTeacherIds.includes(teacherId)) return null;

      const teachers = classTeacherIds
        .map((id) => teachersById.get(id))
        .filter(Boolean)
        .map((t: any) => ({ user_id: toId(t.id), user_role: 'teacher', user_name: String(t.name || 'Teacher'), user_avatar: t.avatar || null }));

      const classStudents = Array.from(studentIdsByClass.get(classId) || [])
        .map((id) => studentsById.get(id))
        .filter(Boolean);

      const students = classStudents.map((s: any) => ({
        user_id: toId(s.id), user_role: 'student', user_name: String(s.name || 'Student'), user_avatar: s.avatar || null,
      }));

      const parents = buildParentMessagingUsers(schoolId, classStudents).map((p) => ({
        user_id: p.id,
        user_role: 'parent',
        user_name: p.studentNames.length ? `${p.name} (parent of ${p.studentNames.join(', ')})` : p.name,
        user_avatar: null,
      }));

      if (!teachers.length && !students.length) return null;

      const groupName = buildClassGroupName(className);
      const existing = groups.find((g: any) => toId(g.class_id) === classId)
        || groups.find((g: any) => !g.class_id && String(g.name || '').trim() === groupName);
      const existingGroupId = existing ? toId(existing.id) : null;
      const memberIds = existingGroupId ? membersByGroup.get(existingGroupId) || new Set<string>() : new Set<string>();
      const missingMembers = existingGroupId
        ? [...teachers, ...students, ...parents].filter((m) => !memberIds.has(m.user_id))
        : [];

      return { classId, className, groupName, teachers, students, parents, existingGroupId, missingMembers };
    })
    .filter((s): s is ClassGroupSuggestion => Boolean(s))
    .sort((a, b) => a.className.localeCompare(b.className));
}

/**
 * Create the class group chat (or add anyone missing to the existing one).
 * Returns the group id and how many people were added.
 */
export async function createOrSyncClassGroup(
  schoolId: string,
  suggestion: ClassGroupSuggestion,
  creator: ClassGroupCreator
): Promise<{ groupId: string; added: number; created: boolean }> {
  let groupId = suggestion.existingGroupId;
  let created = false;
  // When the group is new (or we just adopted one), add everyone; duplicates are ignored.
  let addAll = false;

  if (!groupId) {
    const base = { name: suggestion.groupName, created_by: creator.id, school_id: schoolId };
    let insert = await supabase.from('message_groups').insert([{ ...base, class_id: suggestion.classId }]).select('id').single();
    if (insert.error && isMissingColumnError(insert.error, 'class_id')) {
      // Database not migrated yet (see class_group_chats.sql): create without the link.
      insert = await supabase.from('message_groups').insert([base]).select('id').single();
    }
    if (insert.error?.code === '23505') {
      // Someone else just created this class's chat: use theirs and add anyone missing.
      const existing = await supabase
        .from('message_groups').select('id').eq('school_id', schoolId).eq('class_id', suggestion.classId).maybeSingle();
      if (existing.error || !existing.data) throw insert.error;
      groupId = toId(existing.data.id);
      addAll = true;
    } else {
      if (insert.error) throw insert.error;
      groupId = toId(insert.data.id);
      created = true;
      addAll = true;
    }
  }

  const wanted = new Map<string, ClassGroupMember>();
  [...suggestion.teachers, ...suggestion.students, ...suggestion.parents].forEach((m) => wanted.set(m.user_id, m));
  if (creator.joinGroup && creator.id && !wanted.has(creator.id)) {
    wanted.set(creator.id, { user_id: creator.id, user_role: creator.role, user_name: creator.name, user_avatar: creator.avatar || null });
  }

  const rows = Array.from(wanted.values())
    .filter((m) => addAll || suggestion.missingMembers.some((x) => x.user_id === m.user_id) || m.user_id === creator.id)
    .map((m) => ({
      group_id: groupId,
      user_id: m.user_id,
      user_role: m.user_role,
      user_name: m.user_name,
      user_avatar: m.user_avatar || null,
    }));

  if (rows.length) {
    const { error } = await supabase
      .from('message_group_members')
      .upsert(rows, { onConflict: 'group_id,user_id', ignoreDuplicates: true });
    if (error) throw error;
  }

  const added = addAll ? rows.length : suggestion.missingMembers.length;
  return { groupId: groupId!, added, created };
}

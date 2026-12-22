// =============================================================================
// Which features each package includes (IEM Packages Plan, section 3, and the
// add-ons in "IEM Price Update"). This one file decides the menus in every app.
//
//   yes    included in the package
//   addon  sold as a priced add-on (Parent Portal, Student Service): the owner
//          ticks it in the owner console and it is added to the bill
//   extra  not in the package, but the owner can switch it on for one school
//          (Packages Plan section 6, "Changes for one school")
//   no     same as extra: off unless the owner switches it on
//
// Every school without a saved package counts as Full School, which includes
// everything, so nothing changes for current schools.
// =============================================================================
import { supabase } from '../../sms/supabaseClient';

export type PackageKey = 'full_school' | 'tuition_center' | 'language_center' | 'tutor';

export type FeatureKey =
  | 'teacher_logins'
  | 'exams'
  | 'report_cards'
  | 'timetable'
  | 'class_chats'
  | 'parent_portal'
  | 'student_service'
  | 'activities'
  | 'live_intel'
  | 'cash_records'
  | 'data_archive'
  | 'video';

type Level = 'yes' | 'addon' | 'extra' | 'no';

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  teacher_logins: 'Separate teacher logins',
  exams: 'Exams',
  report_cards: 'Report cards',
  timetable: 'Timetable / live calendar',
  class_chats: 'Class announcements & group chats',
  parent_portal: 'Parent portal',
  student_service: 'Student services',
  activities: 'Achievements, activities, events',
  live_intel: 'Live intel',
  cash_records: 'Cash records',
  data_archive: 'Data archive',
  video: 'Video classes',
};

export const PACKAGE_FEATURES: Record<PackageKey, Record<FeatureKey, Level>> = {
  tutor: {
    teacher_logins: 'no', exams: 'no', report_cards: 'no', timetable: 'no', class_chats: 'no',
    parent_portal: 'addon', student_service: 'no', activities: 'no', live_intel: 'no',
    cash_records: 'no', data_archive: 'no', video: 'extra',
  },
  language_center: {
    teacher_logins: 'yes', exams: 'yes', report_cards: 'extra', timetable: 'yes', class_chats: 'yes',
    parent_portal: 'addon', student_service: 'no', activities: 'no', live_intel: 'no',
    cash_records: 'extra', data_archive: 'no', video: 'extra',
  },
  tuition_center: {
    teacher_logins: 'yes', exams: 'yes', report_cards: 'yes', timetable: 'yes', class_chats: 'yes',
    parent_portal: 'yes', student_service: 'addon', activities: 'extra', live_intel: 'no',
    cash_records: 'extra', data_archive: 'no', video: 'extra',
  },
  full_school: {
    teacher_logins: 'yes', exams: 'yes', report_cards: 'yes', timetable: 'yes', class_chats: 'yes',
    parent_portal: 'yes', student_service: 'yes', activities: 'yes', live_intel: 'yes',
    cash_records: 'yes', data_archive: 'yes', video: 'yes',
  },
};

export const ALL_FEATURES = Object.keys(FEATURE_LABELS) as FeatureKey[];

export interface SchoolPlan {
  package: PackageKey;
  edition: 'cloud' | 'ssd';
  addons: {
    parent_portal?: boolean;
    student_service?: boolean;
    extras?: Partial<Record<FeatureKey, boolean>>;
    [key: string]: unknown;
  };
}

export const FULL_SCHOOL_PLAN: SchoolPlan = { package: 'full_school', edition: 'cloud', addons: {} };

const isPackage = (v: unknown): v is PackageKey =>
  v === 'full_school' || v === 'tuition_center' || v === 'language_center' || v === 'tutor';

/** Is this feature on for a school with this plan? */
export function hasFeature(plan: SchoolPlan | null | undefined, feature: FeatureKey): boolean {
  const p = plan && isPackage(plan.package) ? plan : FULL_SCHOOL_PLAN;
  const level = PACKAGE_FEATURES[p.package][feature];
  if (level === 'yes') return true;
  if (level === 'addon' && p.addons?.[feature] === true) return true;
  return p.addons?.extras?.[feature] === true;
}

/** Features the owner can switch on as "extras" for this package (not included, not a priced add-on). */
export function extraFeatureChoices(pkg: PackageKey): FeatureKey[] {
  return ALL_FEATURES.filter((f) => {
    const level = PACKAGE_FEATURES[pkg][f];
    return level === 'extra' || level === 'no';
  });
}

// ---------------------------------------------------------------------------
// Menus: which pages each feature controls in each app.
// ---------------------------------------------------------------------------
const SMS_PAGES: Record<FeatureKey, string[]> = {
  teacher_logins: ['teachers', 'teacher-register', 'teacher-attendance'],
  exams: ['exam'],
  report_cards: ['report-card'],
  timetable: ['live-calendar'],
  class_chats: ['class-group-management', 'class-announcements'],
  parent_portal: ['parents', 'parent-detail', 'announcements-parent'],
  student_service: ['student-service', 'student-service-batch'],
  activities: ['student-achievements', 'events', 'student-activities'],
  live_intel: ['live-intel'],
  cash_records: ['cash-records'],
  data_archive: ['data-archive'],
  video: ['video-conference'],
};

const LMS_PAGES: Partial<Record<FeatureKey, string[]>> = {
  exams: ['exams'],
  timetable: ['timetable'],
  video: ['video-conference'],
};

const hiddenFor = (plan: SchoolPlan | null | undefined, map: Partial<Record<FeatureKey, string[]>>) => {
  const hidden = new Set<string>();
  (Object.keys(map) as FeatureKey[]).forEach((f) => {
    if (!hasFeature(plan, f)) map[f]!.forEach((page) => hidden.add(page));
  });
  return hidden;
};

export const smsHiddenPages = (plan: SchoolPlan | null | undefined) => hiddenFor(plan, SMS_PAGES);
export const lmsHiddenPages = (plan: SchoolPlan | null | undefined) => hiddenFor(plan, LMS_PAGES);

/** Which logins a school's package allows (the admin can always log in). */
export type PortalRole = 'teacher' | 'parent' | 'student_service' | 'student';
export function roleAllowed(plan: SchoolPlan | null | undefined, role: PortalRole): boolean {
  if (role === 'teacher') return hasFeature(plan, 'teacher_logins');
  if (role === 'parent') return hasFeature(plan, 'parent_portal');
  if (role === 'student_service') return hasFeature(plan, 'student_service');
  return true;
}

export const ROLE_BLOCKED_MESSAGE: Record<PortalRole, string> = {
  teacher: "Your school's package does not include teacher logins. Please ask your school admin.",
  parent: "Your school's package does not include the parent portal. Please ask your school.",
  student_service: "Your school's package does not include student services. Please ask your school admin.",
  student: '',
};

// ---------------------------------------------------------------------------
// Loading the signed-in person's school plan.
// ---------------------------------------------------------------------------
const normalize = (data: unknown): SchoolPlan => {
  const d = (data ?? {}) as Partial<SchoolPlan>;
  if (!isPackage(d.package)) return FULL_SCHOOL_PLAN;
  return {
    package: d.package,
    edition: d.edition === 'ssd' ? 'ssd' : 'cloud',
    addons: d.addons && typeof d.addons === 'object' ? d.addons : {},
  };
};

/**
 * The plan of the signed-in person's school. Falls back to Full School when the
 * database part is not installed yet or anything goes wrong, so a problem here
 * never hides menus from a paying school.
 */
export async function fetchSchoolPlan(): Promise<SchoolPlan> {
  try {
    const { data, error } = await supabase.rpc('school_plan');
    if (error) return FULL_SCHOOL_PLAN;
    return normalize(data);
  } catch {
    return FULL_SCHOOL_PLAN;
  }
}

/**
 * Call right after a login succeeds. If the school's package does not include
 * this kind of login, signs the session out again and throws a friendly message.
 */
export async function assertLoginAllowed(role: PortalRole): Promise<void> {
  const plan = await fetchSchoolPlan();
  if (roleAllowed(plan, role)) return;
  await supabase.auth.signOut().catch(() => undefined);
  throw new Error(ROLE_BLOCKED_MESSAGE[role]);
}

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
// Per school, the owner can also switch any feature (except the priced
// add-ons) ON when the package lacks it, or OFF when the package has it:
// addons.extras = { homework: false, library: true }. Each switch changes the
// monthly bill by the price list's "feature_toggle.per_student" × students.
//
// Every school without a saved package counts as Full School, which includes
// everything, so nothing changes for current schools.
// =============================================================================
import { supabase } from '../../sms/supabaseClient';

export type PackageKey = 'full_school' | 'tuition_center' | 'language_center' | 'tutor';

export type FeatureKey =
  | 'teacher_logins'
  | 'attendance'
  | 'homework'
  | 'exams'
  | 'report_cards'
  | 'timetable'
  | 'class_chats'
  | 'parent_portal'
  | 'student_service'
  | 'achievements'
  | 'activities'
  | 'notice_board'
  | 'library'
  | 'fee_payments'
  | 'live_intel'
  | 'cash_records'
  | 'data_archive'
  | 'video';

type Level = 'yes' | 'addon' | 'extra' | 'no';

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  teacher_logins: 'Separate teacher logins',
  attendance: 'Attendance',
  homework: 'Homework',
  exams: 'Exams',
  report_cards: 'Report cards',
  timetable: 'Timetable / live calendar',
  class_chats: 'Class announcements & group chats',
  parent_portal: 'Parent portal',
  student_service: 'Student services',
  achievements: 'Achievements',
  activities: 'Activities and events',
  notice_board: 'Notice board',
  library: 'Library',
  fee_payments: 'Fee payments',
  live_intel: 'Live intel',
  cash_records: 'Cash records',
  data_archive: 'Data archive',
  video: 'Video classes',
};

export const PACKAGE_FEATURES: Record<PackageKey, Record<FeatureKey, Level>> = {
  tutor: {
    teacher_logins: 'no', attendance: 'yes', homework: 'yes', exams: 'no', report_cards: 'no', timetable: 'no', class_chats: 'no',
    parent_portal: 'addon', student_service: 'no', achievements: 'no', activities: 'no', notice_board: 'extra',
    library: 'no', fee_payments: 'yes', live_intel: 'no', cash_records: 'no', data_archive: 'no', video: 'extra',
  },
  language_center: {
    teacher_logins: 'yes', attendance: 'yes', homework: 'yes', exams: 'yes', report_cards: 'extra', timetable: 'yes', class_chats: 'yes',
    parent_portal: 'addon', student_service: 'no', achievements: 'no', activities: 'no', notice_board: 'yes',
    library: 'extra', fee_payments: 'yes', live_intel: 'no', cash_records: 'extra', data_archive: 'no', video: 'extra',
  },
  tuition_center: {
    teacher_logins: 'yes', attendance: 'yes', homework: 'yes', exams: 'yes', report_cards: 'yes', timetable: 'yes', class_chats: 'yes',
    parent_portal: 'yes', student_service: 'addon', achievements: 'extra', activities: 'extra', notice_board: 'yes',
    library: 'extra', fee_payments: 'yes', live_intel: 'no', cash_records: 'extra', data_archive: 'no', video: 'extra',
  },
  full_school: {
    teacher_logins: 'yes', attendance: 'yes', homework: 'yes', exams: 'yes', report_cards: 'yes', timetable: 'yes', class_chats: 'yes',
    parent_portal: 'yes', student_service: 'yes', achievements: 'yes', activities: 'yes', notice_board: 'yes',
    library: 'yes', fee_payments: 'yes', live_intel: 'yes', cash_records: 'yes', data_archive: 'yes', video: 'yes',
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

/** Parent Portal and Student Service are priced add-ons with their own boxes, not switches. */
const PRICED_ADDONS: FeatureKey[] = ['parent_portal', 'student_service'];

/** A school's on/off switch for one feature (Achievements used to be part of Activities). */
const featureSwitch = (extras: Partial<Record<string, boolean>> | undefined, f: FeatureKey) =>
  extras?.[f] ?? (f === 'achievements' ? extras?.activities : undefined);

/** Is this feature on for a school with this plan? */
export function hasFeature(plan: SchoolPlan | null | undefined, feature: FeatureKey): boolean {
  const p = plan && isPackage(plan.package) ? plan : FULL_SCHOOL_PLAN;
  const level = PACKAGE_FEATURES[p.package][feature];
  if (PRICED_ADDONS.includes(feature)) return level === 'yes' || p.addons?.[feature] === true;
  const switched = featureSwitch(p.addons?.extras, feature);
  if (switched === false) return false;   // switched off for this school
  if (level === 'yes') return true;
  return switched === true;               // switched on for this school
}

/** Does the package itself include this feature? */
export const packageIncludes = (pkg: PackageKey, f: FeatureKey) => PACKAGE_FEATURES[pkg][f] === 'yes';

/** Features the owner can switch on/off per school. */
export function toggleableFeatures(_pkg: PackageKey): FeatureKey[] {
  return ALL_FEATURES.filter((f) => !PRICED_ADDONS.includes(f));
}

/** Old name, kept for callers: features the package does not include. */
export function extraFeatureChoices(pkg: PackageKey): FeatureKey[] {
  return toggleableFeatures(pkg).filter((f) => !packageIncludes(pkg, f));
}

/**
 * Keeps only real changes from the package: "on" for features it lacks and
 * "off" for features it has. The bill counts exactly these.
 */
export function cleanFeatureSwitches(pkg: PackageKey, extras: Partial<Record<string, boolean>> | undefined) {
  const out: Partial<Record<FeatureKey, boolean>> = {};
  toggleableFeatures(pkg).forEach((f) => {
    const v = featureSwitch(extras, f);
    if (v === true && !packageIncludes(pkg, f)) out[f] = true;
    if (v === false && packageIncludes(pkg, f)) out[f] = false;
  });
  return out;
}

// ---------------------------------------------------------------------------
// Menus: which pages each feature controls in each app.
// ---------------------------------------------------------------------------
const SMS_PAGES: Record<FeatureKey, string[]> = {
  teacher_logins: ['teachers', 'teacher-register', 'teacher-attendance'],
  attendance: ['student-attendance', 'class-attendance', 'sms-attendance'],
  homework: ['homework'],
  exams: ['exam'],
  report_cards: ['report-card'],
  timetable: ['live-calendar'],
  class_chats: ['class-group-management', 'class-announcements'],
  parent_portal: ['parents', 'parent-detail', 'announcements-parent'],
  student_service: ['student-service', 'student-service-batch'],
  achievements: ['student-achievements'],
  activities: ['events', 'student-activities'],
  notice_board: ['notice', 'notice-detail'],
  library: ['library'],
  fee_payments: ['payment', 'payment-assign', 'payment-history', 'payment-qr', 'student-finance-status'],
  live_intel: ['live-intel'],
  cash_records: ['cash-records'],
  data_archive: ['data-archive'],
  video: ['video-conference'],
};

const LMS_PAGES: Partial<Record<FeatureKey, string[]>> = {
  homework: ['homework'],
  notice_board: ['notice-board', 'notice-detail'],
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

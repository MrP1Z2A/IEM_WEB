// =============================================================================
// Which features each package includes ("Final Price Amount IEM 2026").
// This one file decides the menus in every app.
//
//   yes    included in the package
//   addon  "Add on": the owner can switch it on for one school, +100 MMK x students
//   more   "More Function": the priced add-ons (Parent Portal, Student Service),
//          ticked in their own boxes, flat price each
//   no     not in the package; the owner can still switch it on for one school,
//          charged like an add-on
//
// Per school, the owner can switch any feature (except the priced add-ons) ON
// when the package lacks it, or OFF when the package has it:
// addons.extras = { homework: false, library: true }. Each switch changes the
// monthly bill by the price list's "feature_toggle.per_student" x students.
// The core (students, teachers, classes, courses, subjects, attendance, notice
// board, security) is always on and is not listed.
//
// Every school without a saved package counts as Full School, which includes
// everything, so nothing changes for current schools.
// =============================================================================
import { supabase } from '../../sms/supabaseClient';

export type PackageKey = 'full_school' | 'tuition_center' | 'language_center' | 'tutor';

/** The SSD edition has its own column in the price list. */
export type FeatureColumn = PackageKey | 'ssd';

export type FeatureKey =
  | 'homework'
  | 'messages'
  | 'fee_payments'
  | 'teacher_logins'
  | 'exams'
  | 'certificates'
  | 'report_cards'
  | 'timetable'
  | 'class_chats'
  | 'library'
  | 'parent_portal'
  | 'student_service'
  | 'activities'
  | 'live_intel'
  | 'cash_records'
  | 'data_archive'
  | 'video';

type Level = 'yes' | 'addon' | 'more' | 'no';

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  homework: 'Homework',
  messages: 'Messages (direct)',
  fee_payments: 'Fees: payments, assign fees, history, QR',
  teacher_logins: 'Separate teacher logins',
  exams: 'Exams',
  certificates: 'Certificates',
  report_cards: 'Report cards',
  timetable: 'Timetable / live calendar',
  class_chats: 'Class announcements & class group chats',
  library: 'Library / resources',
  parent_portal: 'Parent portal',
  student_service: 'Student services',
  activities: 'Achievements, activities, events',
  live_intel: 'Live intel',
  cash_records: 'Cash records (money out)',
  data_archive: 'Data archive',
  video: 'Video classes (Zoom links)',
};

// Rows of the PDF's module table, column by column.
const col = (levels: Level[]): Record<FeatureKey, Level> => {
  const keys: FeatureKey[] = ['homework', 'messages', 'fee_payments', 'teacher_logins', 'exams', 'certificates', 'report_cards',
    'timetable', 'class_chats', 'library', 'parent_portal', 'student_service', 'activities', 'live_intel', 'cash_records',
    'data_archive', 'video'];
  return Object.fromEntries(keys.map((k, i) => [k, levels[i]])) as Record<FeatureKey, Level>;
};

//                         hw       msg      fees   teachers exams    certs    report   time   chats    library parent  service  activ.   intel    cash     archive  video
export const PACKAGE_FEATURES: Record<FeatureColumn, Record<FeatureKey, Level>> = {
  ssd:             col(['no',    'no',    'yes', 'no',    'yes',   'yes',   'yes',   'yes', 'no',    'no',   'no',   'no',    'yes',   'no',    'yes',   'yes',   'no']),
  tutor:           col(['addon', 'addon', 'yes', 'no',    'addon', 'addon', 'addon', 'yes', 'addon', 'no',   'no',   'no',    'addon', 'no',    'yes',   'yes',   'addon']),
  language_center: col(['addon', 'yes',   'yes', 'yes',   'addon', 'addon', 'yes',   'yes', 'yes',   'yes',  'more', 'more',  'addon', 'addon', 'addon', 'addon', 'yes']),
  tuition_center:  col(['yes',   'yes',   'yes', 'yes',   'yes',   'yes',   'addon', 'yes', 'yes',   'yes',  'yes',  'more',  'addon', 'addon', 'addon', 'yes',   'yes']),
  full_school:     col(['yes',   'yes',   'yes', 'yes',   'yes',   'yes',   'yes',   'yes', 'yes',   'yes',  'yes',  'yes',   'yes',   'yes',   'yes',   'yes',   'yes']),
};

/** Which column of the table a school uses. */
export const featureColumn = (pkg: PackageKey, edition?: 'cloud' | 'ssd' | string): FeatureColumn =>
  edition === 'ssd' ? 'ssd' : pkg;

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

/** A school's on/off switch for one feature ("achievements" was its own switch for a while). */
const featureSwitch = (extras: Partial<Record<string, boolean>> | undefined, f: FeatureKey) =>
  extras?.[f] ?? (f === 'activities' ? extras?.achievements : undefined);

/** Is this feature on for a school with this plan? */
export function hasFeature(plan: SchoolPlan | null | undefined, feature: FeatureKey): boolean {
  const p = plan && isPackage(plan.package) ? plan : FULL_SCHOOL_PLAN;
  const level = PACKAGE_FEATURES[featureColumn(p.package, p.edition)][feature];
  if (PRICED_ADDONS.includes(feature)) return level === 'yes' || p.addons?.[feature] === true;
  const switched = featureSwitch(p.addons?.extras, feature);
  if (switched === false) return false;   // switched off for this school
  if (level === 'yes') return true;
  return switched === true;               // switched on for this school
}

/** Does the package (or SSD edition) itself include this feature? */
export const packageIncludes = (c: FeatureColumn, f: FeatureKey) => PACKAGE_FEATURES[c][f] === 'yes';

/** "Add on" in the price list, rather than "No". */
export const isAddOn = (c: FeatureColumn, f: FeatureKey) => PACKAGE_FEATURES[c][f] === 'addon';

/** Features the owner can switch on/off per school. */
export function toggleableFeatures(_c?: FeatureColumn): FeatureKey[] {
  return ALL_FEATURES.filter((f) => !PRICED_ADDONS.includes(f));
}

/** Old name, kept for callers: features the package does not include. */
export function extraFeatureChoices(c: FeatureColumn): FeatureKey[] {
  return toggleableFeatures(c).filter((f) => !packageIncludes(c, f));
}

/**
 * Keeps only real changes from the package: "on" for features it lacks and
 * "off" for features it has. The bill counts exactly these.
 */
export function cleanFeatureSwitches(pkg: FeatureColumn, extras: Partial<Record<string, boolean>> | undefined) {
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
  homework: ['homework'],
  messages: [], // the Messages page also makes class chats: hidden only when both are off (below)
  fee_payments: ['payment', 'payment-assign', 'payment-history', 'payment-qr', 'student-finance-status'],
  teacher_logins: ['teachers', 'teacher-register', 'teacher-attendance'],
  exams: ['exam'],
  certificates: [],
  report_cards: ['report-card'],
  timetable: ['live-calendar'],
  class_chats: ['class-group-management', 'class-announcements'],
  library: ['library'],
  parent_portal: ['parents', 'parent-detail', 'announcements-parent'],
  student_service: ['student-service', 'student-service-batch'],
  activities: ['student-achievements', 'events', 'student-activities'],
  live_intel: ['live-intel'],
  cash_records: ['cash-records'],
  data_archive: ['data-archive'],
  video: ['video-conference'],
};

const LMS_PAGES: Partial<Record<FeatureKey, string[]>> = {
  homework: ['homework'],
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

export const smsHiddenPages = (plan: SchoolPlan | null | undefined) => {
  const hidden = hiddenFor(plan, SMS_PAGES);
  if (!hasFeature(plan, 'messages') && !hasFeature(plan, 'class_chats')) hidden.add('messages');
  return hidden;
};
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

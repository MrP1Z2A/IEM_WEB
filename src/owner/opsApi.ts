import { consoleSupabase as supabase } from './consoleClient';
import type { PackageKey, SchoolState } from './ownerApi';

export interface OpsSchool {
  id: string;
  name: string;
  email: string | null;
  created_at: string | null;
  package: PackageKey;
  edition: 'cloud' | 'ssd';
  state: SchoolState;
  paid_until: string | null;
  students: number;
  student_limit: number | null;
  teachers: number;
  staff: number;
  parents: number;
  classes: number;
  messages_30d: number;
  attendance_30d: number;
  homework_30d: number;
  last_activity: string | null;
  storage_bytes: number;
  storage_files: number;
  storage_limit_gb: number;
}

export interface OpsHealth {
  tables_without_rls?: string[];
  private_buckets?: Record<string, boolean>;
  school_lock?: boolean | null;
  auth_users?: number;
  anonymous_users?: number;
  anonymous_users_old?: number;
  sessions_24h?: number;
  sessions_7d?: number;
  sessions_total?: number;
  db_bytes?: number;
  biggest_tables?: { name: string; bytes: number; rows: number }[];
}

export interface OpsStorage {
  available: boolean;
  total_bytes?: number;
  files?: number;
  unassigned_bytes?: number;
  by_bucket?: Record<string, { bytes: number; files: number }>;
  error?: string;
}

export interface PlatformLimits { plan: string; db_limit_mb: number; storage_limit_gb: number }

export interface OpsOverview {
  schools: OpsSchool[];
  storage: OpsStorage;
  health: OpsHealth;
  platform: PlatformLimits;
  generated_at: string;
}

export interface TeamMember {
  user_id: string;
  email: string | null;
  role: 'owner' | 'finance';
  added_at: string;
  last_sign_in_at: string | null;
  is_me: boolean;
}

export interface SchoolArchive {
  school_id: string;
  archived_at: string;
  delete_from: string;
  last_activity_at: string | null;
  purged_at: string | null;
  purge_counts: Record<string, number> | null;
  files_left: number;
}

export interface PurgeFile { bucket_id: string; name: string }

export type LoginKind = 'student' | 'teacher' | 'student_service' | 'parent' | 'owner' | 'admin' | 'staff';
export interface LoginEvent { at: string; school_id: string | null; school: string; kind: LoginKind; name: string | null }
export interface LoginLog {
  total: number;
  people: number;
  by_kind: Partial<Record<LoginKind, number>>;
  by_school: { school_id: string | null; school: string; logins: number }[];
  events: LoginEvent[];
}
export interface LoginFilter { from: Date; to: Date; school: string | null; kind: string | null }

export const LOGIN_KIND_LABELS: Record<LoginKind, string> = {
  student: 'Student',
  parent: 'Parent',
  teacher: 'Teacher',
  student_service: 'Student service',
  owner: 'School owner',
  admin: 'School admin',
  staff: 'School staff',
};

const call = async <T>(fn: string, args?: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn, args ?? {});
  if (error) {
    if ((error as { code?: string }).code === 'PGRST202') {
      throw new Error('The owner console is not set up in the database yet. Run docs/owner/owner_ops.sql first.');
    }
    throw new Error(error.message || 'Something went wrong.');
  }
  return data as T;
};

export interface SsdDevice {
  id: string;
  computer: string | null;
  platform: string | null;
  app_version: string | null;
  dongle_id: string | null;
  linked_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
}

export interface SsdStatus {
  edition: 'cloud' | 'ssd';
  paid_until: string | null;
  status: string;
  state: SchoolState;
  code: string | null;
  devices: SsdDevice[];
}

const ssdCall = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    if ((error as { code?: string }).code === 'PGRST202') {
      throw new Error('The SSD licence is not set up yet. Run docs/ssd/stage2_licence.sql in Supabase.');
    }
    throw new Error(error.message || 'Something went wrong.');
  }
  return data as T;
};

export const ssdApi = {
  status: (school: string) => ssdCall<SsdStatus>('owner_ssd_status', { p_school: school }),
  addMonths: (school: string, months: number) => ssdCall<SsdStatus>('owner_ssd_add_months', { p_school: school, p_months: months }),
  unlink: (device: string) => ssdCall<SsdStatus>('owner_ssd_unlink', { p_device: device }),
};

export const opsApi = {
  overview: () => call<OpsOverview>('owner_ops_overview'),
  savePlatform: (p: PlatformLimits) =>
    call<PlatformLimits>('owner_ops_save_platform', { p_plan: p.plan, p_db_limit_mb: p.db_limit_mb, p_storage_limit_gb: p.storage_limit_gb }),
  teamList: () => call<TeamMember[]>('owner_team_list'),
  loginLog: async (f: LoginFilter): Promise<LoginLog> => {
    const { data, error } = await supabase.rpc('owner_login_log', {
      p_from: f.from.toISOString(), p_to: f.to.toISOString(), p_school: f.school, p_kind: f.kind, p_limit: 500,
    });
    if (error) {
      if ((error as { code?: string }).code === 'PGRST202') {
        throw new Error('The login log is not set up yet. Run docs/owner/login_log.sql in Supabase.');
      }
      throw new Error(error.message || 'Could not load the logins.');
    }
    return data as LoginLog;
  },
  teamAdd: (email: string, role: 'owner' | 'finance') => call<TeamMember[]>('owner_team_add', { p_email: email, p_role: role }),
  teamRemove: (userId: string) => call<TeamMember[]>('owner_team_remove', { p_user: userId }),

  /** Archived and deleted schools; null when school_archive.sql is not installed yet. */
  archiveList: async (): Promise<SchoolArchive[] | null> => {
    const { data, error } = await supabase.rpc('owner_school_archive_list');
    if (error) {
      if ((error as { code?: string }).code === 'PGRST202') return null;
      throw new Error(error.message || 'Could not load archived schools.');
    }
    return (data as SchoolArchive[]) ?? [];
  },
  archive: (schoolId: string) => call<SchoolArchive[]>('owner_school_archive', { p_school: schoolId }),
  restore: (schoolId: string) => call<SchoolArchive[]>('owner_school_restore', { p_school: schoolId }),
  purge: (schoolId: string, confirmName: string) =>
    call<Record<string, number>>('owner_school_purge', { p_school: schoolId, p_confirm_name: confirmName }),
  purgeFiles: (schoolId: string) => call<PurgeFile[]>('owner_school_purge_files', { p_school: schoolId }),

  /** Removes a deleted school's files from Storage. Returns how many are still left. */
  removePurgedFiles: async (schoolId: string, onProgress?: (done: number, total: number) => void): Promise<number> => {
    const files = await opsApi.purgeFiles(schoolId);
    const byBucket = new Map<string, string[]>();
    files.forEach((f) => byBucket.set(f.bucket_id, [...(byBucket.get(f.bucket_id) ?? []), f.name]));
    let done = 0;
    for (const [bucket, names] of byBucket) {
      for (let i = 0; i < names.length; i += 100) {
        const chunk = names.slice(i, i + 100);
        await supabase.storage.from(bucket).remove(chunk);
        done += chunk.length;
        onProgress?.(done, files.length);
      }
    }
    return (await opsApi.purgeFiles(schoolId)).length;
  },
};

// ---------------------------------------------------------------------------
// Helpers shared by the page
// ---------------------------------------------------------------------------
const GB = 1024 ** 3;

export const formatBytes = (n: number | null | undefined) => {
  const v = Number(n || 0);
  if (v < 1024) return `${v} B`;
  if (v < 1024 ** 2) return `${(v / 1024).toFixed(1)} KB`;
  if (v < GB) return `${(v / 1024 ** 2).toFixed(1)} MB`;
  return `${(v / GB).toFixed(2)} GB`;
};

export const timeAgo = (iso: string | null | undefined) => {
  if (!iso) return 'never';
  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms)) return 'never';
  const days = Math.floor(ms / 86400000);
  if (days >= 1) return `${days} day${days === 1 ? '' : 's'} ago`;
  const hours = Math.floor(ms / 3600000);
  if (hours >= 1) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  return 'just now';
};

export const daysSince = (iso: string | null | undefined) =>
  iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : Infinity;

export const INACTIVE_DAYS = 30;

/** Can this school be archived now? (The database checks the same rule.) */
export const canArchive = (s: OpsSchool) =>
  daysSince(s.last_activity) >= INACTIVE_DAYS && daysSince(s.created_at) >= INACTIVE_DAYS;

export type Flag = { level: 'red' | 'amber'; text: string };

/** Problems worth the owner's attention for one school. */
export function schoolFlags(s: OpsSchool): Flag[] {
  const flags: Flag[] = [];
  if (s.student_limit != null) {
    if (s.students > s.student_limit) flags.push({ level: 'red', text: `Over paid students (${s.students}/${s.student_limit})` });
    else if (s.students >= s.student_limit * 0.9) flags.push({ level: 'amber', text: `Near paid students (${s.students}/${s.student_limit})` });
  }
  const limitBytes = s.storage_limit_gb * GB;
  if (limitBytes > 0) {
    if (s.storage_bytes > limitBytes) flags.push({ level: 'red', text: `Over storage (${formatBytes(s.storage_bytes)} / ${s.storage_limit_gb} GB)` });
    else if (s.storage_bytes >= limitBytes * 0.9) flags.push({ level: 'amber', text: `Near storage (${formatBytes(s.storage_bytes)} / ${s.storage_limit_gb} GB)` });
  }
  if (s.state === 'overdue') flags.push({ level: 'red', text: 'Payment overdue' });
  if (s.state === 'grace') flags.push({ level: 'amber', text: 'In grace period' });
  if (s.state === 'suspended') flags.push({ level: 'amber', text: 'Suspended' });
  if (daysSince(s.last_activity) > 30) flags.push({ level: 'amber', text: 'No activity for 30+ days' });
  return flags;
}

/** Platform-wide problems (security checks and Supabase limits). */
export function platformFlags(o: OpsOverview): Flag[] {
  const flags: Flag[] = [];
  const h = o.health;
  const dbLimit = (o.platform?.db_limit_mb || 0) * 1024 ** 2;
  const stLimit = (o.platform?.storage_limit_gb || 0) * GB;
  if (dbLimit && (h.db_bytes || 0) > dbLimit * 0.8) {
    flags.push({ level: (h.db_bytes || 0) > dbLimit ? 'red' : 'amber', text: `Database ${formatBytes(h.db_bytes)} of ${o.platform.db_limit_mb} MB (${o.platform.plan} plan)` });
  }
  if (stLimit && (o.storage.total_bytes || 0) > stLimit * 0.8) {
    flags.push({ level: (o.storage.total_bytes || 0) > stLimit ? 'red' : 'amber', text: `File storage ${formatBytes(o.storage.total_bytes)} of ${o.platform.storage_limit_gb} GB (${o.platform.plan} plan)` });
  }
  if (h.tables_without_rls?.length) flags.push({ level: 'red', text: `Tables without row security: ${h.tables_without_rls.join(', ')}` });
  Object.entries(h.private_buckets ?? {}).forEach(([bucket, isPublic]) => {
    if (isPublic) flags.push({ level: 'red', text: `Bucket "${bucket}" is public (run phase3d_private_files.sql)` });
  });
  if (h.school_lock === false) flags.push({ level: 'red', text: 'School lock is off (Phase 3b)' });
  if ((h.anonymous_users_old || 0) > 0) flags.push({ level: 'amber', text: `${h.anonymous_users_old} old anonymous logins could be cleaned up` });
  if (!o.storage.available) flags.push({ level: 'amber', text: 'File storage could not be measured' });
  return flags;
}

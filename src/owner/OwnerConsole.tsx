import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity, AlertTriangle, CircleDollarSign, Database, HardDrive, LogIn, LogOut, RefreshCw, Save, Search, ShieldCheck, Trash2, UserPlus, Users,
} from 'lucide-react';
import logoIem from '../sms/src/LOGO_IEM.png';
import { PACKAGE_LABELS } from './ownerApi';
import {
  opsApi, canArchive, formatBytes, timeAgo, schoolFlags, platformFlags,
  type Flag, type OpsOverview, type OpsSchool, type PlatformLimits, type SchoolArchive, type TeamMember,
} from './opsApi';
import SchoolArchivePanel from './SchoolArchivePanel';
import SsdLicencePanel from './SsdLicencePanel';
import LoginsTab from './LoginsTab';
import { btn, btnGhost, btnPrimary, ConsoleLoading, ConsoleLogin, inputCls, useConsoleSession, type ConsoleKind } from './consoleShared';

const OWNER_CONSOLE: ConsoleKind = {
  title: 'Owner console',
  subtitle: 'Usage, limits and health of every school. Only for the IEM owner.',
  allowed: (role) => role === 'owner',
  denied: 'This login is not the IEM owner. Finance staff use iemsms.com/finance.',
};

type Tab = 'overview' | 'schools' | 'logins' | 'team';
type ArchiveMap = Map<string, SchoolArchive> | null;   // null: school_archive.sql not installed
const GB = 1024 ** 3;

/** Flags for a school, with archived/deleted schools shown as such. */
const flagsFor = (s: OpsSchool, a: SchoolArchive | undefined): Flag[] => {
  if (a?.purged_at) return [{ level: 'red', text: 'Deleted' }];
  if (a) return [{ level: 'amber', text: 'Archived' }];
  return schoolFlags(s);
};

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------
const Card: React.FC<{ title: string; children: React.ReactNode; right?: React.ReactNode }> = ({ title, children, right }) => (
  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <div className="mb-4 flex items-center justify-between gap-2">
      <h2 className="text-base font-bold text-slate-900">{title}</h2>
      {right}
    </div>
    {children}
  </section>
);

const Meter: React.FC<{ used: number; limit: number | null; label?: string }> = ({ used, limit, label }) => {
  const pct = limit && limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  const color = !limit ? 'bg-slate-300' : used > limit ? 'bg-red-500' : pct >= 90 ? 'bg-amber-500' : 'bg-emerald-500';
  return (
    <div className="min-w-[7rem]">
      {label && <div className="mb-0.5 text-xs text-slate-600">{label}</div>}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
        <div className={`h-full ${color}`} style={{ width: `${limit ? Math.max(pct, 2) : 0}%` }} />
      </div>
    </div>
  );
};

const FlagChip: React.FC<{ flag: Flag }> = ({ flag }) => (
  <span className={`mr-1 mb-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${flag.level === 'red' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'}`}>
    {flag.text}
  </span>
);

const Tile: React.FC<{ icon: React.ReactNode; label: string; value: string; sub?: string; meter?: React.ReactNode }> = ({ icon, label, value, sub, meter }) => (
  <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
    <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">{icon}{label}</div>
    <div className="mt-1 text-lg font-bold">{value}</div>
    {sub && <div className="text-xs text-slate-500">{sub}</div>}
    {meter && <div className="mt-2">{meter}</div>}
  </div>
);

// ---------------------------------------------------------------------------
// Overview tab
// ---------------------------------------------------------------------------
const PlatformTiles: React.FC<{ o: OpsOverview }> = ({ o }) => {
  const students = o.schools.reduce((n, s) => n + s.students, 0);
  const teachers = o.schools.reduce((n, s) => n + s.teachers, 0);
  const dbLimit = (o.platform?.db_limit_mb || 0) * 1024 ** 2;
  const stLimit = (o.platform?.storage_limit_gb || 0) * GB;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Tile icon={<Users size={14} />} label="Schools and people" value={`${o.schools.length} schools`} sub={`${students.toLocaleString('en-US')} students · ${teachers.toLocaleString('en-US')} teachers`} />
      <Tile icon={<Activity size={14} />} label="Portal logins" value={`${o.health.sessions_24h ?? 0} today`} sub={`${o.health.sessions_7d ?? 0} this week · ${o.health.auth_users ?? 0} accounts`} />
      <Tile icon={<Database size={14} />} label="Database" value={formatBytes(o.health.db_bytes)} sub={`of ${o.platform?.db_limit_mb ?? '?'} MB (${o.platform?.plan ?? '?'} plan)`}
        meter={<Meter used={o.health.db_bytes || 0} limit={dbLimit || null} label="Database used" />} />
      <Tile icon={<HardDrive size={14} />} label="File storage" value={formatBytes(o.storage.total_bytes)} sub={`${(o.storage.files ?? 0).toLocaleString('en-US')} files · of ${o.platform?.storage_limit_gb ?? '?'} GB`}
        meter={<Meter used={o.storage.total_bytes || 0} limit={stLimit || null} label="Storage used" />} />
    </div>
  );
};

const AttentionList: React.FC<{ o: OpsOverview; archives: ArchiveMap; onOpenSchool: (id: string) => void }> = ({ o, archives, onOpenSchool }) => {
  const platform = platformFlags(o);
  const schools = o.schools
    .filter((s) => !archives?.get(s.id)?.purged_at)
    .map((s) => ({ s, flags: flagsFor(s, archives?.get(s.id)) }))
    .filter((x) => x.flags.length > 0);
  if (platform.length === 0 && schools.length === 0) {
    return <Card title="Needs attention"><p className="text-sm text-emerald-700">All good: no school is over its limits and the security checks pass.</p></Card>;
  }
  return (
    <Card title="Needs attention" right={<AlertTriangle size={18} className="text-amber-500" />}>
      {platform.length > 0 && (
        <div className="mb-3">
          <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Platform</div>
          {platform.map((f) => <FlagChip key={f.text} flag={f} />)}
        </div>
      )}
      <ul className="space-y-2 text-sm">
        {schools.map(({ s, flags }) => (
          <li key={s.id} className="flex flex-wrap items-start gap-2">
            <button type="button" className="font-semibold text-slate-900 hover:underline" onClick={() => onOpenSchool(s.id)}>{s.name}</button>
            <div>{flags.map((f) => <FlagChip key={f.text} flag={f} />)}</div>
          </li>
        ))}
      </ul>
    </Card>
  );
};

const HealthCard: React.FC<{ o: OpsOverview }> = ({ o }) => {
  const h = o.health;
  const buckets = Object.entries(h.private_buckets ?? {});
  const rows: [string, string, boolean | null][] = [
    ['Tables with row security on', h.tables_without_rls?.length ? `Missing on: ${h.tables_without_rls.join(', ')}` : 'All tables', !h.tables_without_rls?.length],
    ['School lock (Phase 3b)', h.school_lock == null ? 'Unknown' : h.school_lock ? 'On' : 'Off', h.school_lock ?? null],
    ['Private receipts and report cards (Phase 3d)', buckets.length ? buckets.map(([b, pub]) => `${b}: ${pub ? 'public' : 'private'}`).join(' · ') : 'Unknown', buckets.length ? buckets.every(([, pub]) => !pub) : null],
    ['Anonymous logins (portal sessions)', `${h.anonymous_users ?? 0} total · ${h.anonymous_users_old ?? 0} older than 30 days`, (h.anonymous_users_old ?? 0) === 0],
    ['Files not matched to a school', formatBytes(o.storage.unassigned_bytes), (o.storage.unassigned_bytes ?? 0) === 0],
  ];
  return (
    <Card title="Security and health checks">
      <table className="w-full text-sm">
        <tbody>
          {rows.map(([label, value, okState]) => (
            <tr key={label} className="border-t border-slate-100">
              <td className="py-2 pr-2">{okState == null ? '⚪' : okState ? '✅' : '⚠️'}</td>
              <td className="py-2 pr-3 font-medium">{label}</td>
              <td className="py-2 text-slate-600">{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
};

const SizeTable: React.FC<{ title: string; rows: { name: string; bytes: number; extra: string }[] }> = ({ title, rows }) => (
  <Card title={title}>
    {rows.length === 0 ? <p className="text-sm text-slate-500">Nothing to show.</p> : (
      <table className="w-full text-sm">
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className="border-t border-slate-100">
              <td className="py-1.5 font-medium">{r.name}</td>
              <td className="py-1.5 text-right">{formatBytes(r.bytes)}</td>
              <td className="py-1.5 pl-3 text-right text-slate-500">{r.extra}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )}
  </Card>
);

const PlanSettings: React.FC<{ platform: PlatformLimits; onSaved: () => void }> = ({ platform, onSaved }) => {
  const [draft, setDraft] = useState<PlatformLimits>(platform);
  const [msg, setMsg] = useState('');
  const presets: Record<string, PlatformLimits> = {
    free: { plan: 'free', db_limit_mb: 500, storage_limit_gb: 1 },
    pro: { plan: 'pro', db_limit_mb: 8192, storage_limit_gb: 100 },
  };
  const save = async () => {
    try {
      await opsApi.savePlatform(draft);
      setMsg('Saved.');
      onSaved();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not save.');
    }
  };
  return (
    <Card title="Your Supabase plan">
      <p className="mb-3 text-xs text-slate-500">Used to warn you before the database or file storage gets full. Check your plan in Supabase under Organization → Billing.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm font-medium text-slate-700">Plan
          <select className={inputCls} value={draft.plan} onChange={(e) => setDraft(presets[e.target.value] ?? { ...draft, plan: e.target.value })}>
            <option value="free">Free</option>
            <option value="pro">Pro</option>
            <option value="custom">Other / custom</option>
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">Database limit (MB)
          <input type="number" min={1} className={inputCls} value={draft.db_limit_mb} onChange={(e) => setDraft({ ...draft, db_limit_mb: Number(e.target.value) || 1 })} />
        </label>
        <label className="text-sm font-medium text-slate-700">File storage limit (GB)
          <input type="number" min={1} className={inputCls} value={draft.storage_limit_gb} onChange={(e) => setDraft({ ...draft, storage_limit_gb: Number(e.target.value) || 1 })} />
        </label>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button type="button" className={btnPrimary} onClick={save}><Save size={16} /> Save</button>
        {msg && <span role="status" className="text-sm text-slate-600">{msg}</span>}
      </div>
    </Card>
  );
};

const OverviewTab: React.FC<{ o: OpsOverview; archives: ArchiveMap; onOpenSchool: (id: string) => void; reload: () => void }> = ({ o, archives, onOpenSchool, reload }) => {
  const buckets = Object.entries(o.storage.by_bucket ?? {})
    .map(([name, v]) => ({ name, bytes: v.bytes, extra: `${v.files} file${v.files === 1 ? "" : "s"}` }))
    .sort((a, b) => b.bytes - a.bytes);
  const tables = (o.health.biggest_tables ?? []).map((t) => ({ name: t.name, bytes: t.bytes, extra: `${t.rows.toLocaleString('en-US')} rows` }));
  return (
    <div className="space-y-5">
      <PlatformTiles o={o} />
      <AttentionList o={o} archives={archives} onOpenSchool={onOpenSchool} />
      <HealthCard o={o} />
      <div className="grid gap-5 lg:grid-cols-2">
        <SizeTable title="File storage by bucket" rows={buckets} />
        <SizeTable title="Biggest database tables" rows={tables} />
      </div>
      <PlanSettings key={JSON.stringify(o.platform)} platform={o.platform} onSaved={reload} />
      <p className="text-xs text-slate-500">Updated {timeAgo(o.generated_at)}. Storage per school is an estimate: files are matched by uploader or folder name.</p>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Schools tab
// ---------------------------------------------------------------------------
const SchoolRowView: React.FC<{ s: OpsSchool; archives: ArchiveMap; open: boolean; onToggle: () => void; onChanged: () => void }> = ({
  s, archives, open, onToggle, onChanged,
}) => {
  const flags = flagsFor(s, archives?.get(s.id));
  return (
    <>
      <tr className={`cursor-pointer border-t border-slate-100 align-top hover:bg-emerald-50/50 ${open ? 'bg-emerald-50/40' : ''}`} onClick={onToggle}>
        <td className="py-2.5 pr-2">
          <button type="button" className="text-left font-semibold text-slate-900 hover:underline" onClick={(e) => { e.stopPropagation(); onToggle(); }}>{s.name}</button>
          <div className="text-xs text-slate-500">{PACKAGE_LABELS[s.package] ?? s.package}{s.edition === 'ssd' ? ' (SSD)' : ''}</div>
        </td>
        <td className="py-2.5 pr-3">
          <div className="text-sm">{s.students}{s.student_limit != null ? ` / ${s.student_limit}` : ''}</div>
          <Meter used={s.students} limit={s.student_limit} label={s.student_limit == null ? 'No paid limit yet' : undefined} />
        </td>
        <td className="py-2.5 pr-3">
          <div className="text-sm">{formatBytes(s.storage_bytes)} / {s.storage_limit_gb} GB</div>
          <Meter used={s.storage_bytes} limit={s.storage_limit_gb * GB || null} />
        </td>
        <td className="py-2.5 pr-3 text-sm">{s.teachers} · {s.parents} · {s.staff}</td>
        <td className="py-2.5 pr-3 text-sm">{timeAgo(s.last_activity)}</td>
        <td className="py-2.5">{flags.length ? flags.map((f) => <FlagChip key={f.text} flag={f} />) : <span className="text-xs text-emerald-700">OK</span>}</td>
      </tr>
      {open && (
        <tr className="bg-emerald-50/40">
          <td colSpan={6} className="px-2 pb-4">
            <SchoolDetail s={s} archives={archives} onChanged={onChanged} />
          </td>
        </tr>
      )}
    </>
  );
};

const SchoolDetail: React.FC<{ s: OpsSchool; archives: ArchiveMap; onChanged: () => void }> = ({ s, archives, onChanged }) => {
  const items: [string, string][] = [
    ['Students', String(s.students)],
    ['Paid student limit', s.student_limit == null ? 'No bill yet / unlimited tier' : String(s.student_limit)],
    ['Teachers', String(s.teachers)],
    ['Parents (distinct emails)', String(s.parents)],
    ['Student-service staff', String(s.staff)],
    ['Classes', String(s.classes)],
    ['Messages (30 days)', String(s.messages_30d)],
    ['Attendance records (30 days)', String(s.attendance_30d)],
    ['Homework set (30 days)', String(s.homework_30d)],
    ['Files', `${s.storage_files} (${formatBytes(s.storage_bytes)})`],
    ['Storage allowed', `${s.storage_limit_gb} GB`],
    ['Last activity', timeAgo(s.last_activity)],
    ['Paid until', s.paid_until ?? '—'],
    ['Joined', s.created_at ? s.created_at.slice(0, 10) : '—'],
    ['Contact', s.email ?? '—'],
  ];
  return (
    <div className="grid gap-x-6 gap-y-1 rounded-xl bg-white p-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
      {items.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-2 border-b border-slate-100 py-1">
          <span className="text-slate-500">{k}</span><span className="font-medium">{v}</span>
        </div>
      ))}
      <a href="/finance" className="mt-2 text-sm font-semibold text-emerald-700 hover:underline">Change package or bill in the Finance console →</a>
      {s.edition === 'ssd' && (
        <div className="sm:col-span-2 lg:col-span-3 mt-2">
          <SsdLicencePanel s={s} onChanged={onChanged} />
        </div>
      )}
      <div className="sm:col-span-2 lg:col-span-3 mt-2">
        {archives
          ? <SchoolArchivePanel s={s} archive={archives.get(s.id)} onChanged={onChanged} />
          : <p className="text-xs text-slate-500">To archive inactive schools, run docs/owner/school_archive.sql in Supabase first.</p>}
      </div>
    </div>
  );
};

const SchoolsTab: React.FC<{
  schools: OpsSchool[]; archives: ArchiveMap; openId: string | null; setOpenId: (id: string | null) => void; onChanged: () => void;
}> = ({ schools, archives, openId, setOpenId, onChanged }) => {
  const [query, setQuery] = useState('');
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [onlyInactive, setOnlyInactive] = useState(false);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return schools
      .filter((s) => !q || `${s.name} ${s.email ?? ''}`.toLowerCase().includes(q))
      .filter((s) => !onlyProblems || flagsFor(s, archives?.get(s.id)).length > 0)
      .filter((s) => !onlyInactive || (canArchive(s) && !archives?.get(s.id)) || (archives?.get(s.id) && !archives.get(s.id)?.purged_at));
  }, [schools, archives, query, onlyProblems, onlyInactive]);

  return (
    <Card title="Usage by school" right={
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-sm text-slate-700">
          <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} /> Only problems
        </label>
        <label className="flex items-center gap-1.5 text-sm text-slate-700">
          <input type="checkbox" checked={onlyInactive} onChange={(e) => setOnlyInactive(e.target.checked)} /> Inactive 30+ days / archived
        </label>
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input aria-label="Search schools" placeholder="Search" className={`${inputCls} pl-8`} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>
    }>
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead>
            <tr className="text-xs uppercase tracking-wide text-slate-500">
              <th className="py-2">School</th><th>Students / paid</th><th>Storage / allowed</th><th>Teachers · parents · staff</th><th>Last active</th><th>Flags</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((s) => (
              <SchoolRowView key={s.id} s={s} archives={archives} open={openId === s.id} onChanged={onChanged}
                onToggle={() => setOpenId(openId === s.id ? null : s.id)} />
            ))}
            {shown.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-sm text-slate-500">No schools found.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-slate-500">Paid limit = the tier on the school's latest bill plus Extra Students. Storage allowed = the package's included storage plus Extra Storage (set both in the Finance console). Open a school with no activity for 30 days to archive it; 30 days after archiving it can be deleted for good.</p>
    </Card>
  );
};

// ---------------------------------------------------------------------------
// Team tab
// ---------------------------------------------------------------------------
const TeamTab: React.FC = () => {
  const [team, setTeam] = useState<TeamMember[] | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'finance' | 'owner'>('finance');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const run = useCallback(async (fn: () => Promise<TeamMember[]>, okText?: string) => {
    try {
      setTeam(await fn());
      setMsg(okText ? { ok: true, text: okText } : null);
      return true;
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Something went wrong.' });
      return false;
    }
  }, []);

  useEffect(() => { run(opsApi.teamList); }, [run]);

  const add = async () => {
    if (await run(() => opsApi.teamAdd(email, role), `${email} added as ${role}.`)) setEmail('');
  };

  return (
    <div className="space-y-5">
      {msg && <p role="status" className={`rounded-lg px-4 py-2 text-sm ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>{msg.text}</p>}
      <Card title="Who can use the consoles">
        {!team ? <p className="text-sm text-slate-500">Loading…</p> : (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-slate-500"><th className="py-1">Login</th><th>Access</th><th>Last sign-in</th><th /></tr></thead>
            <tbody>
              {team.map((m) => (
                <tr key={m.user_id} className="border-t border-slate-100">
                  <td className="py-2">{m.email ?? m.user_id}{m.is_me && <span className="ml-1 text-xs text-slate-500">(you)</span>}</td>
                  <td>{m.role === 'owner' ? 'Owner: both consoles' : 'Finance console only'}</td>
                  <td>{timeAgo(m.last_sign_in_at)}</td>
                  <td className="text-right">
                    {!m.is_me && (
                      <button type="button" aria-label={`Remove ${m.email ?? 'login'}`} className="text-slate-400 hover:text-red-600"
                        onClick={() => { if (window.confirm(`Remove ${m.email ?? 'this login'} from the consoles?`)) run(() => opsApi.teamRemove(m.user_id), 'Removed.'); }}>
                        <Trash2 size={16} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Card title="Add a person">
        <ol className="mb-3 list-decimal space-y-1 pl-5 text-sm text-slate-600">
          <li>In Supabase, go to Authentication → Users → Add user → Create new user, and tick Auto Confirm User.</li>
          <li>Type that email here, choose the access, and click Add.</li>
        </ol>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-medium text-slate-700">Email
            <input type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="text-sm font-medium text-slate-700">Access
            <select className={inputCls} value={role} onChange={(e) => setRole(e.target.value as 'finance' | 'owner')}>
              <option value="finance">Finance console only</option>
              <option value="owner">Owner: both consoles</option>
            </select>
          </label>
          <button type="button" className={btnPrimary} disabled={!email.trim()} onClick={add}><UserPlus size={16} /> Add</button>
        </div>
      </Card>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
const useOpsData = () => {
  const [data, setData] = useState<OpsOverview | null>(null);
  const [archives, setArchives] = useState<ArchiveMap>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      // The archive list is optional: if it fails, the rest of the page still loads.
      const [overview, list] = await Promise.all([opsApi.overview(), opsApi.archiveList().catch(() => null)]);
      setData(overview);
      setArchives(list ? new Map(list.map((a) => [a.school_id, a])) : null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load.');
    } finally {
      setLoading(false);
    }
  }, []);
  return { data, archives, error, loading, load };
};

const Header: React.FC<{ email: string | null; tab: Tab; setTab: (t: Tab) => void; loading: boolean; onRefresh: () => void; onSignOut: () => void }> = ({
  email, tab, setTab, loading, onRefresh, onSignOut,
}) => {
  const tabs: [Tab, string, React.ReactNode][] = [
    ['overview', 'Overview', <Activity key="o" size={16} />],
    ['schools', 'Schools', <Users key="s" size={16} />],
    ['logins', 'Logins', <LogIn key="l" size={16} />],
    ['team', 'Team', <ShieldCheck key="t" size={16} />],
  ];
  return (
    <header className="sticky top-0 z-10 border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-3">
        <img src={logoIem} alt="" className="h-9 w-9 object-contain" />
        <div className="mr-auto">
          <div className="flex items-center gap-1.5 font-bold"><ShieldCheck size={16} className="text-emerald-600" /> IEM Owner console</div>
          <div className="text-xs text-slate-500">{email}</div>
        </div>
        <nav className="flex gap-1 rounded-lg bg-slate-100 p-1">
          {tabs.map(([key, label, icon]) => (
            <button key={key} type="button" onClick={() => setTab(key)} className={`${btn} ${tab === key ? 'bg-white shadow-sm' : 'text-slate-600'}`}>{icon} {label}</button>
          ))}
        </nav>
        <a href="/finance" className={btnGhost}><CircleDollarSign size={16} /> Finance console</a>
        <button type="button" className={btnGhost} onClick={onRefresh} disabled={loading} aria-label="Refresh"><RefreshCw size={16} className={loading ? 'animate-spin' : ''} /></button>
        <button type="button" className={btnGhost} onClick={onSignOut}><LogOut size={16} /> Sign out</button>
      </div>
    </header>
  );
};

const OwnerConsole: React.FC = () => {
  const ops = useOpsData();
  const session = useConsoleSession(OWNER_CONSOLE, ops.load);
  const [tab, setTab] = useState<Tab>('overview');
  const [openId, setOpenId] = useState<string | null>(null);

  if (session.phase === 'checking') return <ConsoleLoading />;
  if (session.phase === 'login') return <ConsoleLogin kind={OWNER_CONSOLE} notice={session.notice} onDone={session.start} />;

  const openSchool = (id: string) => { setOpenId(id); setTab('schools'); };

  return (
    <div className="min-h-screen bg-slate-100 font-['Segoe_UI',sans-serif] text-slate-900">
      <Header email={session.email} tab={tab} setTab={setTab} loading={ops.loading} onRefresh={ops.load} onSignOut={session.signOut} />
      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6">
        {ops.error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{ops.error}</p>}
        {!ops.data && !ops.error && tab !== 'team' && <p className="text-sm text-slate-500">Loading…</p>}
        {tab === 'overview' && ops.data && <OverviewTab o={ops.data} archives={ops.archives} onOpenSchool={openSchool} reload={ops.load} />}
        {tab === 'schools' && ops.data && (
          <SchoolsTab schools={ops.data.schools} archives={ops.archives} openId={openId} setOpenId={setOpenId} onChanged={ops.load} />
        )}
        {tab === 'logins' && ops.data && <LoginsTab schools={ops.data.schools} />}
        {tab === 'team' && <TeamTab />}
      </main>
    </div>
  );
};

export default OwnerConsole;

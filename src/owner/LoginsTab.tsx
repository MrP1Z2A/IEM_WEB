import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { opsApi, LOGIN_KIND_LABELS, type LoginKind, type LoginLog, type OpsSchool } from './opsApi';
import { btnGhost, inputCls } from './consoleShared';

const PERIODS: [string, string, number][] = [
  ['today', 'Today', 0],
  ['7', 'Last 7 days', 7],
  ['30', 'Last 30 days', 30],
  ['90', 'Last 90 days', 90],
  ['180', 'Last 180 days', 180],
];

const KIND_FILTERS: [string, string][] = [
  ['', 'Everyone'],
  ['student', 'Students'],
  ['parent', 'Parents'],
  ['teacher', 'Teachers'],
  ['student_service', 'Student service'],
  ['admin', 'School admins / owners / staff'],
];

const KIND_COLORS: Record<LoginKind, string> = {
  student: 'bg-sky-100 text-sky-800',
  parent: 'bg-violet-100 text-violet-800',
  teacher: 'bg-emerald-100 text-emerald-800',
  student_service: 'bg-teal-100 text-teal-800',
  owner: 'bg-amber-100 text-amber-800',
  admin: 'bg-amber-100 text-amber-800',
  staff: 'bg-orange-100 text-orange-800',
};

/** Start of the chosen period (today = since midnight, local time). */
const periodStart = (key: string): Date => {
  const d = new Date();
  const days = PERIODS.find(([k]) => k === key)?.[2] ?? 7;
  if (days === 0) d.setHours(0, 0, 0, 0);
  else d.setDate(d.getDate() - days);
  return d;
};

const stamp = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const KindChip: React.FC<{ kind: LoginKind }> = ({ kind }) => (
  <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${KIND_COLORS[kind] ?? 'bg-slate-100 text-slate-700'}`}>
    {LOGIN_KIND_LABELS[kind] ?? kind}
  </span>
);

const Count: React.FC<{ label: string; value: number; active?: boolean; onClick?: () => void }> = ({ label, value, active, onClick }) => (
  <button type="button" onClick={onClick}
    className={`rounded-2xl border bg-white p-4 text-left shadow-sm transition ${active ? 'border-emerald-500 ring-2 ring-emerald-200' : 'border-slate-200 hover:border-slate-300'}`}>
    <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
    <div className="mt-1 text-xl font-bold">{value.toLocaleString()}</div>
  </button>
);

const useLoginLog = (period: string, school: string, kind: string) => {
  const [log, setLog] = useState<LoginLog | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setLog(await opsApi.loginLog({ from: periodStart(period), to: new Date(Date.now() + 60_000), school: school || null, kind: kind || null }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the logins.');
    } finally {
      setLoading(false);
    }
  }, [period, school, kind]);

  useEffect(() => { load(); }, [load]);
  return { log, error, loading, load };
};

interface FilterProps {
  period: string; setPeriod: (v: string) => void;
  school: string; setSchool: (v: string) => void;
  kind: string; setKind: (v: string) => void;
  schools: OpsSchool[]; loading: boolean; onRefresh: () => void;
}

const Filters: React.FC<FilterProps> = ({ period, setPeriod, school, setSchool, kind, setKind, schools, loading, onRefresh }) => {
  const sortedSchools = [...schools].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium text-slate-700">When
          <select aria-label="When" className={inputCls} value={period} onChange={(e) => setPeriod(e.target.value)}>
            {PERIODS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">School
          <select aria-label="School" className={inputCls} value={school} onChange={(e) => setSchool(e.target.value)}>
            <option value="">All schools</option>
            {sortedSchools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">Who
          <select aria-label="Who" className={inputCls} value={kind} onChange={(e) => setKind(e.target.value)}>
            {KIND_FILTERS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </label>
        <button type="button" className={btnGhost} onClick={onRefresh} disabled={loading} aria-label="Refresh logins">
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>
    </section>
  );
};

const COUNT_TILES: [string, string, (k: LoginLog['by_kind']) => number][] = [
  ['student', 'Students', (k) => k.student ?? 0],
  ['parent', 'Parents', (k) => k.parent ?? 0],
  ['teacher', 'Teachers', (k) => k.teacher ?? 0],
  ['student_service', 'Student service', (k) => k.student_service ?? 0],
  ['admin', 'School admins', (k) => (k.owner ?? 0) + (k.admin ?? 0) + (k.staff ?? 0)],
];

const Counts: React.FC<{ log: LoginLog; kind: string; setKind: (v: string) => void }> = ({ log, kind, setKind }) => (
  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
    <Count label="All logins" value={log.total} active={!kind} onClick={() => setKind('')} />
    <Count label="Different people" value={log.people} />
    {COUNT_TILES.map(([k, label, value]) => (
      <Count key={k} label={label} value={value(log.by_kind ?? {})} active={kind === k} onClick={() => setKind(k)} />
    ))}
  </div>
);

const EventsTable: React.FC<{ log: LoginLog }> = ({ log }) => (
  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <h2 className="mb-3 text-base font-bold text-slate-900">Logins, newest first</h2>
    {log.events.length === 0 ? <p className="text-sm text-slate-500">No logins in this period.</p> : (
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-slate-500"><th className="py-1 pr-3">Date and time</th><th className="pr-3">Who</th><th className="pr-3">Name</th><th>School</th></tr>
          </thead>
          <tbody>
            {log.events.map((e, i) => (
              <tr key={`${e.at}-${i}`} className="border-t border-slate-100">
                <td className="whitespace-nowrap py-2 pr-3 tabular-nums">{stamp(e.at)}</td>
                <td className="pr-3"><KindChip kind={e.kind} /></td>
                <td className="pr-3">{e.name || '—'}</td>
                <td>{e.school}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {log.total > log.events.length && (
          <p className="mt-3 text-xs text-slate-500">Showing the newest {log.events.length.toLocaleString()} of {log.total.toLocaleString()}. Pick a school or a shorter period to see the rest.</p>
        )}
      </div>
    )}
  </section>
);

const SchoolList: React.FC<{ log: LoginLog; school: string; setSchool: (v: string) => void }> = ({ log, school, setSchool }) => (
  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <h2 className="mb-3 text-base font-bold text-slate-900">Logins per school</h2>
    {log.by_school.length === 0 ? <p className="text-sm text-slate-500">None.</p> : (
      <ul className="space-y-1 text-sm">
        {log.by_school.map((s) => {
          const id = s.school_id ?? '';
          return (
            <li key={id || s.school}>
              <button type="button" className={`flex w-full justify-between rounded-lg px-2 py-1 text-left hover:bg-slate-50 ${school === id ? 'bg-emerald-50 font-semibold' : ''}`}
                onClick={() => setSchool(school === id ? '' : id)}>
                <span className="truncate pr-2">{s.school}</span><span className="tabular-nums">{s.logins.toLocaleString()}</span>
              </button>
            </li>
          );
        })}
      </ul>
    )}
    <p className="mt-4 text-xs text-slate-500">Counts real logins and opening an app with a saved login (at most once every 30 minutes per person). Kept for 180 days.</p>
  </section>
);

const LoginsTab: React.FC<{ schools: OpsSchool[] }> = ({ schools }) => {
  const [period, setPeriod] = useState('7');
  const [school, setSchool] = useState('');
  const [kind, setKind] = useState('');
  const { log, error, loading, load } = useLoginLog(period, school, kind);

  return (
    <div className="space-y-5">
      <Filters period={period} setPeriod={setPeriod} school={school} setSchool={setSchool} kind={kind} setKind={setKind}
        schools={schools} loading={loading} onRefresh={load} />
      {error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {!log && !error && <p className="text-sm text-slate-500">Loading…</p>}
      {log && (
        <>
          <Counts log={log} kind={kind} setKind={setKind} />
          <div className="grid gap-5 lg:grid-cols-[1fr_18rem]">
            <EventsTable log={log} />
            <SchoolList log={log} school={school} setSchool={setSchool} />
          </div>
        </>
      )}
    </div>
  );
};

export default LoginsTab;

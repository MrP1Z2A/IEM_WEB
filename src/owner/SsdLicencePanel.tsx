import React, { useCallback, useEffect, useState } from 'react';
import { CalendarPlus, Copy, HardDrive, Unlink } from 'lucide-react';
import { ssdApi, timeAgo, type OpsSchool, type SsdStatus } from './opsApi';
import { btnGhost, btnPrimary, inputCls } from './consoleShared';

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '—');

/** Offline (SSD) schools: add paid months, show the backup code, see linked PCs. */
const SsdLicencePanel: React.FC<{ s: OpsSchool; onChanged: () => void }> = ({ s, onChanged }) => {
  const [st, setSt] = useState<SsdStatus | null>(null);
  const [months, setMonths] = useState(1);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const run = useCallback(async (work: () => Promise<SsdStatus>, done?: (r: SsdStatus) => string) => {
    setBusy(true);
    try {
      const r = await work();
      setSt(r);
      setMsg(done ? done(r) : '');
      return r;
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Something went wrong.');
      return null;
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { run(() => ssdApi.status(s.id)); }, [s.id, run]);

  const add = async () => {
    if (!window.confirm(`Add ${months} month${months > 1 ? 's' : ''} to ${s.name}?`)) return;
    const r = await run(() => ssdApi.addMonths(s.id, months), (x) => `Paid until ${day(x.paid_until)}. The school's PC picks this up next time it has internet, or give them the new code.`);
    if (r) onChanged();
  };
  const unlink = (id: string, name: string | null) => {
    if (!window.confirm(`Unlink ${name || 'this PC'}? It can no longer pick up new months online (it keeps working until its paid date runs out).`)) return;
    run(() => ssdApi.unlink(id), () => 'PC unlinked.');
  };
  const copy = async (code: string) => {
    try { await navigator.clipboard.writeText(code); setMsg('Code copied.'); } catch { setMsg('Select the code and copy it.'); }
  };

  const active = st?.devices.filter((d) => !d.revoked_at) ?? [];
  const old = st?.devices.filter((d) => d.revoked_at) ?? [];

  return (
    <section className="rounded-xl border border-teal-200 bg-teal-50/60 p-4" aria-label="SSD licence">
      <h4 className="flex items-center gap-2 font-semibold text-teal-900"><HardDrive size={16} /> Offline (SSD) licence</h4>
      {!st && !msg && <p className="mt-2 text-sm text-slate-500">Loading…</p>}
      {st && (
        <>
          <div className="mt-2 grid gap-3 sm:grid-cols-3">
            <div>
              <div className="text-xs text-slate-500">Paid until</div>
              <div className="text-lg font-semibold">{day(st.paid_until)}</div>
              <div className="text-xs text-slate-500">{st.state}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Code (if the PC has no internet)</div>
              {st.code
                ? <div className="flex items-center gap-2"><code className="select-all rounded bg-white px-2 py-1 text-base font-semibold tracking-wider">{st.code}</code>
                    <button type="button" className={btnGhost} onClick={() => copy(st.code!)} aria-label="Copy code"><Copy size={14} /></button></div>
                : <div className="text-sm text-slate-500">Add months first</div>}
              <div className="text-xs text-slate-500">They type it in the IEM app (red/amber bar, or menu IEM → Licence).</div>
            </div>
            <div>
              <label className="text-xs text-slate-500" htmlFor={`ssd-months-${s.id}`}>Add months</label>
              <div className="flex gap-2">
                <select id={`ssd-months-${s.id}`} className={inputCls} value={months} onChange={(e) => setMonths(Number(e.target.value))} disabled={busy}>
                  {[1, 2, 3, 6, 12].map((n) => <option key={n} value={n}>+{n} month{n > 1 ? 's' : ''}</option>)}
                </select>
                <button type="button" className={btnPrimary} onClick={add} disabled={busy}><CalendarPlus size={16} /> Add</button>
              </div>
              <div className="text-xs text-slate-500">Record the money in the Finance console as usual.</div>
            </div>
          </div>
          <div className="mt-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Linked PCs</div>
            {active.length === 0 && <p className="text-sm text-slate-500">None yet. The school links a PC the first time the IEM app starts (needs internet and the IEM USB).</p>}
            <ul className="divide-y divide-teal-100">
              {active.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm">
                  <span><b>{d.computer || 'PC'}</b> <span className="text-slate-500">({d.platform || '?'}, app {d.app_version || '?'}{d.dongle_id ? `, USB ${d.dongle_id.slice(0, 8)}` : ''})</span></span>
                  <span className="text-slate-600">last online {timeAgo(d.last_seen_at)} · linked {day(d.linked_at)}</span>
                  <button type="button" className={btnGhost} onClick={() => unlink(d.id, d.computer)} disabled={busy}><Unlink size={14} /> Unlink</button>
                </li>
              ))}
            </ul>
            {old.length > 0 && <p className="text-xs text-slate-500">{old.length} unlinked PC/USB record{old.length > 1 ? 's' : ''} kept for history.</p>}
          </div>
        </>
      )}
      {msg && <p role="status" className="mt-2 text-sm text-teal-900">{msg}</p>}
    </section>
  );
};

export default SsdLicencePanel;

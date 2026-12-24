import React, { useState } from 'react';
import { Archive, RotateCcw, Trash2 } from 'lucide-react';
import { canArchive, INACTIVE_DAYS, opsApi, timeAgo, type OpsSchool, type SchoolArchive } from './opsApi';
import { btnGhost, inputCls } from './consoleShared';

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '—');

const btnAmber = 'inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-sm font-semibold text-white hover:bg-amber-600 disabled:opacity-50';
const btnRed = 'inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50';

interface Props {
  s: OpsSchool;
  archive: SchoolArchive | undefined;
  onChanged: () => void;
}

const DeleteForGood: React.FC<Props & { archive: SchoolArchive; onCancel: () => void }> = ({ s, onChanged, onCancel }) => {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const matches = typed.trim().toLowerCase() === s.name.trim().toLowerCase();

  const run = async () => {
    setBusy(true);
    setMsg('Deleting the school’s data…');
    try {
      await opsApi.purge(s.id, typed);
      setMsg('Data deleted. Removing the school’s files…');
      const left = await opsApi.removePurgedFiles(s.id, (done, total) => setMsg(`Removing files… ${done} of ${total}`));
      setMsg(left ? `Done, but ${left} file(s) could not be removed yet. Use “Remove files” to try again.` : 'Done.');
      onChanged();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Something went wrong.');
      setBusy(false);
      onChanged();   // show the real state (e.g. data deleted but files left)
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-4">
      <p className="font-semibold text-red-800">Delete {s.name} for good?</p>
      <ul className="my-2 list-disc space-y-1 pl-5 text-red-900">
        <li><b>Deleted:</b> students, teachers, staff, parents, classes, attendance, grades, report cards, homework, messages, notices, their logins and files.</li>
        <li><b>Kept:</b> fee payments (with student names), receipts, cash records, and your bills and payments in the Finance console.</li>
        <li>This cannot be undone.</li>
      </ul>
      <label className="block text-sm font-medium text-red-900">Type the school name to confirm
        <input aria-label="School name" className={inputCls} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={s.name} disabled={busy} />
      </label>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className={btnRed} disabled={!matches || busy} onClick={run}><Trash2 size={16} /> Delete for good</button>
        <button type="button" className={btnGhost} disabled={busy} onClick={onCancel}>Cancel</button>
        {msg && <span role="status" className="text-sm text-red-900">{msg}</span>}
      </div>
    </div>
  );
};

/** Runs one owner action and keeps its status message. */
const useAction = (onChanged: () => void) => {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setMsg('');
    try {
      await fn();
      setMsg(done);
      onChanged();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };
  const status = msg ? <p role="status" className="mt-2 text-sm text-slate-700">{msg}</p> : null;
  return { busy, act, status };
};

const DeletedView: React.FC<Props & { archive: SchoolArchive }> = ({ s, archive, onChanged }) => {
  const { busy, act, status } = useAction(onChanged);
  const c = archive.purge_counts ?? {};
  return (
    <div className="rounded-xl bg-slate-100 p-4 text-sm">
      <p className="font-semibold text-slate-800">Deleted for good on {day(archive.purged_at)}.</p>
      <p className="text-slate-600">
        Removed {c.students ?? 0} students, {c.teachers ?? 0} teachers and {c.logins_deleted ?? 0} logins. Kept {c.student_payments_kept ?? 0} fee payments and all receipts and cash records.
      </p>
      {archive.files_left > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-amber-800">{archive.files_left} file(s) still to remove from storage.</span>
          <button type="button" className={btnGhost} disabled={busy}
            onClick={() => act(() => opsApi.removePurgedFiles(s.id), 'Files removed.')}>
            <Trash2 size={16} /> Remove files
          </button>
        </div>
      )}
      {status}
    </div>
  );
};

const ArchivedView: React.FC<Props & { archive: SchoolArchive }> = ({ s, archive, onChanged }) => {
  const { busy, act, status } = useAction(onChanged);
  const [confirming, setConfirming] = useState(false);
  const ready = Date.now() >= new Date(archive.delete_from).getTime();
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
      <p className="font-semibold text-amber-900">Archived on {day(archive.archived_at)}: nobody can log in, all data is kept.</p>
      <p className="text-amber-900">
        {ready ? 'It can now be deleted for good.' : `It can be deleted for good from ${day(archive.delete_from)}.`} Restore it any time before that.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className={btnGhost} disabled={busy}
          onClick={() => act(() => opsApi.restore(s.id), `${s.name} is restored and works again.`)}>
          <RotateCcw size={16} /> Restore
        </button>
        <button type="button" className={btnRed} disabled={busy || !ready || confirming} onClick={() => setConfirming(true)}
          title={ready ? undefined : `Available from ${day(archive.delete_from)}`}>
          <Trash2 size={16} /> Delete for good
        </button>
      </div>
      {confirming && <DeleteForGood s={s} archive={archive} onChanged={onChanged} onCancel={() => setConfirming(false)} />}
      {status}
    </div>
  );
};

const ActiveView: React.FC<Props> = ({ s, onChanged }) => {
  const { busy, act, status } = useAction(onChanged);
  if (!canArchive(s)) {
    return (
      <p className="text-xs text-slate-500">
        Archive is only for schools with no activity for {INACTIVE_DAYS} days (this one was last active {timeAgo(s.last_activity)}).
      </p>
    );
  }
  const since = s.last_activity ? day(s.last_activity) : 'it joined';
  const archiveNow = () => {
    if (window.confirm(`Archive ${s.name}? Everyone at this school is signed out and cannot log in until you restore it.`)) {
      void act(() => opsApi.archive(s.id), `${s.name} is archived.`);
    }
  };
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
      <p className="text-amber-900">No activity since {since}. Archiving locks the school: nobody can log in, but nothing is deleted and you can restore it. After {INACTIVE_DAYS} more days you can delete it for good.</p>
      <button type="button" className={`${btnAmber} mt-2`} disabled={busy} onClick={archiveNow}>
        <Archive size={16} /> Archive school
      </button>
      {status}
    </div>
  );
};

/** Archive / restore / delete-for-good controls for one school. */
const SchoolArchivePanel: React.FC<Props> = ({ s, archive, onChanged }) => {
  if (archive?.purged_at) return <DeletedView s={s} archive={archive} onChanged={onChanged} />;
  if (archive) return <ArchivedView s={s} archive={archive} onChanged={onChanged} />;
  return <ActiveView s={s} archive={archive} onChanged={onChanged} />;
};

export default SchoolArchivePanel;

import React from 'react';
import { Student } from '../types';
import { adminResetPortalPassword, getIssuedPassword, PortalPersonKind } from '../../shared/auth/portalLogin';

type Action = 'view' | 'reset';

interface Props {
  student: Student;
  verifyAdminPassword: (password: string) => Promise<boolean>;
}

/**
 * The student's login password, behind the admin password.
 * View: the password the school handed out (hidden once the student chose
 * their own, because that one is stored scrambled).
 * Reset: gives the student a new password the admin can hand out.
 */
const StudentPasswordBox: React.FC<Props> = ({ student, verifyAdminPassword }) => {
  const [revealed, setRevealed] = React.useState<string | null>(null);
  const [action, setAction] = React.useState<Action | null>(null);
  const [input, setInput] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const studentId = String((student as any)?.id || '');
  // The same box is shown for students, teachers and student-service staff.
  const role = String((student as any)?.role || 'student');
  const kind: PortalPersonKind = role === 'teacher' ? 'teacher' : role === 'student_service' ? 'student_service' : 'student';
  const who = kind === 'teacher' ? 'teacher' : kind === 'student_service' ? 'staff member' : 'student';

  const close = () => {
    if (busy) return;
    setAction(null);
    setInput('');
    setError(null);
  };

  const askReset = () => {
    if (!window.confirm(`Give this ${who} a new password? Their current password will stop working.`)) return;
    setAction('reset');
  };

  const loadPassword = async (current: Action) => {
    if (current === 'reset') return adminResetPortalPassword(kind, studentId);
    const result = await getIssuedPassword(kind, studentId, (student as any)?.temp_password);
    if (result.issuedPassword) return result.issuedPassword;
    return result.hasPassword
      ? `Changed by the ${who} (hidden). Use Reset to give a new one.`
      : 'No password set. Use Reset to give one.';
  };

  const submit = async () => {
    if (!action) return;
    if (!input.trim()) {
      setError('Admin password is required.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (!(await verifyAdminPassword(input))) {
        setError('Invalid admin password.');
        return;
      }
      setRevealed(await loadPassword(action));
      setAction(null);
      setInput('');
    } catch (err: any) {
      setError(err?.message || 'Could not load the password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="bg-slate-50 dark:bg-slate-800 rounded-2xl p-4 border border-slate-100 dark:border-slate-700">
        <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-2">temp_password</p>
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-semibold break-words">{revealed ?? '••••••••••'}</p>
          <div className="flex shrink-0 gap-2">
            {revealed === null && (
              <button
                type="button" onClick={() => setAction('view')}
                className="px-3 py-1.5 rounded-lg bg-brand-500 text-white text-[10px] font-black uppercase tracking-widest"
              >
                View
              </button>
            )}
            <button
              type="button" onClick={askReset}
              className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 text-[10px] font-black uppercase tracking-widest"
            >
              Reset
            </button>
          </div>
        </div>
      </div>

      {action && (
        <div className="fixed inset-0 z-[225] bg-slate-950/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-2xl p-6 space-y-5">
            <h3 className="text-lg font-black tracking-tight">Admin Verification</h3>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {action === 'reset'
                ? `Enter the admin password to give this ${who} a new password.`
                : `Enter the admin password to view the ${who}'s password.`}
            </p>
            <input
              aria-label="Admin password"
              type="password"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void submit(); }}
              autoComplete="new-password"
              name="temp-password-auth"
              className="w-full bg-slate-50 dark:bg-slate-800 p-3 rounded-xl border border-slate-200 dark:border-slate-700 outline-none"
              placeholder="Admin password"
            />
            {error && <p className="text-xs font-bold text-rose-500">{error}</p>}
            <div className="flex justify-end gap-3">
              <button
                type="button" onClick={close}
                className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs uppercase tracking-widest"
              >
                Cancel
              </button>
              <button
                type="button" onClick={() => void submit()} disabled={busy}
                className={`px-4 py-2.5 rounded-xl text-white font-bold text-xs uppercase tracking-widest ${busy ? 'bg-brand-300 cursor-not-allowed' : 'bg-brand-500'}`}
              >
                {busy ? 'Verifying...' : action === 'reset' ? 'Reset password' : 'Unlock'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default StudentPasswordBox;

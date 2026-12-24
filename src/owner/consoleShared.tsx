import React, { useCallback, useEffect, useState } from 'react';
import logoIem from '../sms/src/LOGO_IEM.png';
import { ownerApi, type PlatformRole } from './ownerApi';

export const inputCls = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-200';
export const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold transition disabled:opacity-50';
export const btnPrimary = `${btn} bg-emerald-600 text-white hover:bg-emerald-700`;
export const btnGhost = `${btn} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`;

export interface ConsoleKind {
  title: string;            // "Finance console"
  subtitle: string;         // shown under the title on the login page
  allowed: (role: PlatformRole) => boolean;
  denied: string;           // message when the login has no access
}

export const ConsoleLogin: React.FC<{ kind: ConsoleKind; onDone: () => void; notice?: string }> = ({ kind, onDone, notice }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(notice || '');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await ownerApi.signIn(email, password);
      if (!kind.allowed(await ownerApi.platformRole())) {
        await ownerApi.signOut();
        setError(kind.denied);
        return;
      }
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-900 p-4 font-['Segoe_UI',sans-serif]">
      <form onSubmit={submit} className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-xl">
        <img src={logoIem} alt="IEM" className="mx-auto mb-3 h-14 w-14 object-contain" />
        <h1 className="text-center text-xl font-bold text-slate-900">{kind.title}</h1>
        <p className="mb-6 text-center text-sm text-slate-500">{kind.subtitle}</p>
        <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="owner-email">Email</label>
        <input id="owner-email" type="email" required autoComplete="username" className={`${inputCls} mb-3`} value={email} onChange={(e) => setEmail(e.target.value)} />
        <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="owner-password">Password</label>
        <input id="owner-password" type="password" required autoComplete="current-password" className={`${inputCls} mb-4`} value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <button type="submit" disabled={busy} className={`${btnPrimary} w-full`}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
};

/** Who is signed in, and whether they may use this console. */
export const useConsoleSession = (kind: ConsoleKind, onReady: () => void) => {
  const [phase, setPhase] = useState<'checking' | 'login' | 'ready'>('checking');
  const [notice, setNotice] = useState('');
  const [email, setEmail] = useState<string | null>(null);
  const [role, setRole] = useState<PlatformRole>(null);

  const start = useCallback(async () => {
    const who = await ownerApi.currentEmail();
    const r = who ? await ownerApi.platformRole() : null;
    if (who && kind.allowed(r)) {
      setEmail(who);
      setRole(r);
      setNotice('');
      setPhase('ready');
      onReady();
      return;
    }
    if (who) setNotice(kind.denied);
    setPhase('login');
  }, [kind, onReady]);

  useEffect(() => { document.title = `IEM ${kind.title}`; start(); }, [kind.title, start]);

  const signOut = async () => { await ownerApi.signOut(); setEmail(null); setRole(null); setPhase('login'); };
  return { phase, notice, email, role, start, signOut };
};

export const ConsoleLoading: React.FC = () => (
  <div className="flex min-h-screen items-center justify-center bg-slate-900 text-slate-300">Loading…</div>
);

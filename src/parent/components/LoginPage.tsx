
import React, { useState } from 'react';
import { Mail, ShieldCheck, AlertCircle, Info, KeyRound } from 'lucide-react';
import { findStudentsByParentEmail } from '../../shared/auth/portalLogin';
import { PARENT_EMAIL_CODE_ENABLED, sendParentCode, verifyParentCode } from '../../shared/auth/parentCode';
import logoIem from '../../sms/src/LOGO_IEM.png';
import {
  buildParentMessagingId,
  findParentMessagingUserByEmail,
  getFallbackParentName,
  normalizeParentMessagingEmail,
} from '../../shared/messaging/parentMessaging';

interface LoginPageProps {
  onLogin: (parentData: {
    email: string;
    parentId: string;
    parentName: string;
    studentIds: string[];
    studentNames: string[];
    schoolId: string;
  }) => void;
  onBackToHubs?: () => void;
}

const LoginPage: React.FC<LoginPageProps> = ({ onLogin, onBackToHubs }) => {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Email-code sign-in (only when VITE_PARENT_EMAIL_CODE=true).
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const resetCodeStep = () => {
    setCodeSentTo(null);
    setCode('');
    setNotice(null);
    setError(null);
  };

  const requestCode = async (normalizedEmail: string) => {
    await sendParentCode(normalizedEmail);
    setCodeSentTo(normalizedEmail);
    setCode('');
    setNotice(`We emailed a sign-in code to ${normalizedEmail}. It can take a minute to arrive; check spam too.`);
  };

  const handleResend = async () => {
    if (!codeSentTo || loading) return;
    setLoading(true);
    setError(null);
    try {
      await requestCode(codeSentTo);
    } catch (err: any) {
      setError(err.message || 'Could not send a new code.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;

    setLoading(true);
    setError(null);

    try {
      const normalizedEmail = normalizeParentMessagingEmail(email);

      if (PARENT_EMAIL_CODE_ENABLED) {
        if (!codeSentTo) {
          // Step 1: send the code, then wait for the parent to type it.
          await requestCode(normalizedEmail);
          setLoading(false);
          return;
        }
        // Step 2: the code proves the parent owns this inbox.
        await verifyParentCode(codeSentTo, code);
      }

      const data = await findStudentsByParentEmail(normalizedEmail);

      if (data && data.length > 0) {
        const schoolId = data[0].school_id || '';
        const parentUser = schoolId
          ? findParentMessagingUserByEmail(schoolId, data, normalizedEmail)
          : null;

        setLoading(false);
        onLogin({
          email: normalizedEmail,
          parentId: parentUser?.id || buildParentMessagingId(schoolId, normalizedEmail),
          parentName: parentUser?.name || getFallbackParentName(normalizedEmail),
          studentIds: data.map(s => s.id),
          studentNames: data.map(s => s.name),
          schoolId,
        });
      } else {
        setLoading(false);
        setError('No student records found linked to this email address.');
      }
    } catch (err: any) {
      setLoading(false);
      setError(err.message || 'An error occurred during verification.');
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4 relative overflow-hidden font-inter">
      <div className="absolute top-[-10%] left-[-5%] w-64 h-64 bg-emerald-500/10 rounded-full blur-3xl"></div>
      <div className="absolute bottom-[-10%] right-[-5%] w-96 h-96 bg-emerald-500/5 rounded-full blur-3xl"></div>

      <div className="max-w-md w-full z-10 animate-scaleIn">
        <div className="text-center mb-10">
          <div className="inline-flex items-center justify-center w-24 h-24 bg-white rounded-[32px] p-2 shadow-2xl mb-6 transform hover:rotate-3 transition-transform overflow-hidden">
            <img src={logoIem} alt="IEM Logo" className="w-full h-full object-contain" />
          </div>
          <h1 className="text-4xl font-black text-slate-900 tracking-tighter">IEM Parent Portal</h1>
          <p className="text-slate-500 mt-2 font-medium">Your child's academic journey, simplified.</p>
        </div>

        <div className="bg-white p-10 rounded-[2.5rem] shadow-2xl shadow-slate-200 border border-slate-100">
          <div className="mb-8 text-center sm:text-left">
            <h2 className="text-2xl font-bold text-slate-800">Parental Sign In</h2>
            <p className="text-sm text-slate-400 mt-1">Access secure student monitoring</p>
          </div>

          {error && (
            <div className="mb-6 p-4 bg-red-50 border border-red-100 rounded-2xl flex items-center gap-3 text-red-600 animate-fadeIn">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <p className="text-xs font-bold">{error}</p>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="space-y-2">
              <label htmlFor="parentEmailInput" className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Registered Parent Email</label>
              <div className="relative group">
                <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                  <Mail className="h-5 w-5 text-slate-400 group-focus-within:text-emerald-500 transition-colors" />
                </div>
                <input
                  id="parentEmailInput"
                  type="email"
                  required
                  value={email}
                  readOnly={Boolean(codeSentTo)}
                  onChange={(e) => setEmail(e.target.value)}
                  className="block w-full pl-12 pr-4 py-4 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 focus:bg-white transition-all placeholder:text-slate-300"
                  placeholder="parent@example.com"
                />
              </div>
            </div>

            {codeSentTo && (
              <div className="space-y-2">
                <label htmlFor="parentCodeInput" className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Sign-in code</label>
                <div className="relative group">
                  <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                    <KeyRound className="h-5 w-5 text-slate-400 group-focus-within:text-emerald-500 transition-colors" />
                  </div>
                  <input
                    id="parentCodeInput"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    required
                    autoFocus
                    maxLength={10}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ''))}
                    className="block w-full pl-12 pr-4 py-4 bg-slate-50 border border-slate-200 rounded-2xl text-lg tracking-[0.4em] font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 focus:bg-white transition-all placeholder:text-slate-300"
                    placeholder="123456"
                  />
                </div>
                <div className="flex justify-between text-[11px] font-bold">
                  <button type="button" onClick={resetCodeStep} className="text-slate-500 hover:text-emerald-700">Use a different email</button>
                  <button type="button" onClick={handleResend} disabled={loading} className="text-emerald-700 hover:underline disabled:opacity-50">Send a new code</button>
                </div>
              </div>
            )}

            <div className="bg-emerald-50 rounded-2xl p-4 flex gap-3 items-start border border-emerald-100">
              <Info className="w-4 h-4 text-brand-600 mt-0.5 shrink-0" />
              <div className="text-[11px] text-emerald-800 leading-relaxed font-bold">
                {notice
                  || (PARENT_EMAIL_CODE_ENABLED
                    ? 'Enter the email address you registered with the school. We will email you a sign-in code.'
                    : 'Enter the email address you registered with the school. No password is required for this gateway.')}
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-emerald-600 text-white font-black py-4 rounded-2xl shadow-xl shadow-emerald-600/20 hover:bg-emerald-700 transition-all flex items-center justify-center gap-3 disabled:opacity-70"
            >
              {loading ? (
                <div className="w-6 h-6 border-[3px] border-white/30 border-t-white rounded-full animate-spin"></div>
              ) : (
                <>
                  <ShieldCheck className="w-5 h-5" />
                  {PARENT_EMAIL_CODE_ENABLED && !codeSentTo ? 'Email Me A Code' : 'Access Dashboard'}
                </>
              )}
            </button>

            {onBackToHubs && (
              <button
                type="button"
                onClick={onBackToHubs}
                className="w-full border border-slate-200 text-slate-600 font-black py-4 rounded-2xl hover:border-emerald-400 hover:text-emerald-700 transition-all"
              >
                Back To Hubs
              </button>
            )}
          </form>

          <div className="mt-8 pt-6 border-t border-slate-100 text-center">
            <p className="text-[10px] text-slate-400 font-medium tracking-widest uppercase">
              Secure Parental Gateway v1.0
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LoginPage;

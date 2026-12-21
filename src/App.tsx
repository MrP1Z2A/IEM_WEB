import React, { useState, useEffect } from 'react';
import SMSApp from './sms/App';
import LMSApp from './lms/App';
import ParentApp from './parent/App';
import { supabase } from './sms/supabaseClient';
import { 
  normalizeParentMessagingEmail, 
  getFallbackParentName, 
  buildParentMessagingId, 
  findParentMessagingUserByEmail 
} from './shared/messaging/parentMessaging';
import { portalLogin, findStudentsByParentEmail } from './shared/auth/portalLogin';
import { PARENT_EMAIL_CODE_ENABLED, sendParentCode, verifyParentCode } from './shared/auth/parentCode';
import logoIem from './sms/src/LOGO_IEM.png';
import { Mail, Lock, LogIn, ShieldAlert, Eye, EyeOff, KeyRound } from 'lucide-react';

const APP_MODE_KEY = 'iem_app_mode';

export default function Portal() {
  const [appMode, setAppMode] = useState<'portal' | 'sms' | 'lms' | 'parent' | 'student_service'>(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem(APP_MODE_KEY);
      if (saved === 'sms' || saved === 'lms' || saved === 'parent' || saved === 'student_service') return saved as any;
    }
    return 'portal';
  });

  const [schoolId, setSchoolIdState] = useState<string | undefined>(() => {
    if (typeof window !== 'undefined') {
      const raw = window.localStorage.getItem('iem_user');
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          return parsed.schoolId || parsed.school_id;
        } catch {
          return undefined;
        }
      }
    }
    return undefined;
  });

  const [schoolName, setSchoolName] = useState<string | undefined>(() => {
    if (typeof window !== 'undefined') {
      const raw = window.localStorage.getItem('iem_user');
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          return parsed.schoolName;
        } catch {
          return undefined;
        }
      }
    }
    return undefined;
  });

  // Unified login states
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Parent email-code sign-in (only when VITE_PARENT_EMAIL_CODE=true).
  const [parentCodeSentTo, setParentCodeSentTo] = useState<string | null>(null);
  const [parentCode, setParentCode] = useState('');

  const resetParentCode = () => {
    setParentCodeSentTo(null);
    setParentCode('');
    setError(null);
  };

  const handleResendParentCode = async () => {
    if (!parentCodeSentTo || loading) return;
    setLoading(true);
    setError(null);
    try {
      await sendParentCode(parentCodeSentTo);
      setParentCode('');
    } catch (err: any) {
      setError(err.message || 'Could not send a new code.');
    } finally {
      setLoading(false);
    }
  };

  const updateSchoolId = (newId: string | undefined, newName?: string) => {
    setSchoolIdState(newId);
    setSchoolName(newName);
    
    if (typeof window !== 'undefined') {
      if (newId) {
        const raw = window.localStorage.getItem('iem_user');
        let user = {};
        try { if (raw) user = JSON.parse(raw); } catch {}
        window.localStorage.setItem('iem_user', JSON.stringify({ 
          ...user, 
          schoolId: newId, 
          school_id: newId,
          schoolName: newName 
        }));
      } else {
        window.localStorage.removeItem('iem_user');
      }
    }
  };

  useEffect(() => {
    const fetchSchoolName = async (id: string) => {
      try {
        const { data, error } = await supabase
          .from('schools')
          .select('name')
          .eq('id', id)
          .maybeSingle();
        
        if (!error && data?.name) {
          setSchoolName(data.name);
          const raw = window.localStorage.getItem('iem_user');
          if (raw) {
            try {
              const user = JSON.parse(raw);
              window.localStorage.setItem('iem_user', JSON.stringify({ ...user, schoolName: data.name }));
            } catch {}
          }
        }
      } catch (err) {
        console.error('Failed to fetch school name:', err);
      }
    };

    if (schoolId && !schoolName) {
      fetchSchoolName(schoolId);
    }
  }, [schoolId]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(APP_MODE_KEY, appMode);
    }
    
    if (appMode === 'lms') {
      document.body.classList.add('lms-mode');
    } else {
      document.body.classList.remove('lms-mode');
    }
  }, [appMode]);

  const handleSwitch = () => {
    setAppMode('portal');
  };

  const startParentSession = (students: any[], normalizedEmail: string) => {
    const schoolId = students[0].school_id || '';
    const parentUser = schoolId
      ? findParentMessagingUserByEmail(schoolId, students, normalizedEmail)
      : null;

    const parentData = {
      email: normalizedEmail,
      parentId: parentUser?.id || buildParentMessagingId(schoolId, normalizedEmail),
      parentName: parentUser?.name || getFallbackParentName(normalizedEmail),
      studentIds: students.map(s => s.id),
      studentNames: students.map(s => s.name),
      schoolId,
    };

    localStorage.setItem('iem_parent_session', 'true');
    localStorage.setItem('iem_parent_data', JSON.stringify(parentData));

    if (schoolId) {
      updateSchoolId(schoolId, schoolName);
    }

    setAppMode('parent');
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim()) return;

    setLoading(true);
    setError(null);

    try {
      const isParentLogin = Boolean(parentCodeSentTo) || !password.trim();

      if (isParentLogin) {
        const normalizedEmail = normalizeParentMessagingEmail(parentCodeSentTo || identifier);

        if (PARENT_EMAIL_CODE_ENABLED) {
          if (!parentCodeSentTo) {
            // Step 1: email a sign-in code, then wait for the parent to type it.
            await sendParentCode(normalizedEmail);
            setParentCodeSentTo(normalizedEmail);
            setParentCode('');
            return;
          }
          // Step 2: the code proves the parent owns this inbox.
          await verifyParentCode(normalizedEmail, parentCode);
        }

        const students = await findStudentsByParentEmail(normalizedEmail);

        if (students.length > 0) {
          startParentSession(students, normalizedEmail);
        } else {
          throw new Error('No student records found linked to this parent email address.');
        }
        return;
      }

      // Student / teacher / student-service sign in. The password is checked
      // inside the database; the browser never sees stored passwords.
      const person = await portalLogin(identifier, password);

      if (person?.kind === 'student') {
        const newUser = {
          id: person.id,
          role: 'STUDENT',
          email: person.email || person.name,
          name: person.name,
          schoolId: person.schoolId,
          studentId: person.id,
          eduLevel: 'Student Portal Access'
        };
        localStorage.setItem('iem_logged_in', 'true');
        localStorage.setItem('iem_user', JSON.stringify(newUser));

        if (person.schoolId) {
          updateSchoolId(person.schoolId, schoolName);
        }

        setAppMode('lms');
        return;
      }

      if (person?.kind === 'teacher') {
        const newUser = {
          id: person.id,
          role: 'TEACHER',
          email: person.email || person.name,
          name: person.name,
          schoolId: person.schoolId,
          teacherId: person.id,
        };
        localStorage.setItem('iem_logged_in', 'true');
        localStorage.setItem('iem_user', JSON.stringify(newUser));

        if (person.schoolId) {
          updateSchoolId(person.schoolId, schoolName);
        }

        setAppMode('lms');
        return;
      }

      if (person?.kind === 'student_service') {
        // Log them in to Supabase Auth so they have a valid session in SMSApp
        if (person.email) {
          const { error: signInError } = await supabase.auth.signInWithPassword({
            email: person.email,
            password: password,
          });
          if (signInError) throw signInError;
        }

        const newUser = {
          id: person.id,
          role: 'student_service',
          email: person.email || person.name,
          name: person.name,
          schoolId: person.schoolId,
          studentServiceId: person.id,
        };
        localStorage.setItem('iem_logged_in', 'true');
        localStorage.setItem('iem_user', JSON.stringify(newUser));

        if (person.schoolId) {
          updateSchoolId(person.schoolId, schoolName);
        }

        setAppMode('student_service');
        return;
      }

      if (PARENT_EMAIL_CODE_ENABLED) {
        throw new Error('Invalid email/name or password. Parents: leave the password empty to get an email code.');
      }

      // Fallback for parents who typed a password anyway
      const normalizedEmail = normalizeParentMessagingEmail(identifier);
      const parentStudents = await findStudentsByParentEmail(normalizedEmail);

      if (parentStudents.length > 0) {
        startParentSession(parentStudents, normalizedEmail);
        return;
      }

      throw new Error('Invalid email/name or password.');
    } catch (err: any) {
      setError(err.message || 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  if (appMode === 'sms') return <SMSApp onSwitch={handleSwitch} schoolId={schoolId} schoolName={schoolName} onSchoolIdChange={updateSchoolId} />;
  if (appMode === 'lms') return <LMSApp onSwitch={handleSwitch} schoolId={schoolId} schoolName={schoolName} onSchoolIdChange={updateSchoolId} />;
  if (appMode === 'parent') return <ParentApp onSwitch={handleSwitch} schoolId={schoolId} schoolName={schoolName} />;
  if (appMode === 'student_service') return <SMSApp onSwitch={handleSwitch} schoolId={schoolId} schoolName={schoolName} onSchoolIdChange={updateSchoolId} isStudentService />;

  return (
    <div className="min-h-screen bg-slate-900 flex flex-col items-center justify-center text-white relative overflow-hidden p-4 sm:p-6 font-['Segoe_UI',sans-serif]">
      {/* Background Decor */}
      <div className="absolute top-[-10%] left-[-10%] w-72 sm:w-96 h-72 sm:h-96 bg-emerald-500/10 rounded-full blur-[120px] animate-pulse"></div>
      <div className="absolute bottom-[-10%] right-[-10%] w-72 sm:w-96 h-72 sm:h-96 bg-blue-500/10 rounded-full blur-[120px] animate-pulse delay-700"></div>

      <div className="z-10 w-full max-w-[450px] px-1 sm:px-4 animate-fadeIn">
        
        {/* Brand block */}
        <div className="flex flex-col items-center mb-6 sm:mb-8 text-center">
          <div className="w-16 sm:w-20 h-16 sm:h-20 bg-white rounded-[20px] sm:rounded-[24px] flex items-center justify-center p-2 shadow-2xl mb-2 overflow-hidden transform hover:rotate-3 transition-transform">
            <img src={logoIem} alt="IEM Logo" className="w-full h-full object-contain" />
          </div>
          <h2 className="text-2xl sm:text-3xl font-black text-white tracking-widest uppercase mt-2 sm:mt-3">
            IEM
          </h2>
        </div>

        {/* Auth Card */}
        <div className="bg-white/5 border border-white/10 backdrop-blur-2xl p-5 sm:p-8 rounded-[24px] sm:rounded-[32px] shadow-[0_30px_70px_rgba(0,0,0,0.5)] space-y-5 sm:space-y-6">
          <h2 className="text-center text-lg font-black text-white uppercase tracking-wider">
            Sign In To Account
          </h2>

          <form onSubmit={handleLoginSubmit} className="space-y-5">
            {/* Name or Email Input */}
            <div className="space-y-2">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Email or Name</label>
              <div className="relative">
                <Mail className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-500" />
                <input 
                  type="text" 
                  value={identifier}
                  readOnly={Boolean(parentCodeSentTo)}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="Student, Teacher, or Parent email"
                  required
                  className="w-full pl-12 pr-4 py-3.5 bg-white/5 border border-white/10 rounded-2xl text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 focus:bg-white/10 transition-all placeholder:text-slate-500 text-sm font-bold font-sans"
                />
              </div>
            </div>

            {parentCodeSentTo ? (
              <div className="space-y-2">
                <label htmlFor="parentCodeInput" className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Sign-in code</label>
                <div className="relative">
                  <KeyRound className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-500" />
                  <input
                    id="parentCodeInput"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    required
                    autoFocus
                    maxLength={10}
                    value={parentCode}
                    onChange={(e) => setParentCode(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder="123456"
                    className="w-full pl-12 pr-4 py-3.5 bg-white/5 border border-white/10 rounded-2xl text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 focus:bg-white/10 transition-all placeholder:text-slate-500 text-lg tracking-[0.4em] font-black"
                  />
                </div>
                <p className="text-[11px] text-slate-400 font-bold ml-1">
                  We emailed a code to {parentCodeSentTo}. It can take a minute; check spam too.
                </p>
                <div className="flex justify-between text-[11px] font-bold ml-1">
                  <button type="button" onClick={resetParentCode} className="text-slate-400 hover:text-white">Use a different email</button>
                  <button type="button" onClick={handleResendParentCode} disabled={loading} className="text-emerald-400 hover:underline disabled:opacity-50">Send a new code</button>
                </div>
              </div>
            ) : (
              <>
              {/* Password Input */}
              <div className="space-y-2">
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Password</label>
                <div className="relative">
                  <Lock className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-500" />
                  <input 
                    type={passwordVisible ? 'text' : 'password'} 
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-12 pr-12 py-3.5 bg-white/5 border border-white/10 rounded-2xl text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 focus:bg-white/10 transition-all placeholder:text-slate-500 text-sm font-bold"
                  />
                  <button 
                    type="button" 
                    onClick={() => setPasswordVisible(!passwordVisible)}
                    className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white transition-colors"
                  >
                    {passwordVisible ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
              </div>
                {PARENT_EMAIL_CODE_ENABLED && (
                  <p className="text-[11px] text-slate-500 font-bold ml-1">Parents: leave the password empty and we will email you a sign-in code.</p>
                )}
              </>
            )}

            {/* Error Message */}
            {error && (
              <div className="p-4 bg-rose-500/10 border border-rose-500/20 rounded-2xl flex items-center gap-3 text-rose-400 text-xs font-bold animate-fadeIn">
                <ShieldAlert className="w-5 h-5 shrink-0" />
                <p>{error}</p>
              </div>
            )}

            {/* Submit Button */}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-4 bg-emerald-500 hover:bg-emerald-600 text-slate-900 font-black uppercase rounded-2xl shadow-xl shadow-emerald-500/10 transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed text-sm tracking-wider transform hover:-translate-y-0.5 active:translate-y-0"
            >
              {loading ? (
                <div className="w-5 h-5 border-2 border-slate-900 border-t-transparent rounded-full animate-spin"></div>
              ) : (
                <>
                  <LogIn className="w-5 h-5" />
                  {parentCodeSentTo ? 'Verify Code' : 'Login'}
                </>
              )}
            </button>
          </form>

          {/* Admin bypass */}
          <div className="relative flex items-center py-2">
            <div className="flex-grow border-t border-white/5"></div>
            <span className="flex-shrink-0 mx-4 text-slate-500 text-[10px] font-black uppercase tracking-widest">Administrative Control</span>
            <div className="flex-grow border-t border-white/5"></div>
          </div>

          <button
            type="button"
            onClick={() => setAppMode('sms')}
            className="w-full py-3.5 bg-white/5 hover:bg-white/10 text-white font-black uppercase rounded-2xl border border-white/10 transition-all text-xs tracking-wider transform hover:-translate-y-0.5 active:translate-y-0 flex items-center justify-center gap-2"
          >
            Go to SMS Admin Login
          </button>
        </div>
      </div>
    </div>
  );
}

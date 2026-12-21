
import React, { useState, useEffect } from 'react';
import { 
  LayoutDashboard, UserCircle, Bell, LogOut, MessageSquare,
  Menu, X, School, ChevronRight, CreditCard, ChevronLeft,
  LayoutGrid
} from 'lucide-react';
import Dashboard from './components/Dashboard';
import StudentHub from './components/StudentHub';
import InstitutionHub from './components/InstitutionHub';
import logoIem from '../sms/src/LOGO_IEM.png';
import Communications from './components/Communications';
import Finance from './components/Finance';
import LoginPage from './components/LoginPage';
import NoticeDetail from './components/NoticeDetail';
import MessagingCenter from './components/MessagingCenter';
import PaymentCheckout from './components/PaymentCheckout';
import { fetchParentPortalData, PaymentRecord, SchoolPaymentQr } from './services/smsService';
import { buildParentMessagingId, getFallbackParentName } from '../shared/messaging/parentMessaging';
import { PARENT_EMAIL_CODE_ENABLED, hasParentSession, signOutParent } from '../shared/auth/parentCode';

type ParentView = 'dashboard' | 'student' | 'institution' | 'messages' | 'news' | 'finance' | 'notice-detail' | 'checkout';

type ParentSessionData = {
  email: string;
  parentId?: string;
  parentName?: string;
  studentIds: string[];
  studentNames: string[];
  schoolId: string;
};

interface ParentAppProps {
  onSwitch?: () => void;
  schoolId?: string;
  schoolName?: string;
}

// ─────────────────────────────────────────────
// Sidebar
// ─────────────────────────────────────────────
const Sidebar = ({
  isOpen, onClose, onLogout, currentView, setView,
}: {
  isOpen: boolean;
  onClose: () => void;
  onLogout: () => void;
  currentView: ParentView;
  setView: (v: ParentView) => void;
}) => {
  const navItems = [
    { id: 'dashboard' as ParentView, name: 'Dashboard',      icon: <LayoutDashboard className="w-5 h-5" /> },
    { id: 'student'   as ParentView, name: 'Student Hub',    icon: <UserCircle className="w-5 h-5" /> },
    { id: 'institution' as ParentView, name: 'Institution',  icon: <School className="w-5 h-5" /> },
    { id: 'messages'  as ParentView, name: 'Messages',       icon: <MessageSquare className="w-5 h-5" /> },
    { id: 'news'      as ParentView, name: 'Notices & News', icon: <Bell className="w-5 h-5" /> },
    { id: 'finance'   as ParentView, name: 'Payments',       icon: <CreditCard className="w-5 h-5" /> },
  ];

  return (
    <>
      {isOpen && (
        <div
          role="presentation"
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[95] md:hidden transition-opacity"
          onClick={onClose}
        />
      )}
      {/* Sidebar panel */}
      <aside
        className={`
          fixed md:relative inset-y-0 left-0 z-[100] md:z-0 flex flex-col bg-[#0f2624] text-white border-r border-[#1f4e4a]
          transition-all duration-300 ease-in-out overflow-hidden h-screen
          ${isOpen ? 'w-72 translate-x-0' : 'w-0 -translate-x-full md:w-72 md:translate-x-0'}
        `}
      >
        {/* Logo */}
        <div className="flex items-center justify-between px-6 py-5 border-b border-slate-800/60 shrink-0">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 bg-white p-1 rounded-xl shadow-lg shadow-emerald-600/20 overflow-hidden">
              <img src={logoIem} alt="IEM Logo" className="w-full h-full object-contain" />
            </div>
            <span className="text-lg font-black bg-gradient-to-r from-white to-slate-400 bg-clip-text text-transparent">
              EduParent
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-slate-800 rounded-xl text-slate-400 hover:text-white transition-all"
           type="button">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Nav */}
        <nav className="flex-1 px-4 py-5 space-y-1.5 overflow-y-auto">
          {navItems.map(item => {
            const active = currentView === item.id;
            return (
              <button
                key={item.id}
                type="button" onClick={() => { setView(item.id); if (window.innerWidth < 768) onClose(); }}
                className={`
                  w-full group flex items-center justify-between px-4 py-3.5 rounded-xl
                  transition-all duration-200 text-sm font-bold whitespace-nowrap
                  ${active
                    ? 'bg-emerald-600 text-white shadow-xl shadow-emerald-600/20'
                    : 'text-slate-300 hover:bg-[#1f4e4a] hover:text-white'}
                `}
              >
                <div className="flex items-center space-x-3">
                  <span className="transition-transform duration-200 group-hover:scale-110">{item.icon}</span>
                  <span>{item.name}</span>
                </div>
                {active && <ChevronRight className="w-4 h-4 opacity-50" />}
              </button>
            );
          })}
        </nav>

        {/* Logout */}
        <div className="px-4 pb-5 border-t border-slate-800/60 shrink-0 pt-4">
          <button
            onClick={onLogout}
            className="w-full flex items-center space-x-3 px-4 py-3.5 text-white hover:text-rose-400 rounded-xl hover:bg-rose-400/10 transition-all font-bold text-sm"
           type="button">
            <LogOut className="w-5 h-5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Overlay (mobile) */}
      {isOpen && (
        <div
          role="presentation"
          className="fixed inset-0 z-[90] bg-slate-900/50 backdrop-blur-sm md:hidden"
          onClick={onClose}
        />
      )}
    </>
  );
};

// ─────────────────────────────────────────────
// Header
// ─────────────────────────────────────────────
const Header = ({
  onMenuClick, sidebarOpen, parentData, activeStudentId, onStudentChange
}: {
  onMenuClick: () => void;
  sidebarOpen: boolean;
  parentData: any;
  activeStudentId: string | null;
  onStudentChange: (id: string) => void;
}) => {
  const hasMultipleStudents = parentData?.studentIds && parentData.studentIds.length > 1;

  return (
    <header className="bg-white/90 backdrop-blur-xl border-b border-slate-100 h-18 min-h-[4.5rem] flex items-center justify-between px-4 md:px-6 sticky top-0 z-40 shadow-sm">
      <div className="flex items-center gap-3">
        {/* Toggle button visible on ALL screen sizes */}
        <button
          onClick={onMenuClick}
          title={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
          className="p-2.5 bg-slate-50 hover:bg-brand-50 rounded-xl text-slate-500 hover:text-brand-600 border border-slate-100 hover:border-brand-100 active:scale-95 transition-all shadow-sm"
         type="button">
          {sidebarOpen ? <ChevronLeft className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>

        {/* Switch Environment Button */}
        <button
          type="button" onClick={() => { (window as any).switchEnvironment?.() }}
          title="Switch Environment"
          className="p-2.5 bg-slate-800 hover:bg-slate-700 rounded-xl text-slate-400 hover:text-white border border-slate-700 active:scale-95 transition-all shadow-md flex items-center gap-2"
        >
          <LayoutGrid className="w-5 h-5" />
          <span className="text-[10px] font-black uppercase tracking-widest hidden lg:block">Platform Hub</span>
        </button>

        <div>
          <h2 className="text-base font-black text-slate-800 tracking-tight">Academic Portal</h2>
          <p className="text-[10px] text-brand-600 font-black uppercase tracking-[0.2em] hidden sm:block">Parental Monitoring Gateway</p>
        </div>

        {hasMultipleStudents && (
          <div className="ml-2 flex items-center gap-2 bg-emerald-50 border border-emerald-100 hover:border-emerald-200 px-3 py-1.5 rounded-xl transition-all shadow-sm">
            <UserCircle className="w-4 h-4 text-emerald-700 shrink-0" />
            <select
              value={activeStudentId || ''}
              onChange={(e) => onStudentChange(e.target.value)}
              className="bg-transparent border-none text-xs font-black text-emerald-800 focus:outline-none focus:ring-0 cursor-pointer pr-1 py-0"
            >
              {parentData.studentIds.map((id: string, idx: number) => (
                <option key={id} value={id} className="text-slate-800 font-bold bg-white">
                  {parentData.studentNames[idx]}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <div className="flex items-center gap-3 md:gap-5">
        <div className="flex items-center gap-3 border-l border-slate-100 pl-4">
          <div className="hidden md:block text-right">
            <p className="text-sm font-black text-slate-800">{parentData?.email?.split('@')[0] || 'Parent'}</p>
            <p className="text-[10px] font-black text-brand-600 uppercase tracking-widest">Active Session</p>
          </div>
          <div className="w-10 h-10 rounded-2xl bg-brand-100 flex items-center justify-center text-brand-700 font-black text-base border-2 border-white shadow-md">
            {parentData?.email?.[0]?.toUpperCase() || 'P'}
          </div>
        </div>
      </div>
    </header>
  );
};

// ─────────────────────────────────────────────
// ParentApp
// ─────────────────────────────────────────────
const PARENT_SESSION_KEY = 'iem_parent_session';

const ParentApp: React.FC<ParentAppProps> = ({ onSwitch }) => {
  const [sidebarOpen, setSidebarOpen] = useState(true); // open by default on desktop
  const [isLoggedIn, setIsLoggedIn] = useState(() => {
    return localStorage.getItem(PARENT_SESSION_KEY) === 'true';
  });
  const [parentData, setParentData] = useState<ParentSessionData | null>(() => {
    const saved = localStorage.getItem('iem_parent_data');
    return saved ? JSON.parse(saved) : null;
  });
  const [activeStudentId, setActiveStudentId] = useState<string | null>(null);
  const [currentView, setCurrentView] = useState<ParentView>('dashboard');
  const [selectedNotice, setSelectedNotice] = useState<any>(null);
  const [selectedPayment, setSelectedPayment] = useState<PaymentRecord | null>(null);
  const [schoolPaymentQr, setSchoolPaymentQr] = useState<SchoolPaymentQr | null>(null);
  // With email codes on, a saved "logged in" note is not enough: the browser
  // must also hold a verified Supabase session for the same parent email.
  const [sessionChecked, setSessionChecked] = useState(!PARENT_EMAIL_CODE_ENABLED);

  useEffect(() => {
    if (!PARENT_EMAIL_CODE_ENABLED) return;
    if (!isLoggedIn) {
      setSessionChecked(true);
      return;
    }

    let active = true;
    hasParentSession(parentData?.email)
      .catch(() => false)
      .then((ok) => {
        if (!active) return;
        if (!ok) {
          localStorage.removeItem(PARENT_SESSION_KEY);
          localStorage.removeItem('iem_parent_data');
          setIsLoggedIn(false);
          setParentData(null);
        }
        setSessionChecked(true);
      });

    return () => { active = false; };
    // Only on first load; a fresh sign-in already verified the code.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (parentData?.studentIds?.length && !activeStudentId) {
      setActiveStudentId(parentData.studentIds[0]);
    }
  }, [parentData, activeStudentId]);

  useEffect(() => {
    if (parentData?.studentIds && parentData?.schoolId) {
      fetchParentPortalData(parentData.studentIds, parentData.schoolId).then(data => {
        if (data.schoolPaymentQr) {
          setSchoolPaymentQr(data.schoolPaymentQr);
        }
      }).catch(() => {});
    }
  }, [parentData]);

  // Expose onSwitch to window so Header can call it
  useEffect(() => {
    (window as any).switchEnvironment = onSwitch;
    return () => { delete (window as any).switchEnvironment; };
  }, [onSwitch]);

  const handleLogin = (data: ParentSessionData) => {
    setParentData(data);
    if (data.studentIds?.length) {
      setActiveStudentId(data.studentIds[0]);
    }
    setIsLoggedIn(true);
    localStorage.setItem(PARENT_SESSION_KEY, 'true');
    localStorage.setItem('iem_parent_data', JSON.stringify(data));
  };

  const handleLogout = () => {
    void signOutParent(parentData?.email).catch(() => {});
    setIsLoggedIn(false);
    setParentData(null);
    setActiveStudentId(null);
    setSidebarOpen(false);
    localStorage.removeItem(PARENT_SESSION_KEY);
    localStorage.removeItem('iem_parent_data');
    if (onSwitch) onSwitch();
  };

  if (!sessionChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="w-8 h-8 border-[3px] border-emerald-200 border-t-emerald-600 rounded-full animate-spin" />
      </div>
    );
  }

  if (!isLoggedIn) return <LoginPage onLogin={handleLogin} onBackToHubs={onSwitch} />;

  const resolvedParentId = parentData?.parentId
    || buildParentMessagingId(parentData?.schoolId || '', parentData?.email || '');
  const resolvedParentName = parentData?.parentName || getFallbackParentName(parentData?.email);

  const renderContent = () => {
    let ids = parentData?.studentIds || [];
    let names = parentData?.studentNames || [];

    if (activeStudentId && ids.includes(activeStudentId)) {
      const idx = ids.indexOf(activeStudentId);
      if (idx > 0) {
        // Move selected student to the beginning of the arrays
        ids = [activeStudentId, ...ids.filter(id => id !== activeStudentId)];
        names = [names[idx], ...names.filter((_, i) => i !== idx)];
      }
    }

    const keyStr = ids?.join(',') || 'empty';

    switch (currentView) {
      case 'dashboard':     return <Dashboard key={keyStr} parentEmail={parentData?.email} studentNames={names} studentIds={ids} schoolId={parentData?.schoolId} onNoticeClick={(n: any) => { setSelectedNotice(n); setCurrentView('notice-detail'); }} />;
      case 'student':       return <StudentHub key={keyStr} studentNames={names} studentIds={ids} schoolId={parentData?.schoolId} />;
      case 'institution':   return <InstitutionHub schoolId={parentData?.schoolId} parentEmail={parentData?.email} />;
      case 'messages':      return <MessagingCenter schoolId={parentData?.schoolId} parentId={resolvedParentId} parentName={resolvedParentName} parentEmail={parentData?.email || ''} studentNames={names} />;
      case 'news':          return <Communications schoolId={parentData?.schoolId} />;
      case 'finance':       return <Finance key={keyStr} studentIds={ids} schoolId={parentData?.schoolId} onSelectPayment={(payment) => { setSelectedPayment(payment); setCurrentView('checkout'); }} />;
      case 'notice-detail': return <NoticeDetail notice={selectedNotice} onBack={() => setCurrentView('dashboard')} />;
      case 'checkout':      return <PaymentCheckout payment={selectedPayment} studentId={ids?.[0]} schoolId={parentData?.schoolId} schoolPaymentQr={schoolPaymentQr} onBack={() => setCurrentView('finance')} />;
      default:              return <Dashboard key={keyStr} studentNames={names} studentIds={ids} schoolId={parentData?.schoolId} />;
    }
  };

  return (
    <div className="flex min-h-screen bg-[#f3f0e8]">
      <Sidebar
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onLogout={handleLogout}
        currentView={currentView}
        setView={setCurrentView}
      />
      <div className="flex-1 flex flex-col min-w-0 min-h-screen overflow-x-hidden">
        <Header
          onMenuClick={() => setSidebarOpen(prev => !prev)}
          sidebarOpen={sidebarOpen}
          parentData={parentData}
          activeStudentId={activeStudentId}
          onStudentChange={setActiveStudentId}
        />
        <main className="flex-1 p-3 sm:p-4 md:p-8 overflow-y-auto pb-28 sm:pb-8">
          <div className="max-w-7xl mx-auto w-full">
            {renderContent()}
          </div>
        </main>
      </div>
    </div>
  );
};

export default ParentApp;

import { useEffect, useState, type ReactNode } from 'react';
import { Check, ChevronsLeft, FileText, House, Layers3, LogOut, ShieldCheck } from 'lucide-react';
import { ThemeToggle } from './ThemeToggle';
import { notifyError } from './ToastNotifications';

export type PortalSession = {
  user: { id: string; email: string; displayName: string };
  roles: Array<{ role: 'MEMBER' | 'DOMAIN_LEAD' | 'ADMIN' | 'COMMUNITY_LEAD'; scope: string; domainId: string | null; subdomainId: string | null }>;
  csrfToken: string;
};

export function usePortalSession() {
  const [session, setSession] = useState<PortalSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  useEffect(() => {
    void (async () => {
      try {
        const response = await fetch('/api/v1/auth/me', { credentials: 'include' });
        if (!response.ok) {
          if (response.status === 503) setMessage('The portal needs its database and Google sign-in settings before it can open.');
          return;
        }
        const result = await response.json() as { data: PortalSession };
        setSession(result.data);
      } catch { setMessage('The sign-in service could not be reached. Check your connection and try again.'); }
      finally { setLoading(false); }
    })();
  }, []);
  return { session, loading, message, setMessage, setSession };
}

export function useSidebarCollapse() {
  const [collapsed, setCollapsed] = useState(() => {
    try { return window.localStorage.getItem('gdg-sidebar-collapsed') === 'true'; }
    catch { return false; }
  });
  useEffect(() => {
    try { window.localStorage.setItem('gdg-sidebar-collapsed', String(collapsed)); }
    catch { /* Sidebar state still works for this session when storage is unavailable. */ }
  }, [collapsed]);
  return { collapsed, toggle: () => setCollapsed((value) => !value) };
}

export function SidebarCollapseControl({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  return <button className="sidebar-collapse-toggle" type="button" data-collapsed={collapsed} aria-label={label} title={label} aria-controls="main-sidebar" aria-expanded={!collapsed} onClick={onToggle}>
    <ChevronsLeft size={18} />
  </button>;
}

export function PortalLayout({ session, active, children, title }: {
  session: PortalSession; active: 'dashboard' | 'write' | 'review' | 'bank' | 'admin'; title: string; children: ReactNode;
}) {
  const [signingOut, setSigningOut] = useState(false);
  const sidebar = useSidebarCollapse();
  const isAdmin = session.roles.some((role) => (role.role === 'ADMIN' || role.role === 'COMMUNITY_LEAD'));
  const isLead = session.roles.some((role) => role.role === 'DOMAIN_LEAD');
  const questionListLabel = isAdmin || isLead ? 'Question bank' : 'My questions';
  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      const response = await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'include', headers: { 'x-csrf-token': session.csrfToken } });
      if (!response.ok) throw new Error('Sign out could not be completed. Try again.');
      window.location.assign('/questions/new');
    } catch (error) {
      notifyError(error instanceof Error ? error.message : 'Sign out could not be completed. Check your connection and try again.');
      setSigningOut(false);
    }
  }
  return <div className={`app-shell${sidebar.collapsed ? ' sidebar-collapsed' : ''}`}>
    <aside id="main-sidebar" className="sidebar">
      <div className="sidebar-header"><a className="brand" href="/dashboard" title="My workspace"><span className="brand-mark" aria-hidden="true"><i /><i /><i /><i /></span><span className="brand-copy"><strong>Google Developers</strong><small>GDG Recruitment</small></span></a><SidebarCollapseControl collapsed={sidebar.collapsed} onToggle={sidebar.toggle} /></div>
      <div className="workspace-label">Recruitment 2026</div>
      <nav className="main-nav" aria-label="Platform sections">
        <a className={active === 'dashboard' ? 'nav-active' : 'nav-placeholder'} aria-label="My workspace" aria-current={active === 'dashboard' ? 'page' : undefined} href="/dashboard" title="My workspace"><House size={19} /><span>My workspace</span></a>
        <a className={active === 'bank' ? 'nav-active' : 'nav-placeholder'} aria-label={questionListLabel} aria-current={active === 'bank' ? 'page' : undefined} href="/bank" title={questionListLabel}><Layers3 size={19} /><span>{questionListLabel}</span></a>
        <a className={active === 'write' ? 'nav-active' : 'nav-placeholder'} aria-label="New question" aria-current={active === 'write' ? 'page' : undefined} href="/questions/new" title="New question"><FileText size={19} /><span>New question</span></a>
        {(isLead || isAdmin) && <a className={active === 'review' ? 'nav-active' : 'nav-placeholder'} aria-label="Review queue" aria-current={active === 'review' ? 'page' : undefined} href="/reviews" title="Review queue"><ShieldCheck size={19} /><span>Review queue</span></a>}
        {isAdmin && <a className={active === 'admin' ? 'nav-active' : 'nav-placeholder'} aria-label="Admin console" aria-current={active === 'admin' ? 'page' : undefined} href="/admin" title="Admin console"><Check size={19} /><span>Admin console</span></a>}
      </nav>
      <div className="sidebar-bottom">
        <div className="user-chip"><span className="avatar">{session.user.displayName.slice(0, 1).toUpperCase()}</span><span className="user-copy"><strong>{session.user.displayName}</strong><small>{session.roles.map((role) => role.role.replace('_', ' ')).join(' · ') || 'Member'}</small></span></div>
        <button className="sign-out-button" type="button" title={signingOut ? 'Signing out…' : 'Sign out'} disabled={signingOut} aria-busy={signingOut} onClick={() => void signOut()}><LogOut size={16} /><span>{signingOut ? 'Signing out…' : 'Sign out'}</span></button>
      </div>
    </aside>
    <main className="main-area">
      <header className="topbar"><span className="back-link"><span className="topbar-mark" aria-hidden="true"><i /><i /><i /><i /></span><span>GDG on Campus</span><span className="topbar-divider">/</span><strong>{title}</strong></span><div className="topbar-right"><span>{session.user.email}</span><ThemeToggle /></div></header>
      {children}
    </main>
  </div>;
}

export function PortalLoading({ loading, message }: { loading: boolean; message: string }) {
  return <main className="portal-loading" aria-live="polite"><div className="portal-loading-tools"><div className="brand-mark" aria-hidden="true"><i /><i /><i /><i /></div><ThemeToggle /></div><div className="portal-loading-mark" aria-hidden="true">G</div><h1>{loading ? 'Opening your workspace…' : 'Sign in required'}</h1><p>{message || (loading ? 'Checking your Google account and access.' : 'Sign in with your allowlisted Google account to continue.')}</p>{!loading && <a className="submit-button" href="/api/v1/auth/google/start">Continue with Google</a>}</main>;
}

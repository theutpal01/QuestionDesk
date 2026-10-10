import { useEffect, useState, type ReactNode } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  House,
  Layers3,
  LogOut,
  Menu,
  ShieldCheck,
  X,
} from 'lucide-react';
import { GdgMark } from './GdgMark';
import { ThemeToggle } from './ThemeToggle';
import { notifyError } from './ToastNotifications';

export type PortalSession = {
  user: { id: string; email: string; displayName: string };
  roles: Array<{
    role: 'MEMBER' | 'DOMAIN_LEAD' | 'ADMIN' | 'COMMUNITY_LEAD';
    scope: string;
    domainId: string | null;
    subdomainId: string | null;
  }>;
  csrfToken: string;
};

const ROLE_NAMES: Record<string, string> = {
  ADMIN: 'Administrator',
  COMMUNITY_LEAD: 'Community lead',
  DOMAIN_LEAD: 'Domain lead',
  MEMBER: 'Member',
};
const ROLE_PRIORITY = ['ADMIN', 'COMMUNITY_LEAD', 'DOMAIN_LEAD', 'MEMBER'];

export function ProfileRoleBadge({
  roles,
}: {
  roles: readonly { role: string }[];
}) {
  const assignedRoles = new Set(roles.map(({ role }) => role));
  const profileRoles = ROLE_PRIORITY.filter((role) => assignedRoles.has(role)).map(
    (role) => ROLE_NAMES[role],
  );
  if (profileRoles.length === 0) profileRoles.push('Member');
  const roleSummary = profileRoles.join(', ');

  return (
    <span
      className="profile-role-list"
      aria-label={`Assigned roles: ${roleSummary}`}
    >
      <span className="profile-role-chip" title={`Assigned roles: ${roleSummary}`}>
        {profileRoles[0]}
        {profileRoles.length > 1 && (
          <span className="profile-role-count" aria-hidden="true">
            +{profileRoles.length - 1}
          </span>
        )}
      </span>
    </span>
  );
}

export function usePortalSession() {
  const [session, setSession] = useState<PortalSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');

  useEffect(() => {
    void (async () => {
      try {
        const response = await fetch('/api/v1/auth/me', {
          credentials: 'include',
        });

        if (!response.ok) {
          if (response.status === 503) {
            setMessage(
              'The portal needs its database and Google sign-in settings before it can open.',
            );
          } else if (response.status === 403) {
            setMessage(
              'This account does not have access to the Question Portal. Contact a portal administrator if you think this is a mistake.',
            );
          } else if (response.status !== 401) {
            setMessage(
              'The portal could not check your sign-in right now. Refresh the page and try again.',
            );
          }
          return;
        }

        const result = (await response.json()) as { data: PortalSession };
        setSession(result.data);
      } catch {
        setMessage(
          'The sign-in service could not be reached. Check your connection and try again.',
        );
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return { session, loading, message, setMessage, setSession };
}

export function useSidebarCollapse() {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem('gdg-sidebar-collapsed') === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem('gdg-sidebar-collapsed', String(collapsed));
    } catch {
      // Sidebar state still works for this session when storage is unavailable.
    }
  }, [collapsed]);

  return {
    collapsed,
    toggle: () => setCollapsed((value) => !value),
  };
}

export function SidebarCollapseControl({
  collapsed,
  onToggle,
  children,
}: {
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const label = collapsed ? 'Show sidebar' : 'Hide sidebar';

  return (
    <button
      className="brand sidebar-brand-toggle"
      type="button"
      data-collapsed={collapsed}
      aria-label={label}
      title={label}
      aria-controls="main-sidebar"
      aria-expanded={!collapsed}
      onClick={onToggle}
    >
      {children}
      <span className="sidebar-toggle-indicator" aria-hidden="true">
        {collapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
      </span>
    </button>
  );
}

export function useMobileSidebar() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [open]);

  return {
    open,
    close: () => setOpen(false),
    toggle: () => setOpen((value) => !value),
  };
}

export function MobileSidebarToggle({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      className="mobile-menu-toggle"
      type="button"
      aria-label={open ? 'Close navigation menu' : 'Open navigation menu'}
      aria-controls="main-sidebar"
      aria-expanded={open}
      onClick={onToggle}
    >
      {open ? <X size={21} /> : <Menu size={21} />}
    </button>
  );
}

export function PortalLayout({
  session,
  active,
  children,
  title,
}: {
  session: PortalSession;
  active: 'dashboard' | 'write' | 'review' | 'bank' | 'admin';
  title: string;
  children: ReactNode;
}) {
  const [signingOut, setSigningOut] = useState(false);
  const sidebar = useSidebarCollapse();
  const mobileSidebar = useMobileSidebar();
  const isAdmin = session.roles.some(
    (role) => role.role === 'ADMIN' || role.role === 'COMMUNITY_LEAD',
  );
  const isLead = session.roles.some((role) => role.role === 'DOMAIN_LEAD');
  const questionListLabel =
    isAdmin || isLead ? 'Question bank' : 'My questions';
  async function signOut() {
    if (signingOut) return;

    setSigningOut(true);
    try {
      const response = await fetch('/api/v1/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'x-csrf-token': session.csrfToken },
      });

      if (!response.ok) {
        throw new Error('Sign out could not be completed. Try again.');
      }

      window.location.assign('/questions/new');
    } catch (error) {
      notifyError(
        error instanceof Error
          ? error.message
          : 'Sign out could not be completed. Check your connection and try again.',
      );
      setSigningOut(false);
    }
  }

  const shellClassName = [
    'app-shell',
    sidebar.collapsed ? 'sidebar-collapsed' : '',
    mobileSidebar.open ? 'mobile-nav-open' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={shellClassName}>
      {mobileSidebar.open && (
        <button
          className="mobile-nav-backdrop"
          type="button"
          aria-label="Close navigation menu"
          onClick={mobileSidebar.close}
        />
      )}

      <aside id="main-sidebar" className="sidebar">
        <div className="sidebar-header">
          <SidebarCollapseControl
            collapsed={sidebar.collapsed}
            onToggle={sidebar.toggle}
          >
            <GdgMark />
            <span className="brand-copy">
              <strong>Google Developers</strong>
              <small>GDG Recruitment</small>
            </span>
          </SidebarCollapseControl>
        </div>

        <div className="workspace-label">Question Portal</div>

        <nav className="main-nav" aria-label="Platform sections">
          <a
            className={
              active === 'dashboard' ? 'nav-active' : 'nav-placeholder'
            }
            aria-label="My workspace"
            aria-current={active === 'dashboard' ? 'page' : undefined}
            href="/dashboard"
            title="My workspace"
            onClick={mobileSidebar.close}
          >
            <House size={19} />
            <span>My workspace</span>
          </a>
          <a
            className={active === 'bank' ? 'nav-active' : 'nav-placeholder'}
            aria-label={questionListLabel}
            aria-current={active === 'bank' ? 'page' : undefined}
            href="/bank"
            title={questionListLabel}
            onClick={mobileSidebar.close}
          >
            <Layers3 size={19} />
            <span>{questionListLabel}</span>
          </a>
          <a
            className={active === 'write' ? 'nav-active' : 'nav-placeholder'}
            aria-label="New question"
            aria-current={active === 'write' ? 'page' : undefined}
            href="/questions/new"
            title="New question"
            onClick={mobileSidebar.close}
          >
            <FileText size={19} />
            <span>New question</span>
          </a>
          {(isLead || isAdmin) && (
            <a
              className={active === 'review' ? 'nav-active' : 'nav-placeholder'}
              aria-label="Review queue"
              aria-current={active === 'review' ? 'page' : undefined}
              href="/reviews"
              title="Review queue"
              onClick={mobileSidebar.close}
            >
              <ShieldCheck size={19} />
              <span>Review queue</span>
            </a>
          )}
          {isAdmin && (
            <a
              className={active === 'admin' ? 'nav-active' : 'nav-placeholder'}
              aria-label="Admin console"
              aria-current={active === 'admin' ? 'page' : undefined}
              href="/admin"
              title="Admin console"
              onClick={mobileSidebar.close}
            >
              <Check size={19} />
              <span>Admin console</span>
            </a>
          )}
        </nav>

        <div className="sidebar-bottom">
          <div
            className="user-chip"
            title={session.user.displayName}
          >
            <span className="avatar">
              {session.user.displayName.slice(0, 1).toUpperCase()}
            </span>
            <span className="user-copy">
              <strong>{session.user.displayName}</strong>
              <ProfileRoleBadge roles={session.roles} />
            </span>
          </div>
          <button
            className="sign-out-button"
            type="button"
            title={signingOut ? 'Signing out…' : 'Sign out'}
            disabled={signingOut}
            aria-busy={signingOut}
            onClick={() => void signOut()}
          >
            <LogOut size={16} />
            <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
          </button>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <MobileSidebarToggle
            open={mobileSidebar.open}
            onToggle={mobileSidebar.toggle}
          />
          <span className="back-link">
            <GdgMark compact />
            <span>GDG on Campus</span>
            <span className="topbar-divider">/</span>
            <strong>{title}</strong>
          </span>
          <div className="topbar-right">
            <span>{session.user.email}</span>
            <ThemeToggle />
          </div>
        </header>
        {children}
      </main>
    </div>
  );
}

export function PortalLoading({
  loading,
  message,
}: {
  loading: boolean;
  message: string;
}) {
  const title = loading ? 'Opening your workspace…' : 'Sign in required';
  const description =
    message ||
    (loading
      ? 'Checking your Google account and access.'
      : 'Sign in with your allowlisted Google account to continue.');

  return (
    <main className="portal-loading" aria-live="polite">
      <div className="portal-loading-tools">
        <GdgMark />
        <ThemeToggle />
      </div>
      <div className="portal-loading-mark" aria-hidden="true">
        G
      </div>
      <h1>{title}</h1>
      <p>{description}</p>
      {!loading && (
        <a className="submit-button" href="/api/v1/auth/google/start">
          Continue with Google
        </a>
      )}
    </main>
  );
}

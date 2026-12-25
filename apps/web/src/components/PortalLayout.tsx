import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  FilePlus2,
  House,
  Layers3,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
  ShieldCheck,
  X,
  type LucideIcon,
} from 'lucide-react';
import { GdgMark } from './GdgMark';
import { confirmAction } from './ConfirmDialog';
import { ThemeToggle } from './ThemeToggle';
import { notifyError } from './ToastNotifications';
import { hasNavigated } from '../lib/navigation';
import { cachedSession, loadSession, type PortalSession } from '../lib/session';
import { loadWorkCounts, useWorkCounts } from '../lib/work-counts';
import { clearUnsent, countUnsent } from '../lib/unsent-list';

// Most visits are already signed in, so the sign-in page loads on demand.
const SignIn = lazy(async () => ({
  default: (await import('./SignIn')).SignIn,
}));

const ROLE_NAMES: Record<string, string> = {
  ADMIN: 'Administrator',
  COMMUNITY_LEAD: 'Community lead',
  DOMAIN_LEAD: 'Domain lead',
  MEMBER: 'Member',
};
const ROLE_PRIORITY = ['ADMIN', 'COMMUNITY_LEAD', 'DOMAIN_LEAD', 'MEMBER'];

function ProfileRoleBadge({ roles }: { roles: readonly { role: string }[] }) {
  const assignedRoles = new Set(roles.map(({ role }) => role));
  const profileRoles = ROLE_PRIORITY.filter((role) =>
    assignedRoles.has(role),
  ).map((role) => ROLE_NAMES[role]);
  if (profileRoles.length === 0) profileRoles.push('Member');
  const roleSummary = profileRoles.join(', ');

  return (
    <span
      className="profile-role-list"
      aria-label={`Assigned roles: ${roleSummary}`}
    >
      <span
        className="profile-role-chip"
        title={`Assigned roles: ${roleSummary}`}
      >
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
  const [session, setSession] = useState(cachedSession);
  const [loading, setLoading] = useState(() => !cachedSession());
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    void loadSession().then((result) => {
      if (!active) return;
      setSession(result.session);
      setMessage(result.message);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  return { session, loading, message };
}

const SHORTCUT = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘B' : 'Ctrl+B';
const SIDEBAR_KEY = 'gdg-sidebar';

/**
 * Follows the person's own choice. Until they make one, smaller laptops start
 * with the narrow sidebar so Write and Review keep their width.
 */
function useSidebarCollapse() {
  const [collapsed, setCollapsed] = useState(() => {
    const narrow = window.matchMedia('(max-width: 1180px)').matches;
    try {
      const chosen = window.localStorage.getItem(SIDEBAR_KEY);
      if (chosen) return chosen === 'collapsed';
      // Keep a choice made before this setting was renamed.
      return (
        narrow ||
        window.localStorage.getItem('gdg-sidebar-collapsed') === 'true'
      );
    } catch {
      return narrow;
    }
  });

  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    try {
      window.localStorage.setItem(SIDEBAR_KEY, next ? 'collapsed' : 'open');
    } catch {
      // The choice still applies until the page changes.
    }
  }

  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== 'b' ||
        !(event.ctrlKey || event.metaKey) ||
        event.shiftKey ||
        event.altKey ||
        // Below this width the sidebar is a menu, not a column.
        window.matchMedia('(max-width: 920px)').matches
      )
        return;
      event.preventDefault();
      toggleRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return { collapsed, toggle };
}

function useMobileSidebar() {
  const [open, setOpen] = useState(false);

  const toggleRef = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    // The page is inert until it re-renders, so wait before moving focus back.
    window.setTimeout(() => toggleRef.current?.focus());
  };

  useEffect(() => {
    if (!open) return;
    document
      .querySelector<HTMLElement>('#main-sidebar .main-nav a')
      ?.focus({ preventScroll: true });

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    // The sidebar is always visible on wide screens, so the menu must not stay
    // open behind it after a rotation or resize.
    const wide = window.matchMedia('(min-width: 921px)');
    const closeWhenWide = () => setOpen(false);

    window.addEventListener('keydown', closeOnEscape);
    wide.addEventListener('change', closeWhenWide);
    return () => {
      window.removeEventListener('keydown', closeOnEscape);
      wide.removeEventListener('change', closeWhenWide);
    };
  }, [open]);

  return {
    open,
    toggleRef,
    close,
    /** Closes without moving focus, for links that open another page. */
    hide: () => setOpen(false),
    show: () => setOpen(true),
  };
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
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    document.title = `${title} | QuestionDesk`;
  }, [title]);
  useEffect(() => {
    // A reload moves focus to the page; an in-app move has to do it here.
    if (hasNavigated()) mainRef.current?.focus({ preventScroll: true });
  }, []);
  const isAdmin = session.roles.some(
    (role) => role.role === 'ADMIN' || role.role === 'COMMUNITY_LEAD',
  );
  const isLead = session.roles.some((role) => role.role === 'DOMAIN_LEAD');
  const questionListLabel =
    isAdmin || isLead ? 'Question bank' : 'My questions';
  const { toReview, toFix } = useWorkCounts();
  useEffect(() => {
    // The workspace loads these numbers itself.
    if (active !== 'dashboard') void loadWorkCounts();
    const onFocus = () => void loadWorkCounts();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [active]);
  const links: Array<{
    id: typeof active;
    href: string;
    label: string;
    icon: LucideIcon;
    count?: number;
    countLabel?: string;
  }> = [
    {
      id: 'dashboard',
      href: '/dashboard',
      label: 'My workspace',
      icon: House,
      count: toFix,
      countLabel: 'sent back to you',
    },
    ...(isLead || isAdmin
      ? [
          {
            id: 'review' as const,
            href: '/reviews',
            label: 'Review queue',
            icon: ShieldCheck,
            count: toReview,
            countLabel: 'waiting for review',
          },
        ]
      : []),
    { id: 'bank', href: '/bank', label: questionListLabel, icon: Layers3 },
    ...(isAdmin
      ? [
          {
            id: 'admin' as const,
            href: '/admin',
            label: 'Admin console',
            icon: Settings2,
          },
        ]
      : []),
  ];
  async function signOut() {
    if (signingOut) return;
    const unsent = countUnsent(window.localStorage, session.user.id);
    if (
      unsent > 0 &&
      !(await confirmAction({
        title: 'Sign out and delete unfinished work?',
        message: `You have ${unsent === 1 ? 'an unfinished question' : `${unsent} unfinished questions`} kept only on this device. Signing out deletes ${unsent === 1 ? 'it' : 'them'}.`,
        confirmLabel: 'Sign out and delete',
        cancelLabel: 'Stay signed in',
        danger: true,
      }))
    )
      return;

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

      clearUnsent(window.localStorage, session.user.id);
      window.location.assign('/dashboard');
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
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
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
          <a className="brand" href="/dashboard" onClick={mobileSidebar.hide}>
            <GdgMark />
            <span className="rail-label brand-copy">
              <strong>QuestionDesk</strong>
              <small>GDG Recruitment</small>
            </span>
          </a>
          <button
            className="icon-button sidebar-collapse"
            type="button"
            aria-label={
              sidebar.collapsed ? 'Expand sidebar' : 'Collapse sidebar'
            }
            title={`${sidebar.collapsed ? 'Expand' : 'Collapse'} sidebar (${SHORTCUT})`}
            aria-controls="main-sidebar"
            aria-expanded={!sidebar.collapsed}
            onClick={sidebar.toggle}
          >
            {sidebar.collapsed ? (
              <PanelLeftOpen size={19} />
            ) : (
              <PanelLeftClose size={19} />
            )}
          </button>
          <button
            className="icon-button sidebar-close"
            type="button"
            aria-label="Close menu"
            onClick={mobileSidebar.close}
          >
            <X size={20} />
          </button>
        </div>

        <nav className="main-nav" aria-label="Platform sections">
          <a
            className={`nav-write ${active === 'write' ? 'nav-active' : ''}`}
            aria-current={active === 'write' ? 'page' : undefined}
            href="/questions/new"
            onClick={mobileSidebar.hide}
          >
            <FilePlus2 size={19} aria-hidden="true" />
            <span className="rail-label">Write a question</span>
          </a>
          {links.map(
            ({ id, href, label, icon: Icon, count = 0, countLabel }) => (
              <a
                key={id}
                className={active === id ? 'nav-active' : undefined}
                aria-current={active === id ? 'page' : undefined}
                href={href}
                onClick={mobileSidebar.hide}
              >
                <Icon size={19} aria-hidden="true" />
                <span className="rail-label">{label}</span>
                {count > 0 && (
                  <span className="nav-count">
                    {count > 99 ? '99+' : count}
                    <span className="sr-only"> {countLabel}</span>
                  </span>
                )}
              </a>
            ),
          )}
        </nav>

        <div className="sidebar-bottom">
          <div className="user-chip">
            <span className="avatar" aria-hidden="true">
              {session.user.displayName.slice(0, 1).toUpperCase()}
            </span>
            <span className="rail-label user-copy" title={session.user.email}>
              <strong>{session.user.displayName}</strong>
              <ProfileRoleBadge roles={session.roles} />
            </span>
          </div>
          <div className="sidebar-tools">
            <ThemeToggle />
            <button
              className="sign-out-button"
              type="button"
              disabled={signingOut}
              aria-busy={signingOut}
              onClick={() => void signOut()}
            >
              <LogOut size={18} aria-hidden="true" />
              <span className="rail-label">
                {signingOut ? 'Signing out…' : 'Sign out'}
              </span>
            </button>
          </div>
        </div>
      </aside>

      <main
        className="main-area"
        id="main-content"
        ref={mainRef}
        tabIndex={-1}
        inert={mobileSidebar.open}
      >
        <header className="topbar">
          <button
            ref={mobileSidebar.toggleRef}
            className="mobile-menu-toggle"
            type="button"
            aria-label="Open navigation menu"
            aria-controls="main-sidebar"
            aria-expanded={mobileSidebar.open}
            onClick={mobileSidebar.show}
          >
            <Menu size={21} />
          </button>
          <GdgMark compact />
          <strong>{title}</strong>
          <ThemeToggle />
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
  const opening = (
    <main className="portal-loading" role="status">
      <GdgMark />
      <p>Opening your workspace…</p>
    </main>
  );
  if (loading) return opening;
  return (
    <Suspense fallback={opening}>
      <SignIn message={message} />
    </Suspense>
  );
}

/** For someone who is signed in but whose role does not cover this page. */
export function NoAccess({ message }: { message: string }) {
  return (
    <main className="portal-loading">
      <GdgMark />
      <h1>You can’t open this page</h1>
      <p>{message}</p>
      <a className="submit-button" href="/dashboard">
        Go to my workspace
      </a>
    </main>
  );
}

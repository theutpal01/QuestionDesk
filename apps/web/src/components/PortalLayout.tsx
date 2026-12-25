import {
  lazy,
  Suspense,
  useCallback,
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
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings2,
  ShieldCheck,
  Sun,
  X,
  type LucideIcon,
} from 'lucide-react';
import { GdgMark } from './GdgMark';
import { confirmAction } from './ConfirmDialog';
import { ThemeToggle, useTheme } from './ThemeToggle';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Kbd } from '@/components/ui/kbd';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarSeparator,
  useSidebar,
} from '@/components/ui/sidebar';
import { notifyError } from './ToastNotifications';
import { hasNavigated } from '../lib/navigation';
import { cachedSession, loadSession, type PortalSession } from '../lib/session';
import { loadWorkCounts, useWorkCounts } from '../lib/work-counts';
import { clearUnsent, countUnsent } from '../lib/unsent-list';
import { Button, ButtonLink } from './Button';

// Most visits are already signed in, so the sign-in page loads on demand.
const SignIn = lazy(async () => ({
  default: (await import('./SignIn')).SignIn,
}));

const QuickJump = lazy(async () => ({
  default: (await import('./QuickJump')).QuickJump,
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

const isApple = /Mac|iPhone|iPad/.test(navigator.platform);
const SHORTCUT = isApple ? '⌘B' : 'Ctrl+B';
const JUMP_SHORTCUT = isApple ? '⌘K' : 'Ctrl+K';
const SIDEBAR_KEY = 'gdg-sidebar';

/**
 * Follows the person's own choice. Until they make one, smaller laptops start
 * with the narrow sidebar so Write and Review keep their width.
 */
function useSidebarChoice() {
  const [open, setOpen] = useState(() => {
    const narrow = window.matchMedia('(max-width: 1180px)').matches;
    try {
      const chosen = window.localStorage.getItem(SIDEBAR_KEY);
      if (chosen) return chosen !== 'collapsed';
      // Keep a choice made before this setting was renamed.
      return !(
        narrow ||
        window.localStorage.getItem('gdg-sidebar-collapsed') === 'true'
      );
    } catch {
      return !narrow;
    }
  });
  const choose = useCallback((next: boolean) => {
    setOpen(next);
    try {
      window.localStorage.setItem(SIDEBAR_KEY, next ? 'open' : 'collapsed');
    } catch {
      // The choice still applies until the page changes.
    }
  }, []);
  return [open, choose] as const;
}

type SectionId = 'dashboard' | 'write' | 'review' | 'bank' | 'admin';
type NavLink = {
  id: SectionId;
  href: string;
  label: string;
  icon: LucideIcon;
  count?: number;
  countLabel?: string;
};

function PortalSidebar({
  session,
  active,
  links,
  signingOut,
  onSignOut,
  onSearch,
}: {
  session: PortalSession;
  active: SectionId;
  links: NavLink[];
  signingOut: boolean;
  onSignOut: () => void;
  onSearch: () => void;
}) {
  const { open, isMobile, setOpenMobile, toggleSidebar } = useSidebar();
  const { theme, toggle: toggleTheme } = useTheme();
  const hideMenu = () => setOpenMobile(false);
  const toggleLabel = isMobile
    ? 'Close menu'
    : open
      ? 'Collapse sidebar'
      : 'Expand sidebar';
  const themeLabel = `${theme === 'dark' ? 'Light' : 'Dark'} mode`;

  return (
    <Sidebar collapsible="icon" className="sidebar">
      <SidebarHeader className="flex-row items-center justify-between p-3 group-data-[collapsible=icon]:flex-col">
        <a className="brand" href="/dashboard" onClick={hideMenu}>
          <GdgMark />
          <span className="brand-copy group-data-[collapsible=icon]:sr-only">
            <strong>QuestionDesk</strong>
            <small>GDG Recruitment</small>
          </span>
        </a>
        <Button
          variant="quiet"
          size="icon"
          aria-label={toggleLabel}
          title={isMobile ? undefined : `${toggleLabel} (${SHORTCUT})`}
          onClick={toggleSidebar}
        >
          {isMobile ? <X /> : open ? <PanelLeftClose /> : <PanelLeftOpen />}
        </Button>
      </SidebarHeader>

      <SidebarContent>
        <nav className="main-nav px-3 py-1" aria-label="Platform sections">
          <SidebarMenu>
            {!isMobile && (
              <SidebarMenuItem>
                <SidebarMenuButton
                  tooltip={`Search (${JUMP_SHORTCUT})`}
                  aria-haspopup="dialog"
                  onClick={onSearch}
                >
                  <Search aria-hidden="true" />
                  <span className="group-data-[collapsible=icon]:sr-only">
                    Search
                  </span>
                  <Kbd className="ml-auto group-data-[collapsible=icon]:hidden">
                    {JUMP_SHORTCUT}
                  </Kbd>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            <SidebarMenuItem className="mb-3">
              <SidebarMenuButton
                asChild
                variant="outline"
                isActive={active === 'write'}
                tooltip="Write a question"
              >
                <a
                  href="/questions/new"
                  aria-current={active === 'write' ? 'page' : undefined}
                  onClick={hideMenu}
                >
                  <FilePlus2
                    className="text-primary-strong"
                    aria-hidden="true"
                  />
                  <span className="group-data-[collapsible=icon]:sr-only">
                    Write a question
                  </span>
                </a>
              </SidebarMenuButton>
            </SidebarMenuItem>
            {links.map(
              ({ id, href, label, icon: Icon, count = 0, countLabel }) => (
                <SidebarMenuItem key={id}>
                  <SidebarMenuButton
                    asChild
                    isActive={active === id}
                    tooltip={
                      count > 0 ? `${label}: ${count} ${countLabel}` : label
                    }
                  >
                    <a
                      href={href}
                      aria-current={active === id ? 'page' : undefined}
                      onClick={hideMenu}
                    >
                      <Icon aria-hidden="true" />
                      <span className="group-data-[collapsible=icon]:sr-only">
                        {label}
                      </span>
                      {count > 0 && (
                        <span className="nav-count">
                          {count > 99 ? '99+' : count}
                          <span className="sr-only"> {countLabel}</span>
                        </span>
                      )}
                    </a>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ),
            )}
          </SidebarMenu>
        </nav>
      </SidebarContent>

      <SidebarFooter className="p-3">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton tooltip={themeLabel} onClick={toggleTheme}>
              {theme === 'dark' ? <Sun /> : <Moon />}
              <span className="group-data-[collapsible=icon]:sr-only">
                {themeLabel}
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip="Sign out"
              disabled={signingOut}
              aria-busy={signingOut}
              onClick={onSignOut}
            >
              <LogOut />
              <span className="group-data-[collapsible=icon]:sr-only">
                {signingOut ? 'Signing out…' : 'Sign out'}
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <SidebarSeparator className="mx-0" />
        <div
          className="flex items-center gap-2.5 px-1.5 pt-1 group-data-[collapsible=icon]:justify-center"
          title={`${session.user.displayName}, ${session.user.email}`}
        >
          <Avatar>
            <AvatarFallback aria-hidden="true">
              {session.user.displayName.slice(0, 1).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <span className="user-copy group-data-[collapsible=icon]:sr-only">
            <strong>{session.user.displayName}</strong>
            <ProfileRoleBadge roles={session.roles} />
          </span>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}

export function PortalLayout({
  session,
  active,
  children,
  title,
}: {
  session: PortalSession;
  active: SectionId;
  title: string;
  children: ReactNode;
}) {
  const [signingOut, setSigningOut] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useSidebarChoice();
  const mainRef = useRef<HTMLElement>(null);
  // Null until first used, so its code loads only when someone searches.
  const [searching, setSearching] = useState<boolean | null>(null);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== 'k' ||
        !(event.ctrlKey || event.metaKey) ||
        event.shiftKey ||
        event.altKey
      )
        return;
      event.preventDefault();
      // An open form or question comes first.
      if (document.querySelector('[role="dialog"], [role="alertdialog"]'))
        return;
      setSearching(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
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
  const links: NavLink[] = [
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

  return (
    <SidebarProvider open={sidebarOpen} onOpenChange={setSidebarOpen}>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <PortalSidebar
        session={session}
        active={active}
        links={links}
        signingOut={signingOut}
        onSignOut={() => void signOut()}
        onSearch={() => setSearching(true)}
      />
      {searching !== null && (
        <Suspense fallback={null}>
          <QuickJump
            open={searching}
            onOpenChange={setSearching}
            isAdmin={isAdmin}
            pages={[
              {
                href: '/questions/new',
                label: 'Write a question',
                icon: FilePlus2,
              },
              ...links.map(({ href, label, icon }) => ({ href, label, icon })),
            ]}
          />
        </Suspense>
      )}
      <SidebarInset
        className="main-area min-w-0"
        id="main-content"
        ref={mainRef}
        tabIndex={-1}
      >
        <header className="topbar">
          <MenuButton />
          <GdgMark compact />
          <strong>{title}</strong>
          <Button
            variant="quiet"
            size="icon"
            aria-label="Search or jump to"
            aria-haspopup="dialog"
            onClick={() => setSearching(true)}
          >
            <Search className="size-5" />
          </Button>
          <ThemeToggle />
        </header>
        {children}
      </SidebarInset>
    </SidebarProvider>
  );
}

function MenuButton() {
  const { openMobile, setOpenMobile } = useSidebar();
  return (
    <Button
      variant="quiet"
      size="icon"
      className="text-foreground"
      data-slot="sidebar-trigger"
      aria-label="Open navigation menu"
      aria-expanded={openMobile}
      onClick={() => setOpenMobile(true)}
    >
      <Menu className="size-5" />
    </Button>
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
      <ButtonLink variant="primary" href="/dashboard">
        Go to my workspace
      </ButtonLink>
    </main>
  );
}

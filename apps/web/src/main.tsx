import {
  lazy,
  startTransition,
  StrictMode,
  Suspense,
  useEffect,
  useState,
} from 'react';
import { createRoot } from 'react-dom/client';
import { ButtonLink } from './components/Button';
import { PortalLoading } from './components/PortalLayout';
import { ConfirmDialogHost } from './components/ConfirmDialog';
import { PortalToaster } from './components/ToastNotifications';
import { listenForNavigation } from './lib/navigation';
import './theme.css';
import './styles.css';

const loadAuthoring = () => import('./pages/AuthoringPage');
const loadReview = () => import('./pages/ReviewPage');
const loadBank = () => import('./pages/QuestionBankPage');
const loadDashboard = () => import('./pages/DashboardPage');

const AuthoringPage = lazy(async () => ({
  default: (await loadAuthoring()).AuthoringPage,
}));
const ReviewPage = lazy(async () => ({
  default: (await loadReview()).ReviewPage,
}));
const QuestionBankPage = lazy(async () => ({
  default: (await loadBank()).QuestionBankPage,
}));
const DashboardPage = lazy(async () => ({
  default: (await loadDashboard()).DashboardPage,
}));
const AdminPage = lazy(async () => ({
  default: (await import('./pages/AdminPage')).AdminPage,
}));
const MembershipPage = lazy(async () => ({
  default: (await import('./pages/MembershipPage')).MembershipPage,
}));

// A deploy replaces page files. Reload once to pick up the new ones.
window.addEventListener('vite:preloadError', (event) => {
  const lastReload = Number(sessionStorage.getItem('gdg-chunk-reload'));
  if (Date.now() - lastReload < 10_000) return;
  event.preventDefault();
  sessionStorage.setItem('gdg-chunk-reload', String(Date.now()));
  window.location.reload();
});

function currentPath() {
  if (window.location.pathname === '/')
    window.history.replaceState(null, '', '/dashboard');
  return window.location.pathname;
}

function Page({ path }: { path: string }) {
  if (path === '/dashboard') return <DashboardPage />;
  if (path === '/reviews') return <ReviewPage />;
  if (path === '/bank') return <QuestionBankPage />;
  if (path === '/admin') return <AdminPage />;
  if (path === '/membership') return <MembershipPage />;
  if (
    /^\/questions\/(new|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(path)
  )
    return <AuthoringPage />;
  return (
    <main className="portal-loading">
      <h1>Page not found</h1>
      <p>Check the link, or go back to your workspace.</p>
      <ButtonLink variant="primary" href="/dashboard">
        Go to my workspace
      </ButtonLink>
    </main>
  );
}

function App() {
  // `visit` gives each move a fresh page, even to the address already open.
  const [route, setRoute] = useState(() => ({ path: currentPath(), visit: 0 }));

  useEffect(
    () =>
      listenForNavigation(() => {
        startTransition(() =>
          setRoute(({ visit }) => ({ path: currentPath(), visit: visit + 1 })),
        );
      }),
    [],
  );
  useEffect(() => {
    if (route.visit > 0) window.scrollTo({ top: 0 });
  }, [route]);
  useEffect(() => {
    // Fetch the everyday pages early so opening them is immediate.
    const timer = window.setTimeout(() => {
      for (const load of [loadAuthoring, loadReview, loadBank, loadDashboard])
        load().catch(() => undefined);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <Suspense fallback={<PortalLoading loading message="" />}>
      <Page key={route.visit} path={route.path} />
    </Suspense>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <ConfirmDialogHost />
    <PortalToaster />
  </StrictMode>,
);

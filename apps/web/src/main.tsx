import React from 'react';
import { createRoot } from 'react-dom/client';
import { AuthoringPage } from './pages/AuthoringPage';
import { ReviewPage } from './pages/ReviewPage';
import { AdminPage } from './pages/AdminPage';
import { QuestionBankPage } from './pages/QuestionBankPage';
import { DashboardPage } from './pages/DashboardPage';
import { MembershipPage } from './pages/MembershipPage';
import { PortalToaster } from './components/ToastNotifications';
import './styles.css';

if (window.location.pathname === '/') {
  window.history.replaceState(null, '', '/dashboard');
}

const path = window.location.pathname;
const isQuestionRoute =
  path === '/questions/new' ||
  /^\/questions\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(path);
const page =
  path === '/reviews' ? (
    <ReviewPage />
  ) : path === '/admin' ? (
    <AdminPage />
  ) : path === '/bank' ? (
    <QuestionBankPage />
  ) : path === '/dashboard' ? (
    <DashboardPage />
  ) : path === '/membership' ? (
    <MembershipPage />
  ) : isQuestionRoute ? (
    <AuthoringPage />
  ) : (
    <main className="page-shell">
      <section className="portal-card">
        <h1>Page not found</h1>
        <p>This page does not exist or the link is incorrect.</p>
        <a className="submit-button" href="/dashboard">Go to dashboard</a>
      </section>
    </main>
  );
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {page}
    <PortalToaster />
  </React.StrictMode>,
);

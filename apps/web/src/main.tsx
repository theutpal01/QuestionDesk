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
  ) : (
    <AuthoringPage />
  );
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {page}
    <PortalToaster />
  </React.StrictMode>,
);

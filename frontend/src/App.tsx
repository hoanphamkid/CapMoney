import { useState } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { WelcomeDialog } from './components/WelcomeDialog';
import { useAuth } from './contexts/AuthContext';
import { AuthPage, RequireAdmin, RequireAuth } from './pages/AuthPage';
import { PasswordRecoveryPage } from './pages/PasswordRecoveryPage';
import { AdminPage } from './pages/AdminPage';
import { DashboardPage } from './pages/DashboardPage';
import { CalendarPage } from './pages/CalendarPage';
import { TransactionsPage } from './pages/TransactionsPage';
import { LoansPage } from './pages/LoansPage';
import { SettingsPage } from './pages/SettingsPage';
import { SyncPage } from './pages/SyncPage';
import { ToolkitPage } from './pages/ToolkitPage';

export function App() {
  const { user, loading } = useAuth();
  const { pathname } = useLocation();
  const [welcomeOpen, setWelcomeOpen] = useState(true);
  const [reminderHandledBy, setReminderHandledBy] = useState<string>();
  const isCalendar = /^\/app(?:\/calendar)?\/?$/i.test(pathname);
  const onEntryReminderHandled = user && reminderHandledBy !== user.id ? (shown: boolean) => {
    setReminderHandledBy(user.id);
    if (shown) setWelcomeOpen(false);
  } : undefined;
  const isPasswordRecovery = pathname === '/forgot-password' || pathname === '/reset-password';
  const showWelcome = welcomeOpen && !loading && !isPasswordRecovery && !(isCalendar && onEntryReminderHandled);
  const calendarPage = <CalendarPage onEntryReminderHandled={onEntryReminderHandled} />;

  return (
    <>
      <Routes>
        <Route path="/login" element={<AuthPage mode="login" />} />
        <Route path="/register" element={<AuthPage mode="register" />} />
        <Route path="/forgot-password" element={<PasswordRecoveryPage key="forgot-password" />} />
        <Route path="/reset-password" element={<PasswordRecoveryPage key="reset-password" reset />} />
        <Route element={<RequireAuth><AppShell><Outlet /></AppShell></RequireAuth>}>
          <Route path="/admin" element={<RequireAdmin><AdminPage /></RequireAdmin>} />
          <Route path="/app">
            <Route index element={calendarPage} />
            <Route path="calendar" element={calendarPage} />
            <Route path="dashboard" element={<DashboardPage />} />
            <Route path="toolkit" element={<ToolkitPage />} />
            <Route path="wallets" element={<Navigate to="/app/transactions" replace />} />
            <Route path="transactions" element={<TransactionsPage />} />
            <Route path="loans" element={<LoansPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="sync" element={<SyncPage />} />
            <Route path="*" element={<Navigate to="/app" replace />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
      {showWelcome && <WelcomeDialog onDismiss={() => setWelcomeOpen(false)} />}
    </>
  );
}

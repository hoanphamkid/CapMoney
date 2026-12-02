import { Navigate, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { AuthLayout } from '../components/AuthLayout';
import { AuthForm } from '../components/AuthForm';
import { useAuth } from '../contexts/AuthContext';

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (!loading && user) return <Navigate to={user.role === 'admin' ? '/admin' : location.state?.from ?? '/app'} replace />;
  return <AuthLayout mode={mode}><AuthForm mode={mode} /></AuthLayout>;
}

export function RequireAuth({ children }: { children: ReactNode }) { const { user, loading } = useAuth(); const location = useLocation(); if (loading) return <div className="page-loading"><span className="loading-mark" /></div>; if (!user) return <Navigate to="/login" state={{ from: location.pathname + location.search }} replace />; return children; }

export function RequireAdmin({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return user?.role === 'admin' ? children : <Navigate to="/app" replace />;
}

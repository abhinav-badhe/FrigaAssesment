import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Routes, Route, Outlet } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './api/http';
import { AuthProvider, useAuth } from './providers/AuthProvider';
import './styles.css';

const AuthPage = lazy(async () => ({ default: (await import('./pages/AuthPage')).AuthPage }));
const WorkspacePage = lazy(async () => ({
  default: (await import('./pages/WorkspacePage')).WorkspacePage,
}));

function ProtectedRoute() {
  return useAuth().session ? <Outlet /> : <Navigate to="/login" replace />;
}
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <Suspense
            fallback={
              <main className="center" role="status">
                Loading…
              </main>
            }
          >
            <Routes>
              <Route path="/login" element={<AuthPage key="login" />} />
              <Route path="/register" element={<AuthPage key="signup" signup />} />
              <Route element={<ProtectedRoute />}>
                <Route path="/" element={<WorkspacePage />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);

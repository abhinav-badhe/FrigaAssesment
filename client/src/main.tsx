import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Routes, Route } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider, useTheme } from 'next-themes';
import { Tooltip } from 'radix-ui';
import { Toaster } from 'sonner';
import { queryClient } from './api/http';
import { AuthProvider, useAuth } from './providers/AuthProvider';
import { Layout } from './components/Layout';
import { Loading } from './components/Common';
import './styles.css';

const AuthPage = lazy(async () => ({ default: (await import('./pages/AuthPage')).AuthPage }));
const Team = lazy(async () => ({ default: (await import('./pages/WorkspacePage')).WorkspacePage }));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Queue = lazy(() => import('./pages/Queue'));
const Details = lazy(() => import('./pages/Details'));
const Report = lazy(() => import('./pages/Report'));
const Services = lazy(() => import('./pages/Services'));
const ServiceDetails = lazy(async () => ({
  default: (await import('./pages/Services')).ServiceDetails,
}));

function ProtectedRoute() {
  return useAuth().session ? <Layout /> : <Navigate to="/login" replace />;
}
function App() {
  const { resolvedTheme } = useTheme();
  return (
    <Tooltip.Provider delayDuration={250}>
      <Toaster
        theme={resolvedTheme === 'dark' ? 'dark' : 'light'}
        position="bottom-right"
        toastOptions={{
          classNames: {
            toast: '!font-sans !rounded-lg !bg-surface !text-foreground !border-border',
          },
        }}
      />
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <AuthProvider>
            <Suspense fallback={<Loading />}>
              <Routes>
                <Route path="/login" element={<AuthPage key="login" />} />
                <Route path="/register" element={<AuthPage key="register" signup />} />
                <Route element={<ProtectedRoute />}>
                  <Route path="/" element={<Dashboard />} />
                  <Route path="/incidents" element={<Queue />} />
                  <Route path="/incidents/new" element={<Report />} />
                  <Route path="/incidents/:id" element={<Details />} />
                  <Route path="/services" element={<Services />} />
                  <Route path="/services/:id" element={<ServiceDetails />} />
                  <Route path="/team" element={<Team />} />
                </Route>
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </AuthProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </Tooltip.Provider>
  );
}
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
      <App />
    </ThemeProvider>
  </StrictMode>,
);

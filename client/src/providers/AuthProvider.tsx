import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, queryClient, restoreSession, type Session, type Credentials } from '../api/http';

type AuthState = {
  session: Session | null;
  signIn: (values: Credentials) => Promise<void>;
  signOut: () => Promise<void>;
};
const AuthContext = createContext<AuthState | null>(null);
const key = ['session'];
function clear() {
  // Keep the active session observer attached so protected routes redirect immediately.
  void queryClient.cancelQueries({ queryKey: key });
  queryClient.setQueryData(key, null);
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== key[0] });
}
export function AuthProvider({ children }: { children: ReactNode }) {
  const auth = useQuery({
    queryKey: key,
    queryFn: restoreSession,
    refetchInterval: 60000,
    staleTime: 0,
  });
  useEffect(() => {
    const request = api.interceptors.request.use((config) => {
      const session = queryClient.getQueryData<Session>(key);
      if (session && config.method !== 'get') config.headers.set('X-CSRF-Token', session.csrfToken);
      return config;
    });
    const response = api.interceptors.response.use(
      (r) => r,
      (error) => {
        if (
          error.response?.status === 401 &&
          !['/auth/login', '/auth/me'].includes(error.config?.url)
        )
          clear();
        return Promise.reject(error);
      },
    );
    return () => {
      api.interceptors.request.eject(request);
      api.interceptors.response.eject(response);
    };
  }, []);
  async function signIn({ email, password }: Credentials) {
    const result = await api.post<{ data: Session }>('/auth/login', { email, password });
    await queryClient.cancelQueries({ queryKey: key });
    queryClient.setQueryData(key, result.data.data);
  }
  async function signOut() {
    await api.post('/auth/logout');
    clear();
  }
  if (auth.isPending)
    return (
      <main className="center" role="status">
        Checking session…
      </main>
    );
  if (auth.isError)
    return (
      <main className="center">
        <p role="alert">Unable to verify your session. Check the API and database connection.</p>
        <button onClick={() => void auth.refetch()}>Retry</button>
      </main>
    );
  return (
    <AuthContext.Provider value={{ session: auth.data, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}
export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('Missing authentication provider');
  return value;
}

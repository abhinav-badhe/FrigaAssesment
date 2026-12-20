import axios from 'axios';
import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { networkMode: 'always', retry: false, staleTime: 30000 },
    mutations: { networkMode: 'always', retry: false },
  },
});
export const api = axios.create({ baseURL: '/api/v1', timeout: 12000 });
export function errorMessage(error: unknown) {
  if (axios.isAxiosError(error)) {
    if (!error.response) return 'Cannot reach IncidentFlow. Check your connection and try again.';
    const status = error.response.status;
    if (status >= 500) return 'Service unavailable. Try again shortly.';
    if (status === 429) return 'Too many requests. Wait a moment and try again.';
    const detail = error.response.data?.error;
    if (typeof detail?.requestId === 'string' && typeof detail?.message === 'string')
      return detail.message;
    if (status === 403) return 'You do not have permission to perform this action.';
    if (status === 404) return 'This record could not be found.';
  }
  return 'Something went wrong. Please try again.';
}
export type Role = 'ADMIN' | 'ENGINEER' | 'VIEWER';
export type Session = {
  user: { id: string; email: string; role: Role; name: string };
  csrfToken: string;
};
export type Credentials = { email: string; password: string; name?: string };
export async function restoreSession() {
  try {
    return (await api.get<{ data: Session }>('/auth/me')).data.data;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 401) return null;
    throw error;
  }
}

import axios from 'axios';
import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 30000 }, mutations: { retry: false } },
});
export const api = axios.create({ baseURL: '/api/v1', timeout: 12000 });
export function errorMessage(error: unknown) {
  if (axios.isAxiosError(error)) {
    if (!error.response) return 'Cannot reach IncidentFlow. Check your connection and try again.';
    const message: unknown = error.response.data?.error?.message;
    if (typeof message === 'string') return message;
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

import { useQuery } from '@tanstack/react-query';
import { api, type Role } from '../api/http';
import { getServices, type Page } from '../api/incidents';
import { useAuth } from '../providers/AuthProvider';

export type Member = { id: string; name: string; role?: Role };
export async function getMembers(page: number, limit: number, signal?: AbortSignal) {
  return (await api.get<Page<Member>>('/users', { params: { page, limit }, signal })).data;
}
async function all<T>(load: (page: number) => Promise<Page<T>>) {
  const entries: T[] = [];
  for (let page = 1; ; page++) {
    const { data, meta } = await load(page);
    entries.push(...data);
    if (!data.length || entries.length >= meta.total) return entries;
  }
}
export function useDirectory() {
  const { session } = useAuth();
  const members = useQuery({
    queryKey: ['members', session?.user.id],
    queryFn: ({ signal }) => all((page) => getMembers(page, 100, signal)),
  });
  const services = useQuery({
    queryKey: ['services', 'options'],
    queryFn: ({ signal }) => all((page) => getServices({ page, limit: 100 }, signal)),
  });
  return {
    members,
    services,
    owners: members.data?.filter((m) => m.role !== 'VIEWER') ?? [],
    person: (id: string | null) =>
      id ? (members.data?.find((m) => m.id === id)?.name ?? 'User ' + id.slice(-6)) : 'Unassigned',
    service: (id: string) =>
      services.data?.find((s) => s.id === id)?.name ?? 'Service ' + id.slice(-6),
  };
}

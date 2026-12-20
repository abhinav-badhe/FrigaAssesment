import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  assignIncident,
  createService,
  getDashboard,
  getIncident,
  getIncidents,
  getService,
  getServices,
  reportIncident,
  transitionIncident,
  type IncidentFilters,
  type Pagination,
} from '../api/incidents';

export function useIncidents(params: IncidentFilters = {}) {
  return useQuery({
    queryKey: ['incidents', 'list', params],
    queryFn: ({ signal }) => getIncidents(params, signal),
    refetchInterval: 60000,
  });
}
export function useIncident(id: string) {
  return useQuery({
    queryKey: ['incidents', id],
    queryFn: ({ signal }) => getIncident(id, signal),
    enabled: !!id,
  });
}
export function useServices(params: Pagination = {}) {
  return useQuery({
    refetchInterval: 60000,
    queryKey: ['services', 'list', params],
    queryFn: ({ signal }) => getServices(params, signal),
  });
}
export function useService(id: string) {
  return useQuery({
    refetchInterval: 60000,
    queryKey: ['services', id],
    queryFn: ({ signal }) => getService(id, signal),
    enabled: !!id,
  });
}
export function useDashboard() {
  return useQuery({
    queryKey: ['dashboard'],
    queryFn: ({ signal }) => getDashboard(signal),
    refetchInterval: 60000,
  });
}
export function useIncidentActions() {
  const client = useQueryClient();
  async function refresh() {
    await Promise.all(
      ['incidents', 'services', 'dashboard'].map((key) =>
        client.invalidateQueries({ queryKey: [key] }),
      ),
    );
  }
  const report = useMutation({ mutationFn: reportIncident, onSuccess: refresh });
  const assign = useMutation({ mutationFn: assignIncident, onSuccess: refresh });
  const transition = useMutation({ mutationFn: transitionIncident, onSuccess: refresh });
  const addService = useMutation({ mutationFn: createService, onSuccess: refresh });
  return { report, assign, transition, addService };
}

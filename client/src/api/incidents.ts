import { api } from './http';

export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type Status = 'OPEN' | 'INVESTIGATING' | 'IDENTIFIED' | 'MONITORING' | 'RESOLVED';
export type Source = 'MANUAL' | 'AUTOMATIC';
export type Pagination = { page?: number; limit?: number };
export type Page<T> = { data: T[]; meta: { page: number; limit: number; total: number } };
export type IncidentFilters = Pagination & {
  q?: string;
  severity?: Severity;
  status?: Status;
  serviceId?: string;
  assigneeId?: string;
  source?: Source;
  overdue?: boolean;
  active?: boolean;
  sort?: 'createdAt' | 'updatedAt' | 'dueAt' | 'code';
  order?: 'asc' | 'desc';
};
export type IncidentReport = {
  title: string;
  description: string;
  severity: Severity;
  serviceId: string;
};
export type IncidentRow = Omit<IncidentReport, 'description'> & {
  id: string;
  code: string;
  source: Source;
  simulated?: boolean;
  status: Status;
  reporterId: string | null;
  assigneeId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  dueAt: string;
  resolvedAt: string | null;
  remainingMs: number | null;
  resolutionMs: number | null;
  overdue: boolean;
  breached: boolean | null;
};
export type TimelineEvent = {
  type: 'OPENED' | 'ASSIGNED' | 'TRANSITIONED' | 'RECOVERED' | 'RELAPSED';
  actorType: 'USER' | 'SYSTEM';
  actorId: string | null;
  at: string;
  from: Status | null;
  to: Status;
  previousAssigneeId: string | null;
  assigneeId: string | null;
  note?: string;
};
export type Incident = IncidentRow & {
  description: string;
  rootCause: string | null;
  resolution: string | null;
  firstFailureAt: string | null;
  recoveryConfirmedAt: string | null;
  events: TimelineEvent[];
};
export type Assignment = { assigneeId: string; expectedVersion: number };
export type Transition = { expectedVersion: number } & (
  | { to: 'INVESTIGATING'; note?: string }
  | { to: 'IDENTIFIED'; diagnosis: string }
  | { to: 'MONITORING'; mitigation: string }
  | { to: 'RESOLVED'; rootCause: string; resolution: string }
);
export type Metrics = {
  total: number;
  active: number;
  resolved: number;
  activeCritical: number;
  overdue: number;
  historicalBreaches: number;
  slaCompliancePercent: number | null;
  mttrMinutes: number | null;
};
export type Service = {
  id: string;
  name: string;
  description: string;
  createdBy: string;
  createdAt: string;
  health: 'UNMONITORED' | 'UNKNOWN' | 'HEALTHY' | 'DEGRADED' | 'FAILED' | 'DOWN';
  stats: Metrics;
};
type Bucket = { name: string; count: number };
export type Dashboard = Metrics & {
  asOf: string;
  totalServices: number;
  bySeverity: Bucket[];
  byStatus: Bucket[];
  byService: (Bucket & { id: string })[];
  daily: Bucket[];
  recentActivity: { incidentId: string; code: string; title: string; event: TimelineEvent }[];
};
type Data<T> = { data: T };
export async function getServices(params: Pagination = {}, signal?: AbortSignal) {
  return (await api.get<Page<Service>>('/services', { params, signal })).data;
}
export async function getService(id: string, signal?: AbortSignal) {
  return (await api.get<Data<Service>>('/services/' + id, { signal })).data.data;
}
export async function createService(input: { name: string; description?: string }) {
  return (await api.post<Data<Service>>('/services', input)).data.data;
}
export async function getIncidents(params: IncidentFilters = {}, signal?: AbortSignal) {
  return (await api.get<Page<IncidentRow>>('/incidents', { params, signal })).data;
}
export async function getIncident(id: string, signal?: AbortSignal) {
  return (await api.get<Data<Incident>>('/incidents/' + id, { signal })).data.data;
}
// Generate the key once per form submission and retain it through network retries.
export async function reportIncident({ input, key }: { input: IncidentReport; key: string }) {
  return (
    await api.post<Data<Incident>>('/incidents', input, { headers: { 'Idempotency-Key': key } })
  ).data.data;
}
export async function assignIncident({ id, input }: { id: string; input: Assignment }) {
  return (await api.patch<Data<Incident>>('/incidents/' + id + '/assignment', input)).data.data;
}
export async function transitionIncident({ id, input }: { id: string; input: Transition }) {
  return (await api.post<Data<Incident>>('/incidents/' + id + '/transitions', input)).data.data;
}
export async function getDashboard(signal?: AbortSignal) {
  return (await api.get<Data<Dashboard>>('/dashboard', { signal })).data.data;
}

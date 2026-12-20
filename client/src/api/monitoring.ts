import { api } from './http';
import type { Service } from './incidents';
export type Mode = 'healthy' | 'slow' | 'error' | 'timeout';
export type Sample = {
  missedBefore: number;
  slot: string;
  checkedAt: string;
  result: 'HEALTHY' | 'DEGRADED' | 'FAILED' | 'UNKNOWN';
  durationMs?: number;
  httpStatus?: number;
  failureKind?: 'HTTP' | 'TIMEOUT' | 'CONNECTION';
};
export type Health = {
  serviceId: string;
  enabled: boolean;
  simulated: boolean;
  stale: boolean;
  health: Service['health'];
  mode: Mode | null;
  intervalSeconds: number;
  failures: number;
  successes: number;
  lastCheckedAt: string | null;
  sampleCount: number;
  availability: number | null;
  averageLatencyMs: number | null;
  incident: { id: string; code: string; recovered: boolean } | null;
  history: Sample[];
};
export async function getHealth(id: string, signal: AbortSignal) {
  return (await api.get<{ data: Health }>('/services/' + id + '/health', { signal })).data.data;
}
export async function simulate(id: string, mode: Mode) {
  return (
    await api.post<{ data: { serviceId: string; mode: Mode } }>(
      '/demo/services/' + id + '/simulation',
      { mode },
    )
  ).data.data;
}

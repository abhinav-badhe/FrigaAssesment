import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Activity, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { getHealth, simulate, type Mode, type Sample } from '../api/monitoring';
import { useAuth } from '../providers/AuthProvider';
import { Badge, Failure, Loading } from './Common';
import { Button, Card, Select, Modal } from './ui/primitives';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from './ui/table';
import { human } from '../lib/format';

function timestamp(value: string) {
  return new Date(value).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
function latency(ms?: number | null) {
  return ms == null ? '—' : ms + ' ms';
}
function reason(s: Sample) {
  if (s.failureKind === 'TIMEOUT') return 'Timed out';
  if (s.failureKind === 'CONNECTION') return 'Connection failed';
  return s.httpStatus ? 'HTTP ' + s.httpStatus : '—';
}
function Simulator({ id, mode }: { id: string; mode: Mode }) {
  const [choice, setChoice] = useState<Mode>('error');
  const [confirm, setConfirm] = useState(false);
  const client = useQueryClient();
  const change = useMutation({
    mutationFn: (next: Mode) => simulate(id, next),
    onSuccess: async (response) => {
      setConfirm(false);
      toast.success(response.mode === 'healthy' ? 'Simulator restored' : 'Simulation updated', {
        duration: 1600,
      });
      await client.invalidateQueries({ queryKey: ['health', id] });
    },
  });
  return (
    <div className="space-y-3 border-t border-border pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3>Local simulator · {human(mode)}</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Only this local handler changes, starting with the next check.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label="Simulation mode"
            className="w-auto"
            disabled={change.isPending}
            value={choice}
            onChange={(e) => setChoice(e.target.value as Mode)}
          >
            <option value="error">HTTP 503</option>
            <option value="timeout">Timeout</option>
            <option value="slow">Slow response</option>
          </Select>
          <Button
            disabled={change.isPending || choice === mode}
            onClick={() => {
              change.reset();
              setConfirm(true);
            }}
          >
            {choice === 'slow' ? 'Simulate delay' : 'Simulate outage'}
          </Button>
          {mode !== 'healthy' && (
            <Button
              variant="default"
              disabled={change.isPending}
              onClick={() => change.mutate('healthy')}
            >
              Restore service
            </Button>
          )}
        </div>
      </div>
      {change.isError && !confirm && <Failure error={change.error} />}
      {confirm && (
        <Modal
          title={choice === 'slow' ? 'Simulate delay' : 'Simulate outage'}
          description="Only the local demo handler changes. Three consecutive failures open one simulated incident. Restore the service to begin recovery."
          onClose={() => setConfirm(false)}
          busy={change.isPending}
        >
          {change.isError && <Failure error={change.error} />}
          <div className="flex justify-end gap-2">
            <Button disabled={change.isPending} onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button
              variant="default"
              disabled={change.isPending}
              onClick={() => change.mutate(choice)}
            >
              Start simulation
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
export function MonitorPanel({ id }: { id: string }) {
  const { session } = useAuth();
  const query = useQuery({
    queryKey: ['health', id],
    queryFn: ({ signal }) => getHealth(id, signal),
    refetchInterval: (q) =>
      q.state.data?.enabled ? Math.max(5000, q.state.data.intervalSeconds * 2000) : 60000,
  });
  if (query.isPending) return <Loading />;
  if (query.isError) return <Failure error={query.error} retry={query.refetch} />;
  const d = query.data;
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2">
          <Activity size={18} className="text-link" />
          Monitoring
        </h2>
        <span className="text-xs text-muted-foreground">
          {d.simulated ? 'Local demo · ' : ''}
          {d.enabled ? 'Every ' + d.intervalSeconds + 's' : 'Checks disabled'}
        </span>
      </div>
      {d.stale && (
        <p role="status" className="flex items-center gap-2 text-[13px] text-caution">
          <TriangleAlert size={16} />
          Stale data · Two or more checks missed
        </p>
      )}
      <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {Object.entries({
          'Availability · 24h': d.availability === null ? '—' : d.availability + '%',
          'Completed checks · 24h': d.sampleCount,
          'Avg. successful latency': latency(d.averageLatencyMs),
          'Latest check': d.lastCheckedAt ? timestamp(d.lastCheckedAt) : '—',
        }).map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 font-mono text-sm font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <div
        className="flex flex-wrap items-center gap-2 text-[13px] empty:hidden"
        aria-live="polite"
      >
        {d.enabled && !d.stale && d.failures > 0 && (
          <span>
            {d.failures} consecutive {d.failures === 1 ? 'failure' : 'failures'}
          </span>
        )}
        {d.enabled && !d.stale && d.failures === 0 && !d.incident && (
          <span className="text-muted-foreground">Outage threshold: 3 consecutive failures</span>
        )}
        {d.incident && (
          <>
            <Link
              className="font-mono text-link hover:underline"
              to={'/incidents/' + d.incident.id}
            >
              {d.incident.code}
            </Link>
            <span>
              {d.incident.recovered
                ? 'Recovery confirmed · Awaiting review'
                : 'Recovery checks: ' + Math.min(2, d.successes) + '/2'}
            </span>
          </>
        )}
      </div>
      {session?.user.role === 'ADMIN' && d.enabled && d.mode && <Simulator id={id} mode={d.mode} />}
      <h3>Recent checks</h3>
      {!d.history.length ? (
        <p className="text-[13px] text-muted-foreground">
          No checks recorded in the last 24 hours.
        </p>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-label="Check history"
          className="max-h-64 overflow-auto rounded-md border border-border"
        >
          <ul className="divide-y divide-border sm:hidden">
            {d.history.map((s) => (
              <li
                key={s.slot}
                className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div>
                  <time className="font-mono" dateTime={s.checkedAt}>
                    {timestamp(s.checkedAt)}
                  </time>
                  <p className="mt-1 text-muted-foreground">
                    {reason(s)} · {latency(s.durationMs)}
                  </p>
                  {s.missedBefore > 0 && <p className="text-caution">Gap before this check</p>}
                </div>
                <Badge value={s.result} />
              </li>
            ))}
          </ul>
          <div className="hidden sm:block">
            <Table aria-label="Recent health checks">
              <TableHeader>
                <TableRow>
                  {['Checked at', 'Result', 'Latency', 'Response'].map((name) => (
                    <TableHead key={name}>{name}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.history.map((s) => (
                  <TableRow key={s.slot}>
                    <TableCell>
                      <time className="font-mono text-xs whitespace-nowrap" dateTime={s.checkedAt}>
                        {timestamp(s.checkedAt)}
                      </time>
                    </TableCell>
                    <TableCell>
                      <Badge value={s.result} />
                    </TableCell>
                    <TableCell>
                      <span className="font-mono text-xs whitespace-nowrap">
                        {latency(s.durationMs)}
                      </span>
                    </TableCell>
                    <TableCell>
                      {reason(s)}
                      {s.missedBefore > 0 && (
                        <span className="ml-2 text-xs text-caution">Gap before this check</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Sampled availability includes slow successes and excludes missed intervals. Latency averages
        successful checks over 24 hours.
      </p>
    </Card>
  );
}

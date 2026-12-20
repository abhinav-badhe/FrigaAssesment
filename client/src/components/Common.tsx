import { useEffect, useState, type ReactNode } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  Clock3,
  Flame,
  Search,
  TriangleAlert,
  ArrowUp,
  ArrowDown,
  Minus,
  Eye,
} from 'lucide-react';
import { Button, Card, cn } from './ui/primitives';
import { errorMessage } from '../api/http';
import type { IncidentRow, Page } from '../api/incidents';
import { human, duration } from '../lib/format';

export function Loading() {
  return (
    <div
      role="status"
      aria-label="Loading"
      className="space-y-3 rounded-lg border border-border bg-surface p-5"
    >
      {[1, 2, 3, 4].map((n) => (
        <div
          key={n}
          className={cn('h-6 rounded-md bg-foreground/5', n === 1 && 'w-1/3', n === 4 && 'w-2/3')}
        />
      ))}
    </div>
  );
}
export function Failure({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-[13px] text-danger">
      <AlertCircle size={16} />
      <p>{errorMessage(error)}</p>
      {retry && (
        <Button type="button" onClick={() => retry()}>
          Retry
        </Button>
      )}
    </div>
  );
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <Card className="space-y-2">
      <h2>{title}</h2>
      <div className="text-[13px] text-muted-foreground">{children}</div>
    </Card>
  );
}
export function Pager({ meta, go }: { meta: Page<unknown>['meta']; go: (page: number) => void }) {
  const { page, limit, total } = meta;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs text-muted-foreground">
      <span>
        {total ? Math.min((page - 1) * limit + 1, total) : 0}–{Math.min(page * limit, total)} of{' '}
        {total}
      </span>
      <div className="flex items-center gap-2">
        <Button
          className="size-9 px-0"
          aria-label="Previous page"
          disabled={page <= 1}
          onClick={() => go(page - 1)}
        >
          <ChevronLeft />
        </Button>
        Page {page} of {Math.max(1, Math.ceil(total / limit))}
        <Button
          className="size-9 px-0"
          aria-label="Next page"
          disabled={page * limit >= total}
          onClick={() => go(page + 1)}
        >
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}
const icons: Record<string, typeof Flame> = {
  HEALTHY: CircleCheck,
  DOWN: AlertCircle,
  FAILED: TriangleAlert,
  DEGRADED: Clock3,
  CRITICAL: Flame,
  HIGH: ArrowUp,
  MEDIUM: Minus,
  LOW: ArrowDown,
  OPEN: CircleDashed,
  INVESTIGATING: Search,
  IDENTIFIED: TriangleAlert,
  MONITORING: Eye,
  RESOLVED: CircleCheck,
};
export function Badge({ value }: { value: string }) {
  const Icon = icons[value] ?? CircleDashed;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-muted-foreground/10 px-2 py-1 text-xs font-semibold',
        ['CRITICAL', 'DOWN', 'FAILED'].includes(value) && 'bg-destructive/10 text-danger',
        ['HIGH', 'IDENTIFIED', 'DEGRADED'].includes(value) && 'bg-warning/15 text-caution',
        ['INVESTIGATING', 'MONITORING', 'MEDIUM'].includes(value) && 'bg-primary/10 text-link',
        ['RESOLVED', 'HEALTHY'].includes(value) && 'bg-success/10 text-good',
      )}
    >
      <Icon size={14} />
      {human(value)}
    </span>
  );
}
export function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
export function Sla({ row, now }: { row: IncidentRow; now: number }) {
  const left = Date.parse(row.dueAt) - now;
  const late = row.resolvedAt ? row.breached : left < 0;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold',
        late ? 'text-danger' : row.resolvedAt ? 'text-good' : 'text-muted-foreground',
      )}
    >
      {late ? (
        <TriangleAlert size={14} />
      ) : row.resolvedAt ? (
        <CircleCheck size={14} />
      ) : (
        <Clock3 size={14} />
      )}
      {row.resolvedAt
        ? late
          ? 'Breached'
          : 'Met SLA'
        : duration(left) + (late ? ' overdue' : ' left')}
    </span>
  );
}

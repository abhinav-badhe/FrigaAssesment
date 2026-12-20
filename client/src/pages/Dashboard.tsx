import { Link } from 'react-router';
import {
  ArrowRight,
  CircleAlert,
  TriangleAlert,
  Timer,
  Clock3,
  RefreshCw,
  ArrowUpRight,
} from 'lucide-react';
import {
  ResponsiveContainer,
  CartesianGrid,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  PieChart,
  Pie,
  BarChart,
  Bar,
} from 'recharts';
import { useDashboard, useIncidents } from '../hooks/useIncidents';
import { useDirectory } from '../hooks/useDirectory';
import { Page, ReportLink } from '../components/Layout';
import { Badge, Failure, Loading } from '../components/Common';
import { Button, Card, cn } from '../components/ui/primitives';
import { dateTime, human } from '../lib/format';
import { eventName } from './Details';
import type { Dashboard as Data } from '../api/incidents';

const accent = 'var(--color-primary)';
const muted = 'var(--color-muted-foreground)';
const palette: Record<string, string> = {
  CRITICAL: 'var(--color-destructive)',
  HIGH: 'var(--color-warning)',
  MEDIUM: accent,
  LOW: muted,
};
function ChartTip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: readonly { name?: string | number; value?: unknown; payload?: { name?: string } }[];
  label?: string | number;
}) {
  const item = payload?.[0];
  return active && item ? (
    <div
      role="status"
      className="rounded-md border border-border bg-surface px-3 py-2 text-xs shadow-md"
    >
      {label ?? item.name ?? item.payload?.name}: {String(item.value)}
    </div>
  ) : null;
}
function Metrics({ data: d }: { data: Data }) {
  const kpis = [
    {
      label: 'Active incidents',
      value: d.active,
      url: '/incidents?active=true',
      Icon: CircleAlert,
      color: 'text-primary',
    },
    {
      label: 'Active critical',
      value: d.activeCritical,
      url: '/incidents?active=true&severity=CRITICAL',
      Icon: TriangleAlert,
      color: 'text-destructive',
    },
    {
      label: 'Overdue',
      value: d.overdue,
      url: '/incidents?overdue=true',
      Icon: Clock3,
      color: 'text-caution',
    },
    {
      label: 'MTTR',
      value: d.mttrMinutes ?? '—',
      Icon: Timer,
      color: 'text-muted-foreground',
    },
  ];
  return (
    <Card className="p-0">
      <div className="grid grid-cols-2 divide-border sm:grid-cols-4">
        {kpis.map(({ label, value, url, Icon, color }, i) => {
          const content = (
            <>
              <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground sm:text-[13px]">
                <Icon className={cn('size-4 shrink-0', color)} />
                {label}
                {url && (
                  <ArrowUpRight className="ml-auto hidden size-4 group-hover:text-primary xl:block" />
                )}
              </div>
              <div className="mt-2 font-mono text-[24px] font-semibold leading-none tracking-tight sm:text-[32px]">
                {value}
                {!url && d.mttrMinutes !== null && (
                  <span className="ml-1 font-sans text-sm font-medium text-muted-foreground">
                    min
                  </span>
                )}
              </div>
            </>
          );
          const className = cn(
            'group border-border p-3 sm:p-5',
            i % 2 === 1 && 'border-l',
            i === 2 && 'sm:border-l',
            i > 1 && 'border-t sm:border-t-0',
            url && 'hover:bg-primary/5',
          );
          return url ? (
            <Link key={label} className={className} to={url}>
              {content}
            </Link>
          ) : (
            <div key={label} className={className}>
              {content}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap justify-between gap-x-5 gap-y-2 border-t border-border px-4 py-3 text-xs text-muted-foreground sm:px-5 sm:text-[13px]">
        {(
          [
            ['Total incidents', d.total, '/incidents'],
            ['Resolved', d.resolved, '/incidents?status=RESOLVED'],
            ['SLA breaches', d.historicalBreaches],
            [
              'SLA compliance',
              d.slaCompliancePercent === null ? '—' : d.slaCompliancePercent + '%',
            ],
            ['Services', d.totalServices, '/services'],
          ] as const
        ).map(([name, value, url]) => {
          const text = (
            <>
              {name}{' '}
              <strong className="ml-1 font-mono font-semibold text-foreground">{value}</strong>
            </>
          );
          return url ? (
            <Link key={name} className="hover:underline" to={url}>
              {text}
            </Link>
          ) : (
            <span key={name}>{text}</span>
          );
        })}
      </div>
    </Card>
  );
}
function Trend({ days }: { days: Data['daily'] }) {
  const points = days.map((d) => ({
    ...d,
    name: new Date(d.name + 'T00:00Z').toLocaleDateString('en-GB', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }),
  }));
  return (
    <Card>
      <div className="flex flex-wrap justify-between gap-1">
        <h2>Incident trend</h2>
        <span className="text-xs text-muted-foreground">Last 7 days · UTC</span>
      </div>
      <div className="mt-4 h-44 min-w-0 text-xs">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <LineChart data={points} margin={{ left: 0, right: 16, top: 8, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--color-border)" strokeDasharray="4 4" />
            <XAxis
              dataKey="name"
              tickLine={false}
              axisLine={false}
              stroke={muted}
              minTickGap={16}
              tickMargin={8}
            />
            <YAxis
              allowDecimals={false}
              tickLine={false}
              width={28}
              axisLine={false}
              stroke={muted}
              domain={[0, (max: number) => Math.max(max, 1)]}
            />
            <Tooltip content={<ChartTip />} />
            <Line
              type="linear"
              strokeWidth={2}
              dataKey="count"
              stroke={accent}
              dot={{ r: 3, fill: 'var(--color-surface)', strokeWidth: 2 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="sr-only">{points.map((p) => p.name + ': ' + p.count).join(', ')}</p>
    </Card>
  );
}
function Severity({ data }: { data: Data }) {
  const points = data.bySeverity.map((row) => ({
    ...row,
    fill: palette[row.name],
    label: human(row.name),
  }));
  return (
    <Card>
      <h2>By severity</h2>
      <div className="mt-4 flex min-h-44 flex-wrap items-center gap-4">
        <div className="relative mx-auto size-36">
          <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
            <strong className="font-mono text-2xl">{data.total}</strong>
            <span className="text-xs text-muted-foreground">Incidents</span>
          </div>
          {data.total > 0 && (
            <PieChart width={144} height={144}>
              <Pie
                data={points.filter((p) => p.count)}
                dataKey="count"
                nameKey="label"
                innerRadius={51}
                outerRadius={68}
                stroke="var(--color-surface)"
                strokeWidth={2}
                startAngle={90}
                endAngle={-270}
                isAnimationActive={false}
              />
              <Tooltip
                position={{ x: 16, y: 136 }}
                allowEscapeViewBox={{ y: true }}
                content={<ChartTip />}
              />
            </PieChart>
          )}
        </div>
        <div className="min-w-24 flex-1 space-y-1">
          {points.map((p) => (
            <Link
              key={p.name}
              to={'/incidents?severity=' + p.name}
              className="flex items-center gap-2 rounded-md px-1 py-1 text-[13px] hover:bg-background"
            >
              <span
                className={cn(
                  'size-2.5 rounded-full',
                  {
                    CRITICAL: 'bg-destructive',
                    HIGH: 'bg-warning',
                    MEDIUM: 'bg-primary',
                    LOW: 'bg-muted-foreground',
                  }[p.name],
                )}
              />
              {p.label}
              <span className="ml-auto font-mono">{p.count}</span>
            </Link>
          ))}
        </div>
      </div>
    </Card>
  );
}
function Breakdown({ title, points }: { title: string; points: Data['daily'] }) {
  const max = Math.max(...points.map((p) => p.count), 1);
  return (
    <Card>
      <h2>{title}</h2>
      <div className="mt-4 max-h-64 space-y-2 overflow-auto">
        {points.map((row) => (
          <div
            key={row.name}
            className="grid grid-cols-[minmax(0,36%)_1fr_36px] items-center gap-3 text-[13px]"
          >
            <span className="truncate" title={row.name}>
              {row.name}
            </span>
            <div className="h-5 min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <BarChart
                  accessibilityLayer={false}
                  layout="vertical"
                  data={[row]}
                  margin={{ left: 0, right: 0, top: 0, bottom: 0 }}
                >
                  <XAxis hide type="number" domain={[0, max]} />
                  <YAxis type="category" dataKey="name" hide />
                  <Bar
                    dataKey="count"
                    fill={accent}
                    background={{ fill: 'var(--color-border)' }}
                    barSize={8}
                    radius={2}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <span className="text-right font-mono text-xs">{row.count}</span>
          </div>
        ))}
        {!points.length && <p className="text-muted-foreground">No services registered.</p>}
      </div>
    </Card>
  );
}
export default function Dashboard() {
  const query = useDashboard(),
    recent = useIncidents({ limit: 5 });
  const { person, service } = useDirectory();
  const d = query.data;
  return (
    <Page
      title="Dashboard"
      actions={
        <>
          <Button
            variant="ghost"
            aria-label="Refresh dashboard"
            title="Refresh dashboard"
            disabled={query.isFetching || recent.isFetching}
            onClick={() => {
              void query.refetch();
              void recent.refetch();
            }}
            className="size-9 px-0"
          >
            <RefreshCw />
          </Button>
          <ReportLink />
        </>
      }
    >
      {query.isError ? (
        <Failure error={query.error} retry={query.refetch} />
      ) : !d ? (
        <Loading />
      ) : (
        <>
          <Metrics data={d} />
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(360px,1fr)] md:grid-cols-[minmax(0,1.25fr)_minmax(310px,1fr)]">
            <Trend days={d.daily} />
            <Severity data={d} />
            <Card className="p-0">
              <div className="flex items-center justify-between px-5 py-4">
                <h2>Recent incidents</h2>
                <Link
                  to="/incidents"
                  className="flex items-center gap-1 text-[13px] font-semibold text-link"
                >
                  View all
                  <ArrowRight size={14} />
                </Link>
              </div>
              {recent.isPending ? (
                <Loading />
              ) : recent.isError ? (
                <Failure error={recent.error} retry={recent.refetch} />
              ) : !recent.data.data.length ? (
                <p className="px-5 pb-5 text-muted-foreground">No incidents reported.</p>
              ) : (
                recent.data.data.map((r) => (
                  <Link
                    key={r.id}
                    to={'/incidents/' + r.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3 hover:bg-background"
                  >
                    <div className="min-w-0 basis-full xl:flex-1">
                      <p className="truncate text-[13px] font-semibold">{r.title}</p>
                      <p className="mt-1 truncate text-xs text-muted-foreground">
                        <span className="font-mono">{r.code}</span> · {service(r.serviceId)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge value={r.severity} />
                      <Badge value={r.status} />
                    </div>
                  </Link>
                ))
              )}
            </Card>
            <Card>
              <h2 className="mb-3">Recent activity</h2>
              {!d.recentActivity.length && (
                <p className="text-muted-foreground">No activity recorded.</p>
              )}
              <ol className="max-h-56 space-y-3 overflow-auto">
                {d.recentActivity.map(({ incidentId, code, event }, i) => (
                  <li key={i}>
                    <Link
                      className="block text-[13px] hover:underline"
                      to={'/incidents/' + incidentId}
                    >
                      <p>
                        <strong className="font-semibold">
                          {event.actorId ? person(event.actorId) : 'System'}
                        </strong>{' '}
                        {eventName(event).toLowerCase()}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        <span className="font-mono text-link">{code}</span> · {dateTime(event.at)}
                      </p>
                    </Link>
                  </li>
                ))}
              </ol>
            </Card>
            <Breakdown
              title="By status"
              points={d.byStatus.map((r) => ({ ...r, name: human(r.name) }))}
            />
            <Breakdown title="By service" points={d.byService} />
          </div>
          <p className="text-xs text-muted-foreground">
            Updated {dateTime(d.asOf)} · SLA compliance and mean time to resolution (MTTR) use
            resolved incidents only.
          </p>
        </>
      )}
    </Page>
  );
}

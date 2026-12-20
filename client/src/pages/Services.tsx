import { MonitorPanel } from '../components/MonitorPanel';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Plus, ChevronRight, ArrowRight } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { useAuth } from '../providers/AuthProvider';
import { useServices, useService, useIncidentActions, useIncidents } from '../hooks/useIncidents';
import { Page, ReportLink } from '../components/Layout';
import { Badge, Empty, Failure, Loading, Pager } from '../components/Common';
import { Card, Field, Button, Input, Textarea, Modal } from '../components/ui/primitives';
import { dateTime } from '../lib/format';

const schema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Enter at least 2 characters.')
    .max(100)
    .refine((v) => !v.includes('://'), 'Use a name, not a URL.'),
  description: z.string().trim().max(1000),
});
function NewService({ close }: { close: () => void }) {
  const { addService } = useIncidentActions();
  const navigate = useNavigate();
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(schema) });
  return (
    <Modal
      title="Add service"
      description="New services are unmonitored. You can report incidents against them immediately."
      onClose={close}
      busy={isSubmitting || addService.isPending}
    >
      <form
        className="space-y-4"
        noValidate
        onSubmit={handleSubmit((values) =>
          addService.mutate(values, {
            onSuccess: (s) => {
              toast.success('Service added');
              close();
              navigate('/services/' + s.id);
            },
          }),
        )}
      >
        <Field label="Service name" error={errors.name?.message}>
          <Input required {...register('name')} />
        </Field>
        <Field label="Description" required={false} error={errors.description?.message}>
          <Textarea {...register('description')} />
        </Field>
        {addService.isError && <Failure error={addService.error} />}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={close} disabled={addService.isPending}>
            Cancel
          </Button>
          <Button variant="default" disabled={addService.isPending}>
            {addService.isPending ? 'Adding…' : 'Add service'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
export default function Services() {
  const { session } = useAuth();
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState(false);
  const query = useServices({ page: Number(params.get('page') || 1), limit: 10 });
  return (
    <Page
      title="Services"
      actions={
        session?.user.role === 'ADMIN' && (
          <Button variant="default" onClick={() => setOpen(true)}>
            <Plus />
            Add service
          </Button>
        )
      }
    >
      {open && <NewService close={() => setOpen(false)} />}
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <Failure error={query.error} retry={query.refetch} />
      ) : !query.data.meta.total ? (
        <Empty title="No services registered">
          An Admin can add a service to start tracking incidents.
        </Empty>
      ) : (
        <Card className="divide-y divide-border p-0">
          {query.data.data.map((s) => (
            <Link
              key={s.id}
              to={'/services/' + s.id}
              className="flex items-center gap-4 p-4 hover:bg-background sm:p-5"
            >
              <div className="grid min-w-0 flex-1 items-center gap-3 md:grid-cols-[1fr_auto]">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="wrap-anywhere">{s.name}</h2>
                    <Badge value={s.health} />
                  </div>
                  {s.description && (
                    <p className="mt-1 line-clamp-2 text-[13px] text-muted-foreground">
                      {s.description}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-4 text-xs text-muted-foreground sm:gap-6">
                  {Object.entries({
                    Incidents: s.stats.total,
                    Active: s.stats.active,
                    Resolved: s.stats.resolved,
                  }).map(([label, n]) => (
                    <span key={label}>
                      {label}
                      <strong className="ml-2 font-mono text-sm text-foreground">{n}</strong>
                    </span>
                  ))}
                </div>
              </div>
              <ChevronRight size={16} />
            </Link>
          ))}
          <Pager meta={query.data.meta} go={(p) => setParams({ page: String(p) })} />
        </Card>
      )}
    </Page>
  );
}
export function ServiceDetails() {
  const { id = '' } = useParams();
  const query = useService(id);
  const incidents = useIncidents({ serviceId: id, limit: 5 });
  const s = query.data;
  return (
    <Page
      title={s?.name ?? 'Service'}
      parent={['Services', '/services']}
      actions={s && <ReportLink serviceId={id} />}
    >
      {query.isError ? (
        <Failure error={query.error} retry={query.refetch} />
      ) : !s ? (
        <Loading />
      ) : (
        <>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="wrap-anywhere">{s.name}</h2>
              <Badge value={s.health} />
            </div>
            {s.description && <p className="mt-2 whitespace-pre-wrap">{s.description}</p>}
            <p className="mt-2 text-xs text-muted-foreground">Registered {dateTime(s.createdAt)}</p>
            <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-border pt-4 sm:grid-cols-4">
              {Object.entries({
                'Total incidents': s.stats.total,
                Active: s.stats.active,
                Resolved: s.stats.resolved,
                Overdue: s.stats.overdue,
                'Active critical': s.stats.activeCritical,
                'SLA breaches': s.stats.historicalBreaches,
                'SLA compliance':
                  s.stats.slaCompliancePercent === null ? '—' : s.stats.slaCompliancePercent + '%',
                MTTR: s.stats.mttrMinutes === null ? '—' : s.stats.mttrMinutes + ' min',
              }).map(([k, v]) => (
                <div key={k}>
                  <dt className="text-xs text-muted-foreground">{k}</dt>
                  <dd className="mt-1 font-mono text-base font-semibold">{v}</dd>
                </div>
              ))}
            </dl>
          </Card>
          {s.health !== 'UNMONITORED' && <MonitorPanel key={id} id={id} />}
          <Card>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h2>Recent incidents</h2>
              <Link
                className="flex items-center gap-1 text-[13px] font-semibold text-link"
                to={'/incidents?serviceId=' + id}
              >
                View all incidents
                <ArrowRight size={16} />
              </Link>
            </div>
            {incidents.isError ? (
              <Failure error={incidents.error} retry={incidents.refetch} />
            ) : incidents.isPending ? (
              <Loading />
            ) : incidents.data.data.length === 0 ? (
              <p className="text-muted-foreground">No incidents reported for this service.</p>
            ) : (
              incidents.data.data.map((row) => (
                <Link
                  key={row.id}
                  to={'/incidents/' + row.id}
                  className="flex flex-wrap items-center gap-3 border-t border-border py-3 hover:underline"
                >
                  <span className="font-mono text-xs text-link">{row.code}</span>
                  <span className="min-w-0 flex-1 basis-48 wrap-anywhere">{row.title}</span>
                  <Badge value={row.status} />
                </Link>
              ))
            )}
          </Card>
        </>
      )}
    </Page>
  );
}

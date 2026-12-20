import { useRef } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { useAuth } from '../providers/AuthProvider';
import { useDirectory } from '../hooks/useDirectory';
import { useIncidentActions } from '../hooks/useIncidents';
import { Button, Card, Field, Input, Select, Textarea } from '../components/ui/primitives';
import { Failure, Loading, Empty } from '../components/Common';
import { Page } from '../components/Layout';
import { severityOptions, human } from '../lib/format';

const schema = z.object({
  title: z.string().trim().min(5, 'Enter at least 5 characters.').max(120),
  description: z.string().trim().min(10, 'Enter at least 10 characters.').max(2000),
  serviceId: z.string().min(1, 'Choose an affected service.'),
  severity: z.enum(severityOptions),
});
export default function Report() {
  const { session } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { services } = useDirectory();
  const { report } = useIncidentActions();
  const submission = useRef({ payload: '', key: '' });
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(schema),
    mode: 'onBlur',
    defaultValues: { serviceId: params.get('serviceId') ?? '', severity: 'MEDIUM' },
  });
  if (session?.user.role === 'VIEWER') return <Navigate to="/incidents" replace />;
  return (
    <Page title="Report incident" parent={['Incidents', '/incidents']}>
      {services.isPending ? (
        <Loading />
      ) : services.isError && !services.data ? (
        <Failure error={services.error} retry={services.refetch} />
      ) : !services.data.length ? (
        <Empty title="No services registered">
          An Admin must add a service before you can report an incident.{' '}
          <Link className="text-link" to="/services">
            View services
          </Link>
        </Empty>
      ) : (
        <Card className="max-w-3xl">
          <form
            className="space-y-5"
            noValidate
            onSubmit={handleSubmit(async (input) => {
              const payload = JSON.stringify(input);
              if (submission.current.payload !== payload)
                submission.current = { payload, key: crypto.randomUUID() };
              try {
                const created = await report.mutateAsync({ input, key: submission.current.key });
                toast.success('Incident reported');
                navigate('/incidents/' + created.id, { replace: true });
              } catch {
                /* Mutation error stays inline with the draft. */
              }
            })}
          >
            <Field label="Incident title" error={errors.title?.message}>
              <Input required maxLength={120} {...register('title')} />
            </Field>
            <Field label="Description" error={errors.description?.message}>
              <Textarea className="h-36" required maxLength={2000} {...register('description')} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Affected service" error={errors.serviceId?.message}>
                <Select required {...register('serviceId')}>
                  <option value="">Select service</option>
                  {services.data.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Severity" error={errors.severity?.message}>
                <Select required {...register('severity')}>
                  {severityOptions.map((s) => (
                    <option key={s} value={s}>
                      {human(s)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {report.isError && <Failure error={report.error} />}
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <Button type="button" disabled={isSubmitting} onClick={() => navigate('/incidents')}>
                Cancel
              </Button>
              <Button variant="default" disabled={isSubmitting}>
                {isSubmitting ? 'Reporting…' : 'Report incident'}
              </Button>
            </div>
          </form>
        </Card>
      )}
    </Page>
  );
}

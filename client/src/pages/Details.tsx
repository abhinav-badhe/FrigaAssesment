import { Link, useParams } from 'react-router';
import { Clock3 } from 'lucide-react';
import { useIncident } from '../hooks/useIncidents';
import { useDirectory } from '../hooks/useDirectory';
import { Page } from '../components/Layout';
import { Badge, Failure, Loading, Sla, useNow } from '../components/Common';
import { Card } from '../components/ui/primitives';
import { Workflow } from '../components/Workflow';
import { human, dateTime, duration } from '../lib/format';
import type { IncidentRow, TimelineEvent } from '../api/incidents';

export function sourceLabel({ source, simulated }: Pick<IncidentRow, 'source' | 'simulated'>) {
  return human(source) + (simulated ? ' · Simulation' : '');
}

export function eventName(event: TimelineEvent) {
  if (event.type === 'OPENED') return 'Reported incident';
  if (event.type === 'ASSIGNED')
    return event.previousAssigneeId ? 'Reassigned incident' : 'Assigned incident';
  if (event.type === 'RECOVERED') return 'Confirmed recovery';
  if (event.type === 'RELAPSED') return 'Service failed again';
  return {
    OPEN: 'Opened incident',
    INVESTIGATING:
      event.from === 'MONITORING' ? 'Returned to investigation' : 'Started investigation',
    IDENTIFIED: 'Recorded diagnosis',
    MONITORING: 'Started monitoring',
    RESOLVED: 'Resolved incident',
  }[event.to];
}
export default function Details() {
  const { id = '' } = useParams();
  const query = useIncident(id);
  const { service, person, services, members } = useDirectory();
  const now = useNow();
  const doc = query.data;
  return (
    <Page title={doc?.code ?? 'Incident'} parent={['Incidents', '/incidents']}>
      {query.isError && !doc ? (
        <Failure error={query.error} retry={query.refetch} />
      ) : !doc ? (
        <Loading />
      ) : (
        <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_280px] xl:grid-cols-[minmax(0,1fr)_340px]">
          <Card className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <Badge value={doc.severity} />
              <Badge value={doc.status} />
            </div>
            <h2 className="text-xl wrap-anywhere sm:text-2xl">{doc.title}</h2>
            <p className="whitespace-pre-wrap leading-6">{doc.description}</p>
            {query.isError && <Failure error={query.error} retry={query.refetch} />}
            <Workflow key={doc.id} doc={doc} />
            {doc.resolvedAt && (
              <div className="space-y-3 border-t border-border pt-4">
                {[
                  ['Root cause', doc.rootCause],
                  ['Resolution summary', doc.resolution],
                ].map(([name, text]) => (
                  <div key={name}>
                    <h3>{name}</h3>
                    <p className="mt-1 whitespace-pre-wrap">{text}</p>
                  </div>
                ))}
              </div>
            )}
          </Card>
          <Card className="space-y-4 md:row-span-2">
            <h2>Incident details</h2>
            <dl className="space-y-3 text-[13px]">
              {Object.entries({
                'Affected service': (
                  <Link className="text-link hover:underline" to={'/services/' + doc.serviceId}>
                    {service(doc.serviceId)}
                  </Link>
                ),
                Assignee: person(doc.assigneeId),
                Reporter: doc.reporterId ? person(doc.reporterId) : 'System',
                Source: sourceLabel(doc),
                ...(doc.firstFailureAt ? { 'First failure': dateTime(doc.firstFailureAt) } : {}),
                ...(doc.source === 'AUTOMATIC'
                  ? {
                      Recovery: doc.recoveryConfirmedAt
                        ? dateTime(doc.recoveryConfirmedAt)
                        : 'Not confirmed',
                    }
                  : {}),
                Created: dateTime(doc.createdAt),
                'SLA deadline': dateTime(doc.dueAt),
                'SLA status': <Sla row={doc} now={now} />,
                ...(doc.resolvedAt
                  ? {
                      Resolved: dateTime(doc.resolvedAt),
                      'Resolution time': duration(doc.resolutionMs!),
                    }
                  : {}),
              }).map(([name, value]) => (
                <div className="flex flex-wrap items-center justify-between gap-2" key={name}>
                  <dt className="text-muted-foreground">{name}</dt>
                  <dd className="font-semibold wrap-anywhere">{value}</dd>
                </div>
              ))}
            </dl>
            {[services, members].map(
              (r, i) =>
                r.isError && <Failure key={i} error={r.error} retry={() => void r.refetch()} />,
            )}
          </Card>
          <Card>
            <h2 className="mb-4 flex items-center gap-2">
              <Clock3 className="size-4 text-muted-foreground" />
              Activity timeline
            </h2>
            <ol>
              {doc.events.map((event, i) => (
                <li
                  key={i}
                  className="relative ml-1 space-y-1 border-l border-border pb-5 pl-5 last:border-transparent last:pb-0"
                >
                  <span className="absolute top-1 -left-1.5 size-3 rounded-full border-2 border-surface bg-primary" />
                  <div className="flex flex-wrap justify-between gap-1">
                    <h3 className="text-sm">{eventName(event)}</h3>
                    <time className="font-mono text-xs text-muted-foreground" dateTime={event.at}>
                      {dateTime(event.at)}
                    </time>
                  </div>
                  <p className="text-[13px] text-muted-foreground">
                    {event.actorId ? person(event.actorId) : 'System'}
                    {event.type === 'ASSIGNED'
                      ? ' · ' + person(event.previousAssigneeId) + ' → ' + person(event.assigneeId)
                      : event.from && event.from !== event.to
                        ? ' · ' + human(event.from) + ' → ' + human(event.to)
                        : ''}
                  </p>
                  {event.note && (
                    <p className="whitespace-pre-wrap text-[13px] leading-5">{event.note}</p>
                  )}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      )}
    </Page>
  );
}

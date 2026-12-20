import { Incident } from '../modules/incidents/incident.model.ts';
import { states, type Severity, type Status } from '../modules/incidents/domain.ts';
import { hashReport, incidentCode } from '../modules/incidents/incident.service.ts';
import { Service, type probeKeys } from '../modules/services/service.model.ts';
import { User } from '../modules/users/user.model.ts';

type Fixture = {
  service: (typeof probeKeys)[number];
  title: string;
  description: string;
  severity: Severity;
  age: number;
  status: Status;
  duration?: number;
  cause: string;
  fix: string;
};
const baseline: Fixture[] = [
  {
    service: 'payment',
    title: 'Card payments returning HTTP 500',
    description: 'Card and UPI transactions failed at checkout during the morning release.',
    severity: 'CRITICAL',
    age: 2880,
    status: 'RESOLVED',
    duration: 50,
    cause: 'The release reduced the database connection pool limit.',
    fix: 'Restored the previous pool limit and verified successful checkouts.',
  },
  {
    service: 'catalog',
    title: 'New products missing from search',
    description: 'Recently published products were unavailable in category search.',
    severity: 'HIGH',
    age: 1440,
    status: 'RESOLVED',
    duration: 90,
    cause: 'An indexing worker stopped after a schema change.',
    fix: 'Restarted the worker with compatible mappings and replayed the backlog.',
  },
  {
    service: 'orders',
    title: 'Order confirmation queue delayed',
    description: 'Order receipt emails are delayed while the notification queue grows.',
    severity: 'HIGH',
    age: 310,
    status: 'OPEN',
    cause: '',
    fix: '',
  },
];
function showcase(): Fixture[] {
  const examples = [
    [
      'payment',
      'Gateway retries',
      'Provider throttling exhausted the retry budget.',
      'Reduced parallel retries and checked gateway acceptance.',
    ],
    [
      'catalog',
      'Stale stock counts',
      'Cache invalidation messages stopped reaching consumers.',
      'Replayed invalidations and compared stock with the source.',
    ],
    [
      'orders',
      'Shipping updates delayed',
      'The delivery worker stalled on a malformed message.',
      'Quarantined the message and restarted processing.',
    ],
    [
      'orders',
      'Duplicate order notifications',
      'A retry handler acknowledged deliveries too late.',
      'Restored the previous handler and checked for duplicate messages.',
    ],
    [
      'payment',
      'Settlement export delayed',
      'The batch job exceeded its processing window.',
      'Split the batch and reconciled the export totals.',
    ],
    [
      'catalog',
      'Product images timing out',
      'An image proxy lost its upstream connection pool.',
      'Recycled the proxy and verified image responses.',
    ],
  ] as const;
  return examples.flatMap(([service, title, cause, fix], i) =>
    (['North', 'East', 'West', 'South'] as const).map((region, j) => {
      const n = i * 4 + j;
      return {
        service,
        title: title + ' — ' + region + ' region',
        description: title + ' reported by the ' + region + ' regional support team.',
        cause,
        fix,
        severity: (['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const)[(i + j) % 4]!,
        age: 240 + n * 370,
        status: n % 3 === 0 ? states[n % 4]! : ('RESOLVED' as const),
        duration: 35 + n * 4,
      };
    }),
  );
}

export async function populateIncidents(extra = false) {
  const reporter = await User.findOne({ fixtureKey: 'admin' }).orFail();
  const owners = await User.find({
    fixtureKey: { $in: ['engineer1', 'engineer2', 'admin'] },
    role: { $in: ['ADMIN', 'ENGINEER'] },
  }).sort({ fixtureKey: -1 });
  const services = await Service.find({ probeKey: { $exists: true } });
  const fixtures = extra ? showcase() : baseline;
  const now = Date.now();
  for (const [index, item] of fixtures.entries()) {
    const fixtureKey = (extra ? 'showcase-' : 'baseline-') + index;
    if (await Incident.exists({ fixtureKey })) continue;
    const service = services.find((s) => s.probeKey === item.service);
    const owner = owners[index % owners.length];
    if (!service || !owner) throw new Error('Missing demo service or eligible owner');
    const { title, description, severity, status } = item;
    const input = { title, description, severity, serviceId: String(service._id) };
    const at = (minutes: number) => new Date(now - (item.age - minutes) * 60000);
    const createdAt = at(0);
    const events: Record<string, unknown>[] = [
      { type: 'OPENED', actorType: 'USER', actorId: reporter._id, at: createdAt, to: 'OPEN' },
    ];
    if (status !== 'OPEN') {
      events.push({
        type: 'ASSIGNED',
        actorType: 'USER',
        actorId: reporter._id,
        at: at(2),
        from: 'OPEN',
        to: 'OPEN',
        assigneeId: owner._id,
      });
      for (let step = 1; step <= states.indexOf(status); step++) {
        events.push({
          type: 'TRANSITIONED',
          actorType: 'USER',
          actorId: owner._id,
          from: states[step - 1],
          to: states[step],
          at: at([0, 5, 12, 25, item.duration][step]!),
          note: [
            undefined,
            undefined,
            item.cause,
            item.fix,
            'Verified recovery and closed the incident.',
          ][step],
        });
      }
    }
    const resolved = status === 'RESOLVED';
    const incident = new Incident({
      ...input,
      code: incidentCode(),
      fixtureKey,
      source: 'MANUAL',
      reporterId: reporter._id,
      assigneeId: status === 'OPEN' ? null : owner._id,
      requestKey: fixtureKey,
      requestHash: hashReport(input),
      status,
      createdAt,
      updatedAt: events.at(-1)?.at,
      events,
      version: events.length - 1,
      ...(resolved
        ? { resolvedAt: at(item.duration!), rootCause: item.cause, resolution: item.fix }
        : {}),
    });
    try {
      await incident.save({ timestamps: false });
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        error.code === 11000 &&
        (await Incident.exists({ fixtureKey }))
      ))
        throw error;
    }
  }
}

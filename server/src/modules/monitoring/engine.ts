import { schedule, type ScheduledTask } from 'node-cron';
import type { Config } from '../../config/env.ts';
import { logger } from '../../middleware/http.ts';
import { databaseAvailable } from '../../database/connection.ts';
import type { LiveUpdates } from '../../realtime/live.ts';
import { Service, probeKeys } from '../services/service.model.ts';
import { Incident } from '../incidents/incident.model.ts';
import { incidentCode } from '../incidents/incident.service.ts';
import { deadline } from '../incidents/domain.ts';
import { HealthCheck } from './health-check.model.ts';
import { DemoProbes, registered, type Observation } from './probe.ts';
import { slotAt, streak } from './policy.ts';

type Target = InstanceType<typeof Service>;
type Sample = InstanceType<typeof HealthCheck>;
function duplicate(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 11000;
}

async function openOutage(service: Target, firstFailureAt: Date, live: LiveUpdates) {
  const key = service.probeKey;
  if (!registered(key)) throw new Error('Unregistered service');
  const severity = key === 'payment' ? 'CRITICAL' : 'HIGH';
  const at = new Date();
  // A crash between the incident and checkpoint writes must not resurrect a closed outage.
  if (
    await Incident.exists({
      serviceId: service._id,
      source: 'AUTOMATIC',
      resolvedAt: { $gte: firstFailureAt },
    })
  )
    return;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const result = await Incident.findOneAndUpdate(
        { activeProbeKey: key },
        {
          $setOnInsert: {
            serviceId: service._id,
            source: 'AUTOMATIC',
            simulated: true,
            activeProbeKey: key,
            firstFailureAt,
            title: 'Simulated outage: ' + service.name,
            description:
              'Three consecutive checks failed against the local ' + service.name + ' simulator.',
            severity,
            code: incidentCode(),
            status: 'OPEN',
            version: 0,
            createdAt: at,
            updatedAt: at,
            dueAt: deadline(at, severity),
            events: [
              {
                type: 'OPENED',
                actorType: 'SYSTEM',
                actorId: null,
                to: 'OPEN',
                at,
                note: 'Three consecutive demo probes failed.',
              },
            ],
          },
        },
        {
          upsert: true,
          returnDocument: 'after',
          includeResultMetadata: true,
          runValidators: true,
          timestamps: false,
        },
      );
      if (result.value && result.lastErrorObject?.upserted) live.incident(result.value);
      return;
    } catch (error) {
      if (!duplicate(error)) throw error;
      if (await Incident.exists({ activeProbeKey: key })) return;
    }
  }
  throw new Error('Unable to allocate incident code');
}

async function updateOutage(
  service: Target,
  sample: Sample,
  state: ReturnType<typeof streak>,
  live: LiveUpdates,
) {
  const active = { activeProbeKey: service.probeKey, status: { $ne: 'RESOLVED' as const } };
  for (let attempt = 0; attempt < 4; attempt++) {
    const incident = await Incident.findOne(active).select('status version recoveryConfirmedAt');
    if (!incident) {
      if (state.failures >= 3 && state.failureStartedAt)
        await openOutage(service, state.failureStartedAt, live);
      return state.failures >= 3;
    }
    const recovered = !!incident.recoveryConfirmedAt;
    const relapse = recovered && sample.result === 'FAILED';
    const recovery = !recovered && state.successes >= 2;
    if (!relapse && !recovery) return !recovered;
    const type = recovery ? 'RECOVERED' : 'RELAPSED';
    const eventKey = type + ':' + sample.slot.toISOString();
    const updated = await Incident.findOneAndUpdate(
      {
        ...active,
        _id: incident._id,
        version: incident.version,
        'events.eventKey': { $ne: eventKey },
      },
      {
        ...(recovery
          ? { $set: { recoveryConfirmedAt: sample.checkedAt, recoverySlot: sample.slot } }
          : { $unset: { recoveryConfirmedAt: 1, recoverySlot: 1 } }),
        $push: {
          events: {
            type,
            eventKey,
            actorType: 'SYSTEM',
            actorId: null,
            at: sample.checkedAt,
            from: incident.status,
            to: incident.status,
            note: recovery
              ? 'Two consecutive healthy checks. Review before resolving.'
              : 'A new failure revoked the previous recovery.',
          },
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', runValidators: true },
    );
    if (updated) {
      live.incident(updated);
      return !recovery;
    }
  }
  throw new Error('Concurrent incident change; retry reconciliation');
}

// Advance the durable cursor only AFTER all incident side effects. A retry reuses the
// same unique sample, active key and recovery event key, including after a restart.
export async function reconcile(service: Target, interval: number, live: LiveUpdates) {
  if (!registered(service.probeKey)) return;
  const pending = HealthCheck.find({
    serviceId: service._id,
    slot: { $gt: service.lastProcessedSlot ?? new Date(0) },
  })
    .sort({ slot: 1 })
    .cursor();
  for await (const sample of pending) {
    const state = streak(service, sample, sample.intervalMs ?? interval);
    const down = await updateOutage(service, sample, state, live);
    const health = sample.result === 'UNKNOWN' ? 'UNKNOWN' : down ? 'DOWN' : sample.result;
    const result = await Service.updateOne(
      { _id: service._id, lastProcessedSlot: service.lastProcessedSlot ?? null },
      { $set: { ...state, health } },
      { runValidators: true },
    );
    if (!result.modifiedCount) return;
    Object.assign(service, state, { health });
    live.checked(String(service._id), sample.slot, health);
  }
}

export async function record(
  service: Target,
  slot: Date,
  observation: Observation,
  interval: number,
  live: LiveUpdates,
  checkedAt = new Date(),
) {
  if (!registered(service.probeKey)) throw new Error('Unregistered service');
  try {
    await new HealthCheck({
      serviceId: service._id,
      slot,
      checkedAt,
      intervalMs: interval,
      ...observation,
    }).save();
  } catch (error) {
    if (!duplicate(error)) throw error;
  }
  await reconcile(service, interval, live);
}

export class Monitor {
  readonly probes = new DemoProbes();
  readonly interval: number;
  private task?: ScheduledTask;
  private controller?: AbortController;
  private pending?: Promise<void>;
  private lastSlot = -1;
  private live: LiveUpdates;
  private config: Config;
  constructor(config: Config, live: LiveUpdates) {
    this.config = config;
    this.live = live;
    this.interval = config.CHECK_INTERVAL_SECONDS * 1000;
  }
  get hosted() {
    return (
      this.config.HOSTED_ASSESSMENT &&
      this.config.NODE_ENV === 'production' &&
      !this.config.DEMO_MODE
    );
  }
  get enabled() {
    return (
      this.config.MONITOR_ENABLED &&
      (this.hosted || (this.config.DEMO_MODE && this.config.NODE_ENV !== 'production'))
    );
  }
  get running() {
    return !!this.controller && !this.controller.signal.aborted;
  }
  async start() {
    if (!this.enabled || this.controller) return;
    const controller = new AbortController();
    this.controller = controller;
    try {
      await this.probes.start();
      if (controller.signal.aborted) {
        await this.probes.close();
        return;
      }
      this.task = schedule(
        '* * * * * *',
        () => {
          void this.tick();
        },
        { noOverlap: true, timezone: 'UTC' },
      );
      await this.tick();
    } catch (error) {
      await this.stop();
      throw error;
    }
  }
  tick(now = Date.now()): Promise<void> {
    const signal = this.controller?.signal;
    if (!signal || signal.aborted || !databaseAvailable()) return Promise.resolve();
    if (this.pending) return this.pending;
    const slot = slotAt(now, this.interval);
    if (slot.getTime() <= this.lastSlot) return Promise.resolve();
    this.lastSlot = slot.getTime();
    this.pending = this.run(slot, signal)
      .catch(() => {
        if (!signal.aborted) logger.error('Monitor tick failed');
      })
      .finally(() => {
        this.pending = undefined;
      });
    return this.pending;
  }
  private async run(slot: Date, signal: AbortSignal) {
    const targets = await Service.find({ probeKey: { $in: [...probeKeys] } }).limit(
      probeKeys.length,
    );
    await Promise.all(
      targets.map(async (service) => {
        try {
          const key = service.probeKey;
          if (!registered(key) || signal.aborted) return;
          await reconcile(service, this.interval, this.live);
          if (signal.aborted || (service.lastProcessedSlot && service.lastProcessedSlot >= slot))
            return;
          if (Date.now() >= slot.getTime() + this.interval) return;
          const observation = await this.probes.check(key, this.config.CHECK_TIMEOUT_MS, signal);
          // A delayed event loop must not turn a missed interval into an outage.
          if (!signal.aborted && Date.now() < slot.getTime() + this.interval)
            await record(service, slot, observation, this.interval, this.live);
        } catch {
          if (!signal.aborted)
            logger.error({ serviceId: service.id }, 'Service check processing failed');
        }
      }),
    );
  }
  async stop() {
    this.controller?.abort();
    await this.task?.destroy();
    this.task = undefined;
    await this.pending;
    await this.probes.close();
    this.controller = undefined;
    this.lastSlot = -1;
  }
}

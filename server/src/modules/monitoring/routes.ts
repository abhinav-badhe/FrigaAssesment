import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { AppError } from '../../middleware/http.ts';
import { parse, objectId } from '../../middleware/input.ts';
import { requireRole, requireCsrf } from '../auth/session.ts';
import { Service } from '../services/service.model.ts';
import { Incident } from '../incidents/incident.model.ts';
import { HealthCheck } from './health-check.model.ts';
import { registered, modes } from './probe.ts';
import { isStale } from './policy.ts';
import type { Monitor } from './engine.ts';

async function target(id: unknown) {
  const service = await Service.findById(parse(objectId, id));
  if (!service) throw new AppError(404, 'NOT_FOUND', 'Service not found.');
  return service;
}
export function healthRoutes(monitor: Monitor) {
  const router = Router();
  router.get('/:id/health', async (req, res) => {
    parse(z.strictObject({}), req.query);
    const service = await target(req.params.id);
    const key = service.probeKey;
    const tracked = registered(key);
    const now = new Date();
    const stale = isStale(service.lastCheckedAt, monitor.interval, now.getTime());
    const serviceId = service._id;
    const range = { serviceId, checkedAt: { $gte: new Date(now.getTime() - 86400000), $lte: now } };
    const [samples, [stats], incident] = await Promise.all([
      HealthCheck.find(range)
        .sort({ checkedAt: -1 })
        .limit(30)
        .select('-_id slot intervalMs checkedAt result durationMs httpStatus failureKind')
        .lean(),
      HealthCheck.aggregate<{ count: number; success: number; mean: number | null }>([
        { $match: { ...range, result: { $in: ['HEALTHY', 'DEGRADED', 'FAILED'] } } },
        {
          $group: {
            _id: null,
            count: { $sum: 1 },
            success: { $sum: { $cond: [{ $ne: ['$result', 'FAILED'] }, 1, 0] } },
            mean: { $avg: { $cond: [{ $ne: ['$result', 'FAILED'] }, '$durationMs', null] } },
          },
        },
      ]),
      tracked ? Incident.findOne({ activeProbeKey: key }).select('code recoveryConfirmedAt') : null,
    ]);
    const history = samples.map((sample, i) => {
      const older = samples[i + 1];
      const missedBefore =
        older && sample.intervalMs === older.intervalMs
          ? Math.max(
              0,
              Math.floor(
                (sample.slot.getTime() - older.slot.getTime()) /
                  (sample.intervalMs ?? monitor.interval),
              ) - 1,
            )
          : 0;
      return { ...sample, missedBefore };
    });
    res.json({
      data: {
        serviceId,
        enabled: tracked && monitor.running,
        simulated: tracked,
        stale,
        health: !tracked ? 'UNMONITORED' : stale || !monitor.running ? 'UNKNOWN' : service.health,
        mode: tracked && monitor.running ? monitor.probes.mode(key) : null,
        intervalSeconds: monitor.interval / 1000,
        failures: stale ? 0 : service.failures,
        successes: stale ? 0 : service.successes,
        lastCheckedAt: service.lastCheckedAt ?? null,
        sampleCount: stats?.count ?? 0,
        availability: stats?.count ? Math.round((stats.success * 10000) / stats.count) / 100 : null,
        averageLatencyMs: stats?.mean == null ? null : Math.round(stats.mean),
        incident: incident
          ? { id: incident.id, code: incident.code, recovered: !!incident.recoveryConfirmedAt }
          : null,
        history,
      },
    });
  });
  return router;
}
export function demoRoutes(monitor: Monitor) {
  const router = Router();
  if (!monitor.enabled) return router;
  router.post(
    '/services/:id/simulation',
    requireRole('ADMIN'),
    requireCsrf,
    rateLimit({
      windowMs: 60000,
      limit: 30,
      legacyHeaders: false,
      standardHeaders: 'draft-8',
      handler: (_req, _res, next) =>
        next(new AppError(429, 'RATE_LIMITED', 'Wait before changing the simulation.')),
    }),
    async (req, res) => {
      if (
        (!monitor.hosted &&
          !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')) ||
        !monitor.running
      )
        throw new AppError(403, 'DISABLED', 'Simulation unavailable.');
      parse(z.strictObject({}), req.query);
      const { mode } = parse(z.strictObject({ mode: z.enum(modes) }), req.body);
      const service = await target(req.params.id);
      const key = service.probeKey;
      if (!registered(key))
        throw new AppError(400, 'UNMONITORED', 'This service has no simulator.');
      if (monitor.probes.mode(key) !== mode) {
        monitor.probes.set(key, mode);
        res.locals.live.service(service.id);
      }
      res.json({ data: { serviceId: service.id, mode } });
    },
  );
  return router;
}

import type { Monitor } from '../monitoring/engine.ts';
import { isStale } from '../monitoring/policy.ts';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/http.ts';
import { objectId, pagination, parse } from '../../middleware/input.ts';
import { requireRole, requireCsrf } from '../auth/session.ts';
import { Incident } from '../incidents/incident.model.ts';
import { groupMetrics, metrics, type Counts } from '../dashboard/metrics.ts';
import { Service } from './service.model.ts';

const body = z.strictObject({
  name: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .transform((s) => s.replace(/\s+/g, ' '))
    .pipe(
      z
        .string()
        .min(2)
        .refine((s) => !/:\/\//.test(s), 'Use a service name.'),
    ),
  description: z.string().trim().max(1000).default(''),
});
export function serviceRoutes(monitor: Monitor) {
  function present(doc: InstanceType<typeof Service>, row?: Counts) {
    return {
      id: doc.id,
      name: doc.name,
      description: doc.description,
      createdBy: doc.createdBy,
      createdAt: doc.createdAt,
      health: !doc.probeKey
        ? 'UNMONITORED'
        : !monitor.running || isStale(doc.lastCheckedAt, monitor.interval)
          ? 'UNKNOWN'
          : doc.health,
      stats: metrics(row),
    };
  }
  async function withStats(docs: InstanceType<typeof Service>[]) {
    const rows = await Incident.aggregate<Counts>([
      { $match: { serviceId: { $in: docs.map((doc) => doc._id) } } },
      groupMetrics(new Date(), true),
    ]);
    const counts = new Map(rows.map((row) => [String(row._id), row]));
    return docs.map((doc) => present(doc, counts.get(doc.id)));
  }
  const serviceRoutes = Router();
  serviceRoutes.get('/', async (req, res) => {
    const { page, limit } = parse(pagination, req.query);
    const [docs, total] = await Promise.all([
      Service.find()
        // Keep the three interactive targets visible on the first page in assessment mode.
        .sort(
          monitor.hosted
            ? { probeKey: -1, nameNormalized: 1, _id: 1 }
            : { nameNormalized: 1, _id: 1 },
        )
        .skip((page - 1) * limit)
        .limit(limit),
      Service.countDocuments(),
    ]);
    res.json({ data: await withStats(docs), meta: { page, limit, total } });
  });
  serviceRoutes.get('/:id', async (req, res) => {
    const service = await Service.findById(parse(objectId, req.params.id));
    if (!service) throw new AppError(404, 'NOT_FOUND', 'Service not found.');
    res.json({ data: (await withStats([service]))[0] });
  });
  serviceRoutes.post('/', requireRole('ADMIN'), requireCsrf, async (req, res) => {
    const input = parse(body, req.body);
    const doc = await new Service({ ...input, createdBy: res.locals.user.id }).save();
    res.locals.live.service(doc.id);
    res.status(201).json({ data: present(doc) });
  });
  return serviceRoutes;
}

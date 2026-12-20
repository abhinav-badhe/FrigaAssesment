import type { RequestHandler } from 'express';
import { Incident } from '../incidents/incident.model.ts';
import { severities, states } from '../incidents/domain.ts';
import { Service } from '../services/service.model.ts';
import { groupMetrics, metrics, type Counts } from './metrics.ts';

type Bucket = { _id: string; count: number };
type Report = {
  summary: Counts[];
  severity: Bucket[];
  status: Bucket[];
  service: Bucket[];
  daily: Bucket[];
  recentActivity: unknown[];
};
function buckets(rows: Bucket[], labels: readonly string[]) {
  const counts = new Map(rows.map((row) => [String(row._id), row.count]));
  return labels.map((name) => ({ name, count: counts.get(name) ?? 0 }));
}

export async function dashboard(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 6));
  const days = Array.from({ length: 7 }, (_, index) =>
    new Date(start.getTime() + index * 86400000).toISOString().slice(0, 10),
  );
  const by = (field: string) => [{ $group: { _id: field, count: { $sum: 1 } } }];
  const [[report], services] = await Promise.all([
    Incident.aggregate<Report>([
      {
        $facet: {
          summary: [groupMetrics(now)],
          severity: by('$severity'),
          status: by('$status'),
          service: by('$serviceId'),
          daily: [
            { $match: { createdAt: { $gte: start, $lte: now } } },
            {
              $group: {
                _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'UTC' } },
                count: { $sum: 1 },
              },
            },
          ],
          recentActivity: [
            { $unwind: { path: '$events', includeArrayIndex: 'sequence' } },
            { $sort: { 'events.at': -1, _id: -1, sequence: -1 } },
            { $limit: 10 },
            { $project: { _id: 0, incidentId: '$_id', code: 1, title: 1, event: '$events' } },
          ],
        },
      },
    ]),
    Service.find().select('name').sort({ name: 1, _id: 1 }),
  ]);
  if (!report) throw new Error('Missing dashboard aggregation');
  const counts = new Map(report.service.map((row) => [String(row._id), row.count]));
  return {
    asOf: now,
    ...metrics(report.summary[0]),
    totalServices: services.length,
    bySeverity: buckets(report.severity, severities),
    byStatus: buckets(report.status, states),
    byService: services.map((service) => ({
      id: service.id,
      name: service.name,
      count: counts.get(service.id) ?? 0,
    })),
    daily: buckets(report.daily, days),
    recentActivity: report.recentActivity,
  };
}
export const dashboardRoute: RequestHandler = async (_req, res) => {
  res.json({ data: await dashboard() });
};

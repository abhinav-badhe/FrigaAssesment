import type { Types } from 'mongoose';

export type Counts = {
  _id: Types.ObjectId | null;
  total: number;
  active: number;
  resolved: number;
  activeCritical: number;
  overdue: number;
  historicalBreaches: number;
  meanMs: number | null;
};
export function groupMetrics(now: Date, byService = false) {
  const resolved = { $eq: ['$status', 'RESOLVED'] };
  const active = { $ne: ['$status', 'RESOLVED'] };
  const count = (predicate: object) => ({ $sum: { $cond: [predicate, 1, 0] } });
  return {
    $group: {
      _id: byService ? '$serviceId' : null,
      total: { $sum: 1 },
      active: count(active),
      resolved: count(resolved),
      activeCritical: count({ $and: [active, { $eq: ['$severity', 'CRITICAL'] }] }),
      overdue: count({ $and: [active, { $lt: ['$dueAt', now] }] }),
      historicalBreaches: count({ $and: [resolved, { $gt: ['$resolvedAt', '$dueAt'] }] }),
      meanMs: { $avg: { $cond: [resolved, { $subtract: ['$resolvedAt', '$createdAt'] }, null] } },
    },
  };
}
export function metrics(row?: Counts) {
  const {
    total = 0,
    active = 0,
    resolved = 0,
    activeCritical = 0,
    overdue = 0,
    historicalBreaches = 0,
    meanMs = null,
  } = row ?? {};
  return {
    total,
    active,
    resolved,
    activeCritical,
    overdue,
    historicalBreaches,
    slaCompliancePercent: resolved
      ? Math.round((1000 * (resolved - historicalBreaches)) / resolved) / 10
      : null,
    mttrMinutes: meanMs === null ? null : Math.round(meanMs / 6000) / 10,
  };
}

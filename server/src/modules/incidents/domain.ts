import { AppError } from '../../middleware/http.ts';

export const states = ['OPEN', 'INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED'] as const;
export const severities = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
export type Status = (typeof states)[number];
export type Severity = (typeof severities)[number];
const targets: Record<Severity, number> = { CRITICAL: 1, HIGH: 4, MEDIUM: 12, LOW: 24 };

export function deadline(createdAt: Date, severity: Severity) {
  return new Date(createdAt.getTime() + targets[severity] * 3600000);
}

export function timing(
  record: { createdAt: Date; dueAt: Date; resolvedAt?: Date | null },
  now: Date,
) {
  const { createdAt, dueAt, resolvedAt } = record;
  return {
    remainingMs: resolvedAt ? null : Math.max(0, dueAt.getTime() - now.getTime()),
    overdue: !resolvedAt && now > dueAt,
    breached: resolvedAt ? resolvedAt > dueAt : null,
    resolutionMs: resolvedAt ? resolvedAt.getTime() - createdAt.getTime() : null,
  };
}

const edges: Record<Status, readonly Status[]> = {
  OPEN: ['INVESTIGATING'],
  INVESTIGATING: ['IDENTIFIED'],
  IDENTIFIED: ['MONITORING'],
  MONITORING: ['INVESTIGATING', 'RESOLVED'],
  RESOLVED: [],
};
export type Transition = {
  to: Status;
  diagnosis?: string;
  mitigation?: string;
  rootCause?: string;
  resolution?: string;
  note?: string;
};
export function transition(
  current: {
    status: Status;
    assigneeId?: unknown;
    source: 'MANUAL' | 'AUTOMATIC';
    recoveryConfirmedAt?: Date | null;
  },
  input: Transition,
  at: Date,
) {
  if (!edges[current.status].includes(input.to))
    throw new AppError(409, 'INVALID_TRANSITION', 'That transition is not allowed.');
  if (!current.assigneeId)
    throw new AppError(409, 'OWNER_REQUIRED', 'Assign an owner before investigation.');
  function required(value: string | undefined, label: string) {
    if (!value?.trim()) throw new AppError(400, 'MISSING_NOTE', label + ' is required.');
    return value.trim();
  }
  const status = input.to;
  if (status === 'RESOLVED') {
    const rootCause = required(input.rootCause, 'Root cause');
    const resolution = required(input.resolution, 'Resolution summary');
    if (current.source === 'AUTOMATIC' && !current.recoveryConfirmedAt)
      throw new AppError(409, 'RECOVERY_REQUIRED', 'Wait for confirmed service recovery.');
    return { changes: { status, rootCause, resolution, resolvedAt: at }, note: resolution };
  }
  const note =
    status === 'IDENTIFIED'
      ? required(input.diagnosis, 'Diagnosis')
      : status === 'MONITORING'
        ? required(input.mitigation, 'Mitigation')
        : input.note?.trim();
  return { changes: { status }, note };
}

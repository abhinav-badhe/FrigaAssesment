import { createHash, randomBytes } from 'node:crypto';
import { AppError } from '../../middleware/http.ts';
import { Service } from '../services/service.model.ts';
import { User, type Role } from '../users/user.model.ts';
import { withTeamLock } from '../users/roles.ts';
import { Incident } from './incident.model.ts';
import { transition, timing, type Transition } from './domain.ts';
import type { Report, Queue } from './incident.schema.ts';

type Actor = { id: string; role: Role };
type RecordDoc = InstanceType<typeof Incident>;
function summary(doc: RecordDoc, now: Date) {
  const {
    id,
    code,
    title,
    serviceId,
    reporterId,
    assigneeId,
    severity,
    status,
    source,
    version,
    createdAt,
    updatedAt,
    dueAt,
  } = doc;
  return {
    id,
    code,
    title,
    serviceId,
    reporterId,
    assigneeId,
    severity,
    status,
    source,
    version,
    createdAt,
    updatedAt,
    dueAt,
    simulated: doc.simulated ?? false,
    resolvedAt: doc.resolvedAt ?? null,
    ...timing(doc, now),
  };
}
export function detail(doc: RecordDoc) {
  return {
    ...summary(doc, new Date()),
    description: doc.description,
    events: doc.events,
    rootCause: doc.rootCause ?? null,
    resolution: doc.resolution ?? null,
    firstFailureAt: doc.firstFailureAt ?? null,
    recoveryConfirmedAt: doc.recoveryConfirmedAt ?? null,
  };
}
export async function getIncident(id: string) {
  const doc = await Incident.findById(id);
  if (!doc) throw new AppError(404, 'NOT_FOUND', 'Incident not found.');
  return doc;
}
export function hashReport({ serviceId, severity, title, description }: Report) {
  return createHash('sha256')
    .update(JSON.stringify([serviceId, severity, title, description]))
    .digest('hex');
}
export function incidentCode() {
  return 'INC-' + randomBytes(4).toString('hex').toUpperCase();
}
export async function reportIncident(input: Report, reporterId: string, requestKey: string) {
  const requestHash = hashReport(input);
  function replay(doc: RecordDoc) {
    if (doc.requestHash !== requestHash)
      throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'This key was used for a different report.');
    return { doc, created: false };
  }
  const lookup = { reporterId, requestKey, source: 'MANUAL' as const };
  const existing = await Incident.findOne(lookup);
  if (existing) return replay(existing);
  if (!(await Service.exists({ _id: input.serviceId })))
    throw new AppError(404, 'NOT_FOUND', 'Service not found.');
  for (let attempt = 0; attempt < 4; attempt++) {
    const at = new Date();
    const doc = new Incident({
      ...input,
      ...lookup,
      requestHash,
      code: incidentCode(),
      createdAt: at,
      events: [{ type: 'OPENED', actorType: 'USER', actorId: reporterId, at, to: 'OPEN' }],
    });
    try {
      await doc.save();
      return { doc, created: true };
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 11000))
        throw error;
      const winner = await Incident.findOne(lookup);
      if (winner) return replay(winner);
      // A display code collision is independent of a submission retry.
    }
  }
  throw new AppError(503, 'CODE_UNAVAILABLE', 'Retry with the same idempotency key.');
}

export async function listIncidents(query: Queue) {
  const { page, limit, q, assigneeId, overdue, active, sort, order, ...filters } = query;
  const now = new Date();
  const conditions: Record<string, unknown>[] = [filters];
  if (active) conditions.push({ status: active === 'true' ? { $ne: 'RESOLVED' } : 'RESOLVED' });
  if (q) {
    const literal = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    conditions.push({ $or: [{ title: literal }, { code: literal }] });
  }
  if (assigneeId) conditions.push({ assigneeId: assigneeId === 'unassigned' ? null : assigneeId });
  if (overdue) {
    const late = { status: { $ne: 'RESOLVED' }, dueAt: { $lt: now } };
    conditions.push(overdue === 'true' ? late : { $nor: [late] });
  }
  const filter = { $and: conditions };
  const direction = order === 'asc' ? 1 : -1;
  const [records, total] = await Promise.all([
    Incident.find(filter)
      .select(
        'code title serviceId reporterId assigneeId severity status source simulated version createdAt updatedAt dueAt resolvedAt',
      )
      .sort({ [sort]: direction, _id: direction })
      .skip((page - 1) * limit)
      .limit(limit),
    Incident.countDocuments(filter),
  ]);
  return { data: records.map((doc) => summary(doc, now)), meta: { page, limit, total } };
}

function stale() {
  return new AppError(409, 'STALE_VERSION', 'Reload the latest incident before retrying.');
}
function checkChange(doc: RecordDoc, actor: Actor, expectedVersion: number, selfClaim = false) {
  const canManage =
    actor.role === 'ADMIN' ||
    (actor.role === 'ENGINEER' &&
      (doc.reporterId?.equals(actor.id) || doc.assigneeId?.equals(actor.id)));
  if (!canManage && !(actor.role === 'ENGINEER' && selfClaim && !doc.assigneeId)) {
    // The losing claimant can see the record but cannot take it from its new owner.
    if (selfClaim && actor.role === 'ENGINEER' && expectedVersion < doc.version) throw stale();
    throw new AppError(
      403,
      'FORBIDDEN',
      'Only the reporter, owner or Admin can update this incident.',
    );
  }
  if (expectedVersion !== doc.version) throw stale();
  if (doc.status === 'RESOLVED')
    throw new AppError(409, 'RESOLVED', 'Resolved incidents are read-only.');
}

async function persist(
  doc: RecordDoc,
  actor: Actor,
  changes: Record<string, unknown>,
  event: Record<string, unknown>,
  at: Date,
) {
  const updated = await Incident.findOneAndUpdate(
    {
      _id: doc._id,
      version: doc.version,
      status: doc.status,
      assigneeId: doc.assigneeId ?? null,
      ...(doc.source === 'AUTOMATIC' && changes.status === 'RESOLVED'
        ? { recoveryConfirmedAt: doc.recoveryConfirmedAt }
        : {}),
    },
    {
      $set: { ...changes, updatedAt: at },
      $inc: { version: 1 },
      $push: { events: { ...event, from: doc.status, actorId: actor.id, actorType: 'USER', at } },
      ...(changes.status === 'RESOLVED' ? { $unset: { activeProbeKey: 1 } } : {}),
    },
    { returnDocument: 'after', runValidators: true, timestamps: false },
  );
  if (!updated) throw stale();
  return updated;
}
export function assign(
  id: string,
  actor: Actor,
  sessionVersion: number,
  assigneeId: string,
  expectedVersion: number,
) {
  return withTeamLock(async () => {
    if (!(await User.exists({ _id: actor.id, role: actor.role, sessionVersion })))
      throw new AppError(403, 'FORBIDDEN', 'Session no longer valid.');
    const doc = await getIncident(id);
    checkChange(doc, actor, expectedVersion, actor.id === assigneeId);
    if (doc.assigneeId?.equals(assigneeId))
      throw new AppError(409, 'UNCHANGED_OWNER', 'Already assigned to this owner.');
    const owner = await User.findById(assigneeId).select('role');
    if (!owner) throw new AppError(404, 'NOT_FOUND', 'Owner not found.');
    if (owner.role === 'VIEWER')
      throw new AppError(400, 'INVALID_OWNER', 'Select an Engineer or Admin.');
    return persist(
      doc,
      actor,
      { assigneeId: owner._id },
      {
        type: 'ASSIGNED',
        to: doc.status,
        previousAssigneeId: doc.assigneeId,
        assigneeId: owner._id,
      },
      new Date(),
    );
  });
}
export async function advance(
  id: string,
  actor: Actor,
  input: Transition & { expectedVersion: number },
) {
  const doc = await getIncident(id);
  checkChange(doc, actor, input.expectedVersion);
  const at = new Date();
  const { changes, note } = transition(doc, input, at);
  return persist(doc, actor, changes, { type: 'TRANSITIONED', to: input.to, note }, at);
}

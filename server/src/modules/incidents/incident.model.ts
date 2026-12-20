import { Schema, model, type InferSchemaType } from 'mongoose';
import { probeKeys } from '../services/service.model.ts';

const states = ['OPEN', 'INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED'] as const;
const targets = { CRITICAL: 1, HIGH: 4, MEDIUM: 12, LOW: 24 } as const;
const owner = { type: Schema.Types.ObjectId, ref: 'User', default: null } as const;
const note = { type: String, trim: true, maxlength: 1000, minlength: 1 } as const;
const eventSchema = new Schema(
  {
    type: {
      type: String,
      enum: ['OPENED', 'ASSIGNED', 'TRANSITIONED', 'RECOVERED', 'RELAPSED'],
      required: true,
    },
    actorType: { type: String, enum: ['USER', 'SYSTEM'], required: true },
    actorId: owner,
    at: { type: Date, required: true, default: Date.now },
    from: { type: String, enum: states, default: null },
    to: { type: String, enum: states, required: true },
    previousAssigneeId: owner,
    assigneeId: owner,
    note,
    eventKey: { type: String, maxlength: 120 },
  },
  { _id: false, strict: 'throw' },
);
eventSchema.pre('validate', function () {
  if ((this.actorType === 'USER') !== Boolean(this.actorId))
    this.invalidate('actorId', 'Actor mismatch');
  if (this.type === 'RECOVERED' && !this.eventKey)
    this.invalidate('eventKey', 'Recovery slot required');
});
const schema = new Schema(
  {
    code: {
      type: String,
      required: true,
      immutable: true,
      match: /^INC-[A-F0-9]{8}$/,
      unique: true,
    },
    title: { type: String, trim: true, minlength: 5, maxlength: 120, required: true },
    description: { type: String, trim: true, minlength: 10, maxlength: 2000, required: true },
    serviceId: { type: Schema.Types.ObjectId, ref: 'Service', required: true, immutable: true },
    reporterId: { ...owner, immutable: true },
    assigneeId: owner,
    source: { type: String, enum: ['MANUAL', 'AUTOMATIC'], required: true, immutable: true },
    activeProbeKey: { type: String, enum: probeKeys },
    firstFailureAt: Date,
    recoveryConfirmedAt: Date,
    recoverySlot: Date,
    requestKey: { type: String, trim: true, minlength: 1, maxlength: 128, immutable: true },
    requestHash: { type: String, match: /^[a-f0-9]{64}$/, immutable: true },
    fixtureKey: { type: String, immutable: true },
    severity: { type: String, enum: Object.keys(targets), required: true, immutable: true },
    status: { type: String, enum: states, required: true, default: 'OPEN' },
    createdAt: { type: Date, default: Date.now, immutable: true, required: true },
    dueAt: { type: Date, required: true, immutable: true },
    resolvedAt: Date,
    rootCause: note,
    resolution: note,
    version: { type: Number, required: true, default: 0, min: 0, validate: Number.isSafeInteger },
    events: {
      type: [eventSchema],
      required: true,
      validate: (events: unknown[]) => events.length > 0,
    },
  },
  { timestamps: true, strict: 'throw', versionKey: false },
);
schema.pre('validate', function () {
  const automatic = this.source === 'AUTOMATIC';
  const resolved = this.status === 'RESOLVED';
  if (this.isNew && this.createdAt && this.severity in targets) {
    this.dueAt = new Date(
      this.createdAt.getTime() + targets[this.severity as keyof typeof targets] * 3600000,
    );
  }
  if (automatic) {
    if (this.reporterId || this.requestKey || this.requestHash || !this.firstFailureAt)
      this.invalidate('source', 'Invalid automatic report');
    if (resolved && !this.recoveryConfirmedAt)
      this.invalidate('recoveryConfirmedAt', 'Recovery required');
  } else if (!this.reporterId || !this.requestKey || !this.requestHash)
    this.invalidate('reporterId', 'Manual report requires reporter and idempotency fields');
  if (Boolean(this.activeProbeKey) !== (automatic && !resolved))
    this.invalidate('activeProbeKey', 'Invalid active probe');
  if (this.status !== 'OPEN' && !this.assigneeId) this.invalidate('assigneeId', 'Owner required');
  if (resolved && (!this.resolvedAt || !this.rootCause || !this.resolution))
    this.invalidate('resolution', 'Incomplete resolution');
  if (!resolved && this.resolvedAt) this.invalidate('resolvedAt', 'Incident is still active');
});
schema.index({ createdAt: -1, _id: -1 });
schema.index({ status: 1, createdAt: -1, _id: -1 });
schema.index({ serviceId: 1, createdAt: -1, _id: -1 });
schema.index(
  { reporterId: 1, requestKey: 1 },
  { unique: true, partialFilterExpression: { source: 'MANUAL', requestKey: { $type: 'string' } } },
);
for (const key of ['activeProbeKey', 'fixtureKey']) {
  schema.index(
    { [key]: 1 },
    { unique: true, partialFilterExpression: { [key]: { $type: 'string' } } },
  );
}
export type IncidentRecord = InferSchemaType<typeof schema>;
export const Incident = model('Incident', schema);

import { Schema, model, type InferSchemaType } from 'mongoose';

const schema = new Schema(
  {
    serviceId: { type: Schema.Types.ObjectId, ref: 'Service', required: true },
    slot: { type: Date, required: true },
    intervalMs: { type: Number, min: 1000, max: 3600000, validate: Number.isSafeInteger },
    checkedAt: { type: Date, required: true, default: Date.now },
    result: { type: String, enum: ['HEALTHY', 'DEGRADED', 'FAILED', 'UNKNOWN'], required: true },
    durationMs: { type: Number, min: 0, validate: Number.isFinite },
    httpStatus: { type: Number, min: 100, max: 599, validate: Number.isInteger },
    failureKind: { type: String, enum: ['HTTP', 'CONNECTION', 'TIMEOUT'] },
  },
  { collection: 'healthChecks', timestamps: true, strict: 'throw', versionKey: false },
);
schema.pre('validate', function () {
  if (this.result !== 'UNKNOWN' && this.durationMs == null)
    this.invalidate('durationMs', 'Duration required');
  if (this.result === 'FAILED' && !this.failureKind)
    this.invalidate('failureKind', 'Failure reason required');
  if (this.result !== 'FAILED' && this.failureKind)
    this.invalidate('failureKind', 'Unexpected failure reason');
  if (
    ['HEALTHY', 'DEGRADED'].includes(this.result) &&
    (!this.httpStatus || this.httpStatus < 200 || this.httpStatus >= 300)
  )
    this.invalidate('httpStatus', 'Expected successful HTTP status');
});
schema.index({ serviceId: 1, slot: -1 }, { unique: true });
schema.index({ serviceId: 1, checkedAt: -1 });
schema.index({ checkedAt: 1 }, { expireAfterSeconds: 604800 });
export type HealthCheckRecord = InferSchemaType<typeof schema>;
export const HealthCheck = model('HealthCheck', schema);

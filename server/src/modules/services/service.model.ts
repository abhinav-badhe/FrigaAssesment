import { Schema, model, type InferSchemaType } from 'mongoose';

export const probeKeys = ['payment', 'catalog', 'orders'] as const;
const schema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
    nameNormalized: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      unique: true,
      maxlength: 100,
    },
    description: { type: String, trim: true, maxlength: 1000, default: '' },
    probeKey: { type: String, enum: probeKeys, immutable: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    lastProcessedSlot: Date,
    lastCheckedAt: Date,
    checkIntervalMs: Number,
    failures: { type: Number, min: 0, default: 0 },
    successes: { type: Number, min: 0, default: 0 },
    failureStartedAt: Date,
    health: {
      type: String,
      enum: ['UNKNOWN', 'HEALTHY', 'DEGRADED', 'FAILED', 'DOWN', 'UNMONITORED'],
      required: true,
      default: 'UNMONITORED',
    },
  },
  { timestamps: true, strict: 'throw', versionKey: false },
);
schema.pre('validate', function () {
  if (this.name) this.nameNormalized = this.name.toLowerCase();
  if (!this.probeKey && this.health !== 'UNMONITORED')
    this.invalidate('health', 'No probe registered');
  if (this.probeKey && this.health === 'UNMONITORED') this.health = 'UNKNOWN';
});
schema.index(
  { probeKey: 1 },
  { unique: true, partialFilterExpression: { probeKey: { $type: 'string' } } },
);
export type ServiceRecord = InferSchemaType<typeof schema>;
export const Service = model('Service', schema);

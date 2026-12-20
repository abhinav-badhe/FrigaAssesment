import { Schema, model, type InferSchemaType } from 'mongoose';

export const roles = ['ADMIN', 'ENGINEER', 'VIEWER'] as const;
export type Role = (typeof roles)[number];
const schema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    emailNormalized: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
      unique: true,
    },
    passwordHash: { type: String, required: true, select: false, match: /^\$argon2id\$/ },
    role: { type: String, required: true, enum: roles, default: 'VIEWER' },
    sessionVersion: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
      default: 0,
      select: false,
    },
    fixtureKey: { type: String, immutable: true },
  },
  { timestamps: true, strict: 'throw', versionKey: false },
);
schema.index(
  { fixtureKey: 1 },
  { unique: true, partialFilterExpression: { fixtureKey: { $type: 'string' } } },
);
export type UserRecord = InferSchemaType<typeof schema>;
export const User = model('User', schema);

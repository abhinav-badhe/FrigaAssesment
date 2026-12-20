import { randomBytes } from 'node:crypto';
import { databaseName, type Config } from '../config/env.ts';
import { hashPassword } from '../modules/auth/password.ts';
import { Service } from '../modules/services/service.model.ts';
import { User } from '../modules/users/user.model.ts';

const accounts = [
  ['admin', 'Demo Admin', 'ADMIN'],
  ['engineer1', 'Alex Morgan', 'ENGINEER'],
  ['engineer2', 'Sam Chen', 'ENGINEER'],
  ['viewer', 'Demo Viewer', 'VIEWER'],
] as const;
const services = [
  ['payment', 'Payment API'],
  ['catalog', 'Catalog API'],
  ['orders', 'Orders API'],
] as const;

export function assertDemoTarget(config: Config) {
  if (
    config.NODE_ENV !== 'development' ||
    !config.DEMO_MODE ||
    databaseName(config.MONGODB_URI) !== 'incidentflow_dev'
  ) {
    throw new Error(
      'Demo scripts require a dedicated incidentflow_dev database in development demo mode.',
    );
  }
}

export async function populateDemo(
  onCreated: (email: string, password: string) => void,
  reset = false,
) {
  for (const [fixtureKey, name, role] of accounts) {
    const existing = await User.findOne({ fixtureKey });
    if (reset !== Boolean(existing)) continue;
    const password = randomBytes(18).toString('base64url');
    const passwordHash = await hashPassword(password);
    if (existing) {
      await User.updateOne(
        { _id: existing._id, fixtureKey },
        { $set: { passwordHash }, $inc: { sessionVersion: 1 } },
      );
      onCreated(existing.emailNormalized, password);
    } else {
      const emailNormalized = fixtureKey + '@incidentflow.example';
      const result = await User.updateOne(
        { fixtureKey },
        {
          $setOnInsert: {
            fixtureKey,
            name,
            role,
            emailNormalized,
            passwordHash,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        },
        { upsert: true, timestamps: false, runValidators: true },
      );
      if (result.upsertedCount) onCreated(emailNormalized, password);
    }
  }
  if (reset) return;
  const admin = await User.findOne({ fixtureKey: 'admin' }).orFail();
  for (const [probeKey, name] of services) {
    await Service.updateOne(
      { probeKey },
      {
        $setOnInsert: {
          name,
          nameNormalized: name.toLowerCase(),
          probeKey,
          createdBy: admin._id,
          health: 'UNKNOWN',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      },
      { upsert: true, timestamps: false, runValidators: true },
    );
  }
}

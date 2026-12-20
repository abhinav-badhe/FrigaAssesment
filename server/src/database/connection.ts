import mongoose from 'mongoose';
import { setServers } from 'node:dns';
import { User } from '../modules/users/user.model.ts';
import { Service } from '../modules/services/service.model.ts';
import { Incident } from '../modules/incidents/incident.model.ts';
import { HealthCheck } from '../modules/monitoring/health-check.model.ts';

mongoose.set('bufferCommands', false);
let initialized = false;
export async function connectDatabase(uri: string, dnsServer?: string) {
  initialized = false;
  if (dnsServer && uri.startsWith('mongodb+srv://')) setServers([dnsServer]);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, autoIndex: false });
  await Promise.all([
    User.createIndexes(),
    Service.createIndexes(),
    Incident.createIndexes(),
    HealthCheck.createIndexes(),
  ]);
  initialized = true;
}
export function databaseAvailable() {
  return initialized && mongoose.connection.readyState === 1;
}
export async function isReady() {
  const { db, readyState } = mongoose.connection;
  if (!initialized || readyState !== 1 || !db) return false;
  try {
    return (await db.command({ ping: 1 }, { timeoutMS: 1500 })).ok === 1;
  } catch {
    return false;
  }
}
export async function disconnectDatabase() {
  initialized = false;
  await mongoose.disconnect();
}

import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { createApp } from '../app.ts';
import { readConfig } from '../config/env.ts';
import { connectDatabase, disconnectDatabase } from '../database/connection.ts';
import { Monitor } from '../modules/monitoring/engine.ts';
import { LiveUpdates } from '../realtime/live.ts';
import { populateDemo } from './demo.ts';
import { populateIncidents } from './incident-fixtures.ts';

if (!process.stdout.isTTY || process.env.CI || process.env.NODE_ENV === 'production')
  throw new Error('Run the local demo in a private development terminal.');

// Never inherit an Atlas URI or the deployed session secret.
const mongo = await MongoMemoryServer.create();
const site = express();
const server = site.listen(0, '127.0.0.1');
const live = new LiveUpdates();
let monitor: Monitor | undefined;
try {
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No local port');
  const origin = 'http://127.0.0.1:' + address.port;
  const settings = readConfig({
    NODE_ENV: 'development',
    APP_ORIGIN: origin,
    MONGODB_URI: mongo.getUri('incidentflow_dev'),
    JWT_SECRET: randomBytes(32).toString('hex'),
    DEMO_MODE: 'true',
    MONITOR_ENABLED: 'true',
    CHECK_INTERVAL_SECONDS: '5',
    CHECK_TIMEOUT_MS: '3000',
  });
  await connectDatabase(settings.MONGODB_URI);
  await populateDemo((email, password) => process.stdout.write(email + '    ' + password + '\n'));
  await populateIncidents();
  await populateIncidents(true);
  monitor = new Monitor(settings, live);
  const dist = fileURLToPath(new URL('../../../client/dist/', import.meta.url));
  site.use(express.static(dist));
  site.get(/^(?!\/(api|docs|openapi\.json|healthz|readyz)\b).*/, (_req, res) =>
    res.sendFile(dist + 'index.html'),
  );
  site.use(createApp(settings, live, monitor));
  live.attach(server, settings);
  await monitor.start();
  console.log('Temporary demo at', origin, 'Press Ctrl+C to stop and discard demo data.');
  await new Promise<void>((resolve) => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
} finally {
  await monitor?.stop();
  await live.close();
  server.close();
  await disconnectDatabase();
  await mongo.stop();
}

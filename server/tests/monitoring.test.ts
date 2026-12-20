import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { io, type Socket } from 'socket.io-client';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import request from 'supertest';
import { SignJWT } from 'jose';
import { readConfig } from '../src/config/env.ts';
import { connectDatabase, disconnectDatabase } from '../src/database/connection.ts';
import { populateDemo } from '../src/scripts/demo.ts';
import { Service } from '../src/modules/services/service.model.ts';
import { Incident } from '../src/modules/incidents/incident.model.ts';
import { HealthCheck } from '../src/modules/monitoring/health-check.model.ts';
import { LiveUpdates } from '../src/realtime/live.ts';
import { Monitor, record, reconcile } from '../src/modules/monitoring/engine.ts';
import {
  classify,
  DemoProbes,
  registered,
  type Observation,
} from '../src/modules/monitoring/probe.ts';
import { isStale, slotAt, streak } from '../src/modules/monitoring/policy.ts';
import { createApp } from '../src/app.ts';

const origin = 'http://localhost:5173';
const config = readConfig({
  NODE_ENV: 'test',
  APP_ORIGIN: origin,
  DEMO_MODE: 'true',
  MONITOR_ENABLED: 'true',
  JWT_SECRET: randomBytes(32).toString('hex'),
  CHECK_INTERVAL_SECONDS: '60',
});
const live = new LiveUpdates();
const monitor = new Monitor(config, live);
const app = createApp(config, live, monitor);
const server = createServer(app);
let mongo: MongoMemoryServer, address: string;
const accounts = new Map<string, string>();
const base = '/api/v1';
async function login(key: string) {
  const email = key + '@incidentflow.example';
  const r = await request(app)
    .post(base + '/auth/login')
    .set('Origin', origin)
    .send({ email, password: accounts.get(email) })
    .expect(200);
  const cookie = String(r.headers['set-cookie']?.[0]).split(';')[0]!;
  const headers = { Origin: origin, Cookie: cookie, 'X-CSRF-Token': String(r.body.data.csrfToken) };
  return { headers, cookie, id: String(r.body.data.user.id) };
}
type Account = Awaited<ReturnType<typeof login>>;
let admin: Account, viewer: Account, engineer: Account, service: InstanceType<typeof Service>;
const good = classify(200, 18),
  bad = classify(503, 32);
const interval = 10000;
const now = slotAt(Date.now(), interval).getTime();
const slot = (n: number) => new Date(now + (n - 30) * interval);
async function feed(n: number, outcome: Observation = bad) {
  await record(service, slot(n), outcome, interval, live, slot(n));
}
function health() {
  return request(app)
    .get(base + '/services/' + service.id + '/health')
    .set(viewer.headers);
}
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await connectDatabase(mongo.getUri('incidentflow_test'));
  await populateDemo((email, password) => accounts.set(email, password));
  [admin, viewer, engineer] = await Promise.all([
    login('admin'),
    login('viewer'),
    login('engineer1'),
  ]);
  live.attach(server, config);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const info = server.address();
  if (!info || typeof info === 'string') throw new Error('Missing address');
  address = 'http://127.0.0.1:' + info.port;
}, 600000);
beforeEach(async () => {
  if (
    Incident.db.name !== 'incidentflow_test' ||
    Incident.db.port !== mongo.instanceInfo?.port ||
    Incident.db.host !== '127.0.0.1'
  )
    throw new Error('Unsafe test target');
  await monitor.stop();
  await Incident.deleteMany({});
  await HealthCheck.deleteMany({});
  await Service.updateMany(
    {},
    {
      $unset: { lastProcessedSlot: 1, lastCheckedAt: 1, failureStartedAt: 1, checkIntervalMs: 1 },
      $set: { failures: 0, successes: 0, health: 'UNKNOWN' },
    },
  );
  service = await Service.findOne({ probeKey: 'payment' }).orFail();
});
afterAll(async () => {
  await monitor.stop();
  await live.close();
  await disconnectDatabase();
  await mongo?.stop();
}, 30000);
it('rejects every unregistered destination before HTTP and treats redirects as failures', async () => {
  const probes = new DemoProbes();
  for (const name of [
    'localhost',
    'http://127.0.0.1',
    'https://10.0.0.1',
    'http://169.254.169.254',
    '::1',
    'payment/../orders',
    '__proto__',
    'example.org',
  ]) {
    expect(registered(name)).toBe(false);
    await expect(probes.check(name, 100, new AbortController().signal)).rejects.toThrow(
      'Unknown probe',
    );
  }
  expect(classify(302, 12).result).toBe('FAILED');
  expect(classify(204, 1000).result).toBe('HEALTHY');
  expect(classify(200, 1001).result).toBe('DEGRADED');
});
it('uses bounded real loopback probes for healthy, degraded, HTTP error and timeout', async () => {
  const probes = new DemoProbes();
  await probes.start();
  try {
    const check = (timeout = 2500) => probes.check('orders', timeout, new AbortController().signal);
    expect(await check()).toMatchObject({ httpStatus: 200, result: 'HEALTHY' });
    probes.set('orders', 'slow');
    expect((await check()).result).toBe('DEGRADED');
    probes.set('orders', 'error');
    expect(await check()).toMatchObject({ result: 'FAILED', failureKind: 'HTTP', httpStatus: 503 });
    probes.set('orders', 'timeout');
    expect(await check(80)).toMatchObject({ failureKind: 'TIMEOUT', result: 'FAILED' });
  } finally {
    await probes.close();
  }
});
it('breaks streaks on missing slots, degraded responses and interval changes', () => {
  const previous = {
    lastProcessedSlot: slot(1),
    successes: 0,
    failures: 2,
    checkIntervalMs: interval,
  };
  expect(
    streak(previous, { slot: slot(3), checkedAt: slot(3), result: 'FAILED' }, interval).failures,
  ).toBe(1);
  expect(
    streak(previous, { slot: slot(2), checkedAt: slot(2), result: 'DEGRADED' }, interval),
  ).toMatchObject({ failures: 0, successes: 0 });
  expect(
    streak(previous, { slot: slot(2), checkedAt: slot(2), result: 'FAILED' }, 5000).failures,
  ).toBe(1);
  expect(isStale(slot(1), interval, slot(3).getTime())).toBe(true);
});
it('creates one Critical incident only after three consecutive failures and preserves evidence', async () => {
  await feed(1);
  await feed(2);
  await feed(3, good);
  await feed(4);
  await feed(5);
  expect(await Incident.countDocuments()).toBe(0);
  await feed(6);
  await feed(7);
  const doc = await Incident.findOne().orFail();
  expect(doc).toMatchObject({
    severity: 'CRITICAL',
    source: 'AUTOMATIC',
    simulated: true,
    firstFailureAt: slot(4),
    reporterId: null,
    assigneeId: null,
    status: 'OPEN',
  });
  expect(doc.events).toHaveLength(1);
  expect(doc.events[0]?.actorType).toBe('SYSTEM');
  expect(doc.dueAt.getTime() - doc.createdAt.getTime()).toBe(3600000);
  expect(service.health).toBe('DOWN');
  expect(await Incident.countDocuments()).toBe(1);
});
it('deduplicates racing samples and replays safely after an interrupted checkpoint', async () => {
  await feed(1);
  await feed(2);
  const other = await Service.findById(service.id).orFail();
  await Promise.all([feed(3), record(other, slot(3), bad, interval, live, slot(3))]);
  expect(await HealthCheck.countDocuments()).toBe(3);
  expect(await Incident.countDocuments()).toBe(1);
  await HealthCheck.create({ serviceId: service._id, slot: slot(4), checkedAt: slot(4), ...good });
  await HealthCheck.create({ serviceId: service._id, slot: slot(5), checkedAt: slot(5), ...good });
  const restarted = await Service.findById(service.id).orFail();
  await reconcile(restarted, interval, live);
  await reconcile(restarted, interval, live);
  expect((await Incident.findOne().orFail()).events.map((e) => e.type)).toEqual([
    'OPENED',
    'RECOVERED',
  ]);
});
it('requires two healthy checks, invalidates recovery on relapse and keeps the workflow active', async () => {
  for (const n of [1, 2, 3]) await feed(n);
  await feed(4, good);
  await feed(5, classify(200, 1200));
  await feed(6, good);
  expect(service.health).toBe('DOWN');
  await feed(7, good);
  await feed(8, good);
  const doc = await Incident.findOne().orFail();
  expect(doc.recoveryConfirmedAt).toEqual(slot(7));
  expect(doc.status).toBe('OPEN');
  await feed(9);
  expect((await Incident.findById(doc.id))?.recoveryConfirmedAt).toBeUndefined();
  await feed(10, good);
  await feed(11, good);
  const latest = await Incident.findById(doc.id).orFail();
  expect(latest.events.map((e) => e.type)).toEqual([
    'OPENED',
    'RECOVERED',
    'RELAPSED',
    'RECOVERED',
  ]);
  expect(latest.version).toBe(3);
});
it('reports null for no samples and excludes gaps and expired samples from 24h metrics', async () => {
  expect((await health().expect(200)).body.data).toMatchObject({
    availability: null,
    sampleCount: 0,
    averageLatencyMs: null,
  });
  await feed(-9000);
  for (let i = 1; i <= 8; i++) await feed(i, good);
  await feed(10, classify(200, 1206));
  await feed(11, { result: 'FAILED', failureKind: 'TIMEOUT', durationMs: 3000 });
  const summary = (await health()).body.data;
  expect(summary.history[1].missedBefore).toBe(1);
  expect(summary).toMatchObject({
    sampleCount: 10,
    availability: 90,
    averageLatencyMs: 150,
    stale: true,
    health: 'UNKNOWN',
  });
});
it('protects simulation with session, role, origin, CSRF and a strict body', async () => {
  await monitor.start();
  const path = base + '/demo/services/' + service.id + '/simulation';
  const send = (actor: Account) => request(app).post(path).set(actor.headers);
  await request(app)
    .get(base + '/services/' + service.id + '/health')
    .expect(401);
  await request(app).post(path).set('Origin', origin).send({ mode: 'error' }).expect(401);
  for (const actor of [viewer, engineer]) await send(actor).send({ mode: 'error' }).expect(403);
  await send(admin).unset('X-CSRF-Token').send({ mode: 'error' }).expect(403);
  await send(admin).set('Origin', 'https://example.org').send({ mode: 'error' }).expect(403);
  await send(admin).send({ mode: 'error', url: 'http://127.0.0.1' }).expect(400);
  await send(admin).send({ mode: 'invalid' }).expect(400);
  await send(admin).send({ mode: 'error' }).expect(200);
  expect(monitor.probes.mode('payment')).toBe('error');
  const disabled = createApp({ ...config, MONITOR_ENABLED: false });
  await request(disabled).post(path).set(admin.headers).send({ mode: 'healthy' }).expect(404);
});
it('never schedules production probes or nonlocal demos', () => {
  expect(new Monitor({ ...config, NODE_ENV: 'production' }, live).enabled).toBe(false);
  expect(() =>
    readConfig({
      ...process.env,
      NODE_ENV: 'test',
      JWT_SECRET: config.JWT_SECRET,
      APP_ORIGIN: 'https://example.org',
      MONITOR_ENABLED: 'true',
      DEMO_MODE: 'true',
    }),
  ).toThrow();
});
it('starts once, shares in-flight work and cancels pending probes during shutdown', async () => {
  const spy = vi.spyOn(monitor.probes, 'check');
  monitor.probes.set('payment', 'timeout');
  const start = monitor.start();
  await vi.waitFor(() => expect(spy).toHaveBeenCalled(), { timeout: 2500 });
  await monitor.start();
  const first = monitor.tick(),
    second = monitor.tick();
  expect(first).toBe(second);
  await monitor.stop();
  await start;
  expect(monitor.running).toBe(false);
  const calls = spy.mock.calls.length;
  await monitor.tick(Date.now() + 60000);
  expect(spy.mock.calls.length).toEqual(calls);
  expect(calls).toBe(3);
  spy.mockRestore();
});
function socket(cookie?: string, source = origin, ticket?: string) {
  return io(address, {
    transports: ['websocket'],
    forceNew: true,
    autoConnect: false,
    reconnection: false,
    auth: ticket ? { ticket } : {},
    extraHeaders: { Origin: source, ...(cookie ? { Cookie: cookie } : {}) },
  });
}
function event(client: Socket, name: string) {
  return new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Missing event: ' + name)), 3000);
    client.once(name, (value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}
async function join(client: Socket, expected = 'connect') {
  const result = event(client, expected);
  client.connect();
  await result;
}
it('denies missing and invalid cookies and foreign socket origins', async () => {
  for (const client of [
    socket(),
    socket('incidentflow_session=invalid'),
    socket(admin.cookie, 'https://untrusted.example'),
  ]) {
    try {
      await join(client, 'connect_error');
      expect(client.connected).toBe(false);
    } finally {
      client.disconnect();
    }
  }
});
it('issues CSRF-protected single-use socket tickets for split hosting', async () => {
  const path = base + '/realtime/ticket';
  await request(app).post(path).set(admin.headers).unset('X-CSRF-Token').send({}).expect(403);
  const result = await request(app).post(path).set(admin.headers).send({}).expect(200);
  const first = socket(undefined, origin, result.body.data.ticket),
    replay = socket(undefined, origin, result.body.data.ticket);
  try {
    await join(first);
    await join(replay, 'connect_error');
  } finally {
    first.disconnect();
    replay.disconnect();
  }
});
it('publishes minimal persisted incident and service events to authenticated viewers', async () => {
  const client = socket(viewer.cookie);
  try {
    await join(client);
    const check = event(client, 'service.checked');
    await feed(1);
    expect(await check).toEqual({ id: service.id, slot: slot(1).toISOString(), health: 'FAILED' });
    await feed(2);
    const opened = event(client, 'incident.changed');
    await feed(3);
    const doc = await Incident.findOne().orFail();
    expect(await opened).toEqual({ id: doc.id, version: 0 });
    const refused = event(client, 'disconnect');
    client.emit('incident.changed', { id: doc.id });
    await refused;
  } finally {
    client.disconnect();
  }
});
it('disconnects an expiring socket without waiting for a later request', async () => {
  const token = await new SignJWT({ version: 0 })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('incidentflow-api')
    .setAudience('incidentflow-web')
    .setSubject(admin.id)
    .setJti('expiry')
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + 2)
    .sign(Buffer.from(config.JWT_SECRET, 'hex'));
  const client = socket('incidentflow_session=' + token);
  try {
    await join(client);
    await event(client, 'disconnect');
    expect(client.connected).toBe(false);
  } finally {
    client.disconnect();
  }
});
it('disconnects all devices on logout and rejects the revoked cookie', async () => {
  const user = await login('engineer2');
  const client = socket(user.cookie);
  try {
    await join(client);
    const gone = event(client, 'disconnect');
    await request(app)
      .post(base + '/auth/logout')
      .set(user.headers)
      .send({})
      .expect(204);
    await gone;
    await join(client, 'connect_error');
  } finally {
    client.disconnect();
  }
});
it('revokes sockets immediately on role changes', async () => {
  const user = await login('engineer2');
  const client = socket(user.cookie);
  try {
    await join(client);
    const gone = event(client, 'disconnect');
    await request(app)
      .patch(base + '/users/' + user.id + '/role')
      .set(admin.headers)
      .send({ role: 'VIEWER' })
      .expect(200);
    await gone;
    expect(client.connected).toBe(false);
  } finally {
    client.disconnect();
  }
});
it('requires three fresh failures after a human closes a recovered outage', async () => {
  service = await Service.findOne({ probeKey: 'orders' }).orFail();
  for (const n of [1, 2, 3]) await feed(n);
  const doc = await Incident.findOne().orFail();
  expect(doc.severity).toBe('HIGH');
  await feed(4, good);
  await feed(5, good);
  const path = base + '/incidents/' + doc.id;
  await request(app)
    .patch(path + '/assignment')
    .set(admin.headers)
    .send({ assigneeId: admin.id, expectedVersion: 1 })
    .expect(200);
  for (const [index, input] of [
    { to: 'INVESTIGATING' },
    { to: 'IDENTIFIED', diagnosis: 'Timeout' },
    { to: 'MONITORING', mitigation: 'Restored service' },
    { to: 'RESOLVED', rootCause: 'Test outage', resolution: 'Verified' },
  ].entries()) {
    await request(app)
      .post(path + '/transitions')
      .set(admin.headers)
      .send({ ...input, expectedVersion: index + 2 })
      .expect(200);
  }
  const start = Date.now() + 1;
  for (let n = 1; n <= 3; n++) {
    const next = new Date(start + interval * n);
    await record(service, next, bad, interval, live, next);
    expect(await Incident.countDocuments()).toBe(n === 3 ? 2 : 1);
  }
  expect(await Incident.countDocuments({ activeProbeKey: 'orders' })).toBe(1);
});
it('rejects simulated targets on unmonitored services and disallows query-based inputs', async () => {
  const manual = await new Service({ name: 'Internal directory', createdBy: admin.id }).save();
  await monitor.start();
  await request(app)
    .post(base + '/demo/services/' + manual.id + '/simulation')
    .set(admin.headers)
    .send({ mode: 'error' })
    .expect(400);
  await request(app)
    .get(base + '/services/' + manual.id + '/health')
    .set(viewer.headers)
    .query({ url: 'http://localhost' })
    .expect(400);
  const status = await request(app)
    .get(base + '/services/' + manual.id + '/health')
    .set(viewer.headers)
    .expect(200);
  expect(status.body.data).toMatchObject({
    enabled: false,
    simulated: false,
    health: 'UNMONITORED',
    history: [],
  });
  await monitor.stop();
});

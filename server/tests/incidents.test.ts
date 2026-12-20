import { randomBytes, randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, describe, it, expect } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import request from 'supertest';
import { Types } from 'mongoose';
import { createApp } from '../src/app.ts';
import { readConfig, databaseName } from '../src/config/env.ts';
import { connectDatabase, disconnectDatabase } from '../src/database/connection.ts';
import { populateDemo } from '../src/scripts/demo.ts';
import { populateIncidents } from '../src/scripts/incident-fixtures.ts';
import { repairSamples } from '../src/scripts/repair-samples.ts';
import { Service } from '../src/modules/services/service.model.ts';
import { Incident } from '../src/modules/incidents/incident.model.ts';
import { dashboard } from '../src/modules/dashboard/dashboard.ts';

const origin = 'http://localhost:5173';
const app = createApp(
  readConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: origin,
    JWT_SECRET: randomBytes(32).toString('hex'),
    DEMO_MODE: 'true',
  }),
);
const base = '/api/v1';
async function signIn(email: string, password: string) {
  const agent = request.agent(app);
  const result = await agent
    .post(base + '/auth/login')
    .set('Origin', origin)
    .send({ email, password })
    .expect(200);
  const headers = { Origin: origin, 'X-CSRF-Token': String(result.body.data.csrfToken) };
  return {
    id: String(result.body.data.user.id),
    get: (path: string) => agent.get(base + path),
    post: (path: string) => agent.post(base + path).set(headers),
    assign: (id: string, assigneeId: string, expectedVersion: number) =>
      agent
        .patch(base + '/incidents/' + id + '/assignment')
        .set(headers)
        .send({ assigneeId, expectedVersion }),
    move: (id: string, to: string, expectedVersion: number, more: object = {}) =>
      agent
        .post(base + '/incidents/' + id + '/transitions')
        .set(headers)
        .send({ to, expectedVersion, ...more }),
  };
}
type Client = Awaited<ReturnType<typeof signIn>>;
let admin: Client, alice: Client, bob: Client, viewer: Client;
let mongo: MongoMemoryServer;
let serviceId: string;
const report = {
  title: 'Timeout in checkout [v2]',
  description: 'Unable to complete checkout.',
  severity: 'CRITICAL',
};
function submit(actor: Client, key: string = randomUUID(), extra: object = {}) {
  return actor
    .post('/incidents')
    .set('Idempotency-Key', key)
    .send({ ...report, serviceId, ...extra });
}
async function create(actor: Client = admin) {
  const response = await submit(actor).expect(201);
  return String(response.body.data.id);
}
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  const uri = mongo.getUri('incidentflow_test');
  if (!uri.startsWith('mongodb://127.0.0.1:') || databaseName(uri) !== 'incidentflow_test')
    throw new Error('Unsafe target');
  await connectDatabase(uri);
  const credentials = new Map<string, string>();
  await populateDemo((email, password) => credentials.set(email, password));
  const login = (key: string) => {
    const email = key + '@incidentflow.example';
    return signIn(email, credentials.get(email)!);
  };
  [admin, alice, bob, viewer] = (await Promise.all(
    ['admin', 'engineer1', 'engineer2', 'viewer'].map(login),
  )) as [Client, Client, Client, Client];
  serviceId = (await admin.get('/services').expect(200)).body.data[0].id;
}, 600000);
beforeEach(async () => {
  // Never clear a database unless it belongs to this suite's temporary process.
  const { host, port, name } = Incident.db;
  if (host !== '127.0.0.1' || port !== mongo.instanceInfo?.port || name !== 'incidentflow_test')
    throw new Error('Unsafe test connection');
  await Incident.deleteMany({});
});
afterAll(async () => {
  await disconnectDatabase();
  await mongo?.stop();
}, 30000);

describe('isolated service and incident API', () => {
  it('reports no MTTR or compliance without resolutions and zero fills seven UTC days', async () => {
    const {
      body: { data },
    } = await viewer.get('/dashboard').expect(200);
    expect(data).toMatchObject({
      total: 0,
      totalServices: 3,
      mttrMinutes: null,
      slaCompliancePercent: null,
      recentActivity: [],
    });
    expect(data.daily).toHaveLength(7);
    expect(data.byService).toHaveLength(3);
  });
  it('seeds twice without rewriting fixtures and aggregates persisted service and team totals', async () => {
    await populateIncidents();
    const before = await Incident.find().lean();
    await populateIncidents();
    expect(await Incident.find().lean()).toEqual(before);
    const {
      body: { data },
    } = await viewer.get('/dashboard').expect(200);
    expect(data).toMatchObject({
      total: 3,
      active: 1,
      resolved: 2,
      activeCritical: 0,
      overdue: 1,
      historicalBreaches: 0,
      mttrMinutes: 70,
      slaCompliancePercent: 100,
    });
    expect(data.bySeverity).toContainEqual({ name: 'HIGH', count: 2 });
    expect(data.byStatus).toContainEqual({ name: 'RESOLVED', count: 2 });
    expect(data.daily.reduce((n: number, row: { count: number }) => n + row.count, 0)).toBe(3);
    expect(data.recentActivity).toHaveLength(10);
    const result = await viewer.get('/incidents?overdue=true').expect(200);
    expect((await viewer.get('/incidents?active=true')).body.meta.total).toBe(1);
    expect((await viewer.get('/incidents?active=true&severity=CRITICAL')).body.meta.total).toBe(0);
    expect(result.body.meta.total).toBe(1);
    const id = result.body.data[0].serviceId;
    const orders = await viewer.get('/services/' + id).expect(200);
    expect(orders.body.data.stats).toMatchObject({
      total: 1,
      active: 1,
      overdue: 1,
      mttrMinutes: null,
      slaCompliancePercent: null,
    });
  });
  it('counts historical breaches separately and uses strict deadline comparison', async () => {
    await populateIncidents();
    const fixture = await Incident.findOne({ fixtureKey: 'baseline-0' }).orFail();
    const due = fixture.dueAt.getTime();
    await Incident.updateOne({ _id: fixture._id }, { $set: { resolvedAt: new Date(due) } });
    expect((await dashboard()).historicalBreaches).toBe(0);
    await Incident.updateOne({ _id: fixture._id }, { $set: { resolvedAt: new Date(due + 1) } });
    expect(await dashboard()).toMatchObject({
      historicalBreaches: 1,
      overdue: 1,
      slaCompliancePercent: 50,
      mttrMinutes: 75,
    });
  });
  it('uses normalized unique names and rejects monitor target injection', async () => {
    await alice.post('/services').send({ name: 'Alerts' }).expect(403);
    await admin.post('/services').send({ name: 'Alerts', url: 'https://example.org' }).expect(400);
    await admin.post('/services').send({ name: 'Alerts', probeKey: 'orders' }).expect(400);
    const created = await admin.post('/services').send({ name: ' Alerts   API ' }).expect(201);
    expect(created.body.data).toMatchObject({
      name: 'Alerts API',
      health: 'UNMONITORED',
      stats: { total: 0 },
    });
    await admin.post('/services').send({ name: 'alerts api' }).expect(409);
    await viewer.get('/services/' + created.body.data.id).expect(200);
    await viewer.get('/services/invalid').expect(400);
    await viewer.get('/services/' + new Types.ObjectId()).expect(404);
    await viewer.get('/services?limit=101').expect(400);
  });
  it('blocks anonymous reads, viewers, missing CSRF and forged fields', async () => {
    await request(app)
      .get(base + '/incidents')
      .expect(401);
    await request(app)
      .get(base + '/dashboard')
      .expect(401);
    await viewer.post('/services').send({ name: 'Fake' }).expect(403);
    await submit(viewer).expect(403);
    await alice.post('/incidents').unset('X-CSRF-Token').send({}).expect(403);
    await alice
      .post('/incidents')
      .send({ ...report, serviceId })
      .expect(400);
    for (const extra of [
      { version: 42 },
      { assigneeId: alice.id },
      { status: 'RESOLVED' },
      { events: [] },
      { source: 'AUTOMATIC' },
      { serviceId: 'invalid' },
    ])
      await submit(alice, randomUUID(), extra).expect(400);
    await submit(alice, randomUUID(), { serviceId: String(new Types.ObjectId()) }).expect(404);
    expect(await Incident.countDocuments()).toBe(0);
  });
  it('deduplicates racing manual reports and rejects key reuse with different content', async () => {
    const key = randomUUID();
    const responses = await Promise.all([submit(alice, key), submit(alice, key)]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 201]);
    const doc = responses[0]!.body.data;
    expect(doc).toMatchObject({
      status: 'OPEN',
      version: 0,
      source: 'MANUAL',
      reporterId: alice.id,
      assigneeId: null,
    });
    expect(doc.events).toHaveLength(1);
    expect(doc.code).toMatch(/^INC-[A-F0-9]{8}$/);
    expect(responses[1]!.body.data.id).toBe(doc.id);
    await submit(alice, key, { title: ' ' + report.title + ' ' }).expect(200);
    await submit(alice, key, { severity: 'LOW' }).expect(409);
    const result = await viewer.get('/incidents/' + doc.id).expect(200);
    expect(result.text).not.toMatch(/requestKey|requestHash|fixtureKey|passwordHash/);
    expect(result.body.data.events[0]).toMatchObject({
      type: 'OPENED',
      actorId: alice.id,
      from: null,
      to: 'OPEN',
    });
  });
  it('guards claims, ownership changes and stale versions', async () => {
    const id = await create();
    await viewer.assign(id, alice.id, 0).expect(403);
    await bob.assign(id, alice.id, 0).expect(403);
    await admin.assign(id, viewer.id, 0).expect(400);
    await admin.assign(id, String(new Types.ObjectId()), 0).expect(404);
    const attempts = await Promise.all([alice.assign(id, alice.id, 0), bob.assign(id, bob.id, 0)]);
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
    const doc = (await viewer.get('/incidents/' + id)).body.data;
    expect(doc.version).toBe(1);
    expect(doc.events).toHaveLength(2);
    const outsider = doc.assigneeId === alice.id ? bob : alice;
    await outsider.move(id, 'INVESTIGATING', 1).expect(403);
    await admin.assign(id, outsider.id, 0).expect(409);
    const result = await admin.assign(id, outsider.id, 1).expect(200);
    expect(result.body.data.events[2]).toMatchObject({
      previousAssigneeId: doc.assigneeId,
      assigneeId: outsider.id,
      actorId: admin.id,
    });
  });
  it('persists each state and note exactly once, including relapse, and freezes resolved incidents', async () => {
    const id = await create(alice);
    await alice.move(id, 'INVESTIGATING', 0).expect(409);
    await alice.move(id, 'RESOLVED', 0, { rootCause: 'cause', resolution: 'fixed' }).expect(409);
    await alice.assign(id, bob.id, 0).expect(200);
    await viewer.move(id, 'INVESTIGATING', 1).expect(403);
    const results = await Promise.all([
      alice.move(id, 'INVESTIGATING', 1),
      bob.move(id, 'INVESTIGATING', 1),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    await bob.move(id, 'INVESTIGATING', 2).expect(409);
    await bob.move(id, 'IDENTIFIED', 2, { diagnosis: '  ' }).expect(400);
    await bob.move(id, 'IDENTIFIED', 2, { diagnosis: 'Pool exhausted' }).expect(200);
    await bob.move(id, 'MONITORING', 3).expect(400);
    await bob.move(id, 'MONITORING', 3, { mitigation: 'Restart' }).expect(200);
    await alice.move(id, 'INVESTIGATING', 4, { note: 'Recurrence' }).expect(200);
    await bob.move(id, 'IDENTIFIED', 5, { diagnosis: 'Pool too small' }).expect(200);
    await bob.move(id, 'MONITORING', 6, { mitigation: 'Increase limit' }).expect(200);
    const prior = await Incident.findById(id).lean();
    for (const invalid of [
      { rootCause: 'cause' },
      { resolution: 'fixed' },
      { rootCause: 'cause', resolution: '  ' },
    ])
      await bob.move(id, 'RESOLVED', 7, invalid).expect(400);
    expect(await Incident.findById(id).lean()).toEqual(prior);
    const resolution = { rootCause: 'Low limit', resolution: 'Increased pool size' };
    const result = await bob.move(id, 'RESOLVED', 7, resolution).expect(200);
    const doc = result.body.data;
    expect(doc).toMatchObject({
      ...resolution,
      status: 'RESOLVED',
      version: 8,
      breached: false,
      remainingMs: null,
    });
    expect(doc.events).toHaveLength(9);
    expect(doc.events[3]).toMatchObject({ actorId: bob.id, note: 'Pool exhausted' });
    expect(doc.events[8].at).toBe(doc.resolvedAt);
    expect(doc.resolutionMs).toBe(Date.parse(doc.resolvedAt) - Date.parse(doc.createdAt));
    await admin.move(id, 'INVESTIGATING', 8).expect(409);
    await admin.assign(id, admin.id, 8).expect(409);
    expect((await viewer.get('/incidents/' + id)).body.data).toEqual(doc);
  });
  it('gates automatic resolution on recovery and releases the active key atomically', async () => {
    const automatic = await new Incident({
      code: 'INC-00000001',
      ...report,
      serviceId,
      source: 'AUTOMATIC',
      activeProbeKey: 'catalog',
      firstFailureAt: new Date(),
      status: 'MONITORING',
      assigneeId: alice.id,
      events: [{ type: 'OPENED', actorType: 'SYSTEM', to: 'OPEN' }],
    }).save();
    const details = { resolution: 'Restored', rootCause: 'Timed out' };
    await alice.move(automatic.id, 'RESOLVED', 0, details).expect(409);
    await Incident.updateOne({ _id: automatic.id }, { $set: { recoveryConfirmedAt: new Date() } });
    await alice.move(automatic.id, 'RESOLVED', 0, details).expect(200);
    expect((await Incident.findById(automatic.id))?.activeProbeKey).toBeUndefined();
  });
  it('combines literal search with filters and stable pagination', async () => {
    await create();
    const id = await create();
    const doc = (await viewer.get('/incidents/' + id)).body.data;
    const path =
      '/incidents?q=%5Bv2%5D&status=OPEN&severity=CRITICAL&source=MANUAL&assigneeId=unassigned&overdue=false&serviceId=' +
      serviceId +
      '&limit=1&sort=createdAt&order=desc';
    const first = await viewer.get(path).expect(200);
    expect(first.body.meta.total).toBe(2);
    expect(first.body.data[0].id).toBe(id);
    expect(first.body.data[0].events).toBeUndefined();
    expect((await viewer.get(path + '&page=2')).body.data[0].id).not.toBe(id);
    expect((await viewer.get('/incidents?q=' + doc.code.toLowerCase())).body.meta.total).toBe(1);
    expect((await viewer.get('/incidents?q=.*')).body.meta.total).toBe(0);
    for (const q of [
      'limit=101',
      'page=0',
      'sort=passwordHash',
      'q=' + 'x'.repeat(81),
      'serviceId[$ne]=1',
      'status=INVALID',
      'q=a&q=b',
    ])
      await viewer.get('/incidents?' + q).expect(400);
  });
  it('rejects malformed IDs, missing references, forged event fields and missing versions', async () => {
    await viewer.get('/incidents/not-an-id').expect(400);
    await viewer.get('/incidents/' + new Types.ObjectId()).expect(404);
    const id = await create();
    const endpoint = '/incidents/' + id + '/transitions';
    for (const body of [
      { to: 'INVESTIGATING' },
      { to: 'INVESTIGATING', expectedVersion: -1 },
      { to: 'INVESTIGATING', expectedVersion: 0, actorId: admin.id },
    ]) {
      const result = await admin.post(endpoint).send(body).expect(400);
      expect(result.body.error.requestId).toEqual(result.headers['x-request-id']);
    }
    expect((await Incident.findById(id).orFail()).events).toHaveLength(1);
  });
  it('returns only matching assigned records and counts active Critical incidents', async () => {
    const id = await create();
    await alice.assign(id, alice.id, 0).expect(200);
    await submit(admin, randomUUID(), { severity: 'LOW' }).expect(201);
    const result = await viewer.get('/incidents?assigneeId=' + alice.id).expect(200);
    expect(result.body.meta.total).toBe(1);
    expect(result.body.data[0].id).toBe(id);
    expect((await viewer.get('/dashboard')).body.data).toMatchObject({
      total: 2,
      activeCritical: 1,
      active: 2,
      mttrMinutes: null,
      slaCompliancePercent: null,
    });
  });
  it('keeps optional showcase inserts separate and repeatable', async () => {
    const count = await Incident.countDocuments();
    await populateIncidents(true);
    await populateIncidents(true);
    expect(await Incident.countDocuments()).toBe(count + 24);
  });
  it('repairs only imported samples and preserves timeline details', async () => {
    const missing = new Types.ObjectId();
    const service = await Service.create({ name: '[Test] Payments', createdBy: missing });
    const created = await submit(admin, randomUUID(), { serviceId: service.id }).expect(201);
    const sample = await Incident.findById(created.body.data.id).orFail();
    const unrelated = await create();
    await Incident.collection.updateOne(
      { _id: sample._id },
      {
        $set: {
          simulated: true,
          fixtureKey: 'sample-batch-1-0-0',
          reporterId: missing,
          assigneeId: missing,
          status: 'INVESTIGATING',
          version: 2,
          events: [
            {
              type: 'OPENED',
              actorType: 'USER',
              actorId: missing,
              at: sample.createdAt,
              to: 'OPEN',
            },
            {
              type: 'ASSIGNED',
              actorType: 'USER',
              actorId: new Types.ObjectId(admin.id),
              at: sample.createdAt,
              from: 'OPEN',
              to: 'OPEN',
              assigneeId: missing,
            },
            {
              type: 'TRANSITIONED',
              actorType: 'USER',
              actorId: missing,
              at: sample.createdAt,
              from: 'OPEN',
              to: 'INVESTIGATING',
              note: 'Checking the queue.',
            },
          ],
        },
      },
    );
    await Incident.collection.updateOne(
      { _id: new Types.ObjectId(unrelated) },
      { $set: { simulated: true, fixtureKey: 'another-sample', reporterId: missing } },
    );
    expect(await repairSamples()).toEqual({ incidents: 1, services: 1 });
    const fixed = await Incident.findById(sample.id).orFail();
    expect(String(fixed.reporterId)).toBe(admin.id);
    expect(String(fixed.assigneeId)).toBe(alice.id);
    expect(String(fixed.events[1]?.assigneeId)).toBe(alice.id);
    expect(fixed.events.map((event) => String(event.actorId))).toEqual([
      admin.id,
      admin.id,
      alice.id,
    ]);
    expect(fixed.events[2]?.note).toBe('Checking the queue.');
    expect(fixed.updatedAt).toEqual(sample.updatedAt);
    expect(String((await Service.findById(service.id).orFail()).createdBy)).toBe(admin.id);
    expect((await Incident.findById(unrelated).orFail()).reporterId).toEqual(missing);
    expect(await repairSamples()).toEqual({ incidents: 0, services: 0 });
  });
});

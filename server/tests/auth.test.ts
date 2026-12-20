import { randomBytes } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { SignJWT } from 'jose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { createApp } from '../src/app.ts';
import { databaseName, readConfig } from '../src/config/env.ts';
import { connectDatabase, disconnectDatabase } from '../src/database/connection.ts';
import { populateDemo } from '../src/scripts/demo.ts';
import { User } from '../src/modules/users/user.model.ts';
import { Service } from '../src/modules/services/service.model.ts';
import { HealthCheck } from '../src/modules/monitoring/health-check.model.ts';
import { Incident } from '../src/modules/incidents/incident.model.ts';

const origin = 'http://localhost:5173';
const config = readConfig({
  NODE_ENV: 'test',
  APP_ORIGIN: origin,
  JWT_SECRET: randomBytes(32).toString('hex'),
  DEMO_MODE: 'true',
});
const base = '/api/v1';
const app = createApp(config);
const credentials = new Map<string, string>();
let mongo: MongoMemoryServer;
// Never clear an existing database. Each suite owns its own loopback mongod.
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  const uri = mongo.getUri('incidentflow_test');
  if (databaseName(uri) !== 'incidentflow_test' || !uri.startsWith('mongodb://127.0.0.1:'))
    throw new Error('Unsafe integration test target');
  await connectDatabase(uri);
  await populateDemo((email, password) => credentials.set(email, password));
}, 600000);
afterAll(async () => {
  await disconnectDatabase();
  await mongo?.stop();
}, 30000);

async function login(key: string) {
  const email = key + '@incidentflow.example';
  const agent = request.agent(createApp(config));
  const result = await agent
    .post(base + '/auth/login')
    .set('Origin', origin)
    .send({ email, password: credentials.get(email) })
    .expect(200);
  const { csrfToken, user } = result.body.data;
  const cookie = String(result.headers['set-cookie']?.[0]);
  expect(cookie).toContain('HttpOnly');
  expect(cookie).toContain('SameSite=Lax');
  expect(result.text).not.toMatch(/passwordHash|sessionVersion/);
  return { agent, csrf: String(csrfToken), id: String(user.id) };
}
it('rejects an expired signed session even for a valid account', async () => {
  const user = await User.findOne({ fixtureKey: 'admin' }).select('+sessionVersion').orFail();
  const token = await new SignJWT({ version: user.sessionVersion })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('incidentflow-api')
    .setAudience('incidentflow-web')
    .setSubject(user.id)
    .setJti('expired')
    .setIssuedAt(100)
    .setExpirationTime(101)
    .sign(Buffer.from(config.JWT_SECRET, 'hex'));
  await request(app)
    .get(base + '/auth/me')
    .set('Cookie', 'incidentflow_session=' + token)
    .expect(401);
});
it('enforces manual idempotency per reporter, not per service', async () => {
  const reporter = await User.findOne({ fixtureKey: 'engineer1' }).orFail();
  const other = await User.findOne({ fixtureKey: 'engineer2' }).orFail();
  const service = await Service.findOne({ probeKey: 'payment' }).orFail();
  const report = (code: string, actor: typeof reporter) =>
    new Incident({
      code,
      title: 'Checkout failure',
      description: 'Checkout cannot complete',
      severity: 'HIGH',
      serviceId: service._id,
      reporterId: actor._id,
      source: 'MANUAL',
      requestKey: 'submission-1',
      requestHash: randomBytes(32).toString('hex'),
      events: [{ type: 'OPENED', actorType: 'USER', actorId: actor._id, to: 'OPEN' }],
    });
  await report('INC-ABCDEF03', reporter).save();
  await expect(report('INC-ABCDEF04', reporter).save()).rejects.toMatchObject({ code: 11000 });
  await report('INC-ABCDEF04', other).save();
});
it('pings real MongoDB and seeds repeatably without replacing edits', async () => {
  await request(app).get('/readyz').expect(200);
  expect(credentials.size).toBe(4);
  await Service.updateOne(
    { probeKey: 'orders' },
    { $set: { name: 'Modified', nameNormalized: 'modified' } },
  );
  await populateDemo(() => {
    throw new Error('Credential overwritten');
  });
  expect(await User.countDocuments()).toBe(4);
  expect(await Service.countDocuments()).toBe(3);
  expect(await Service.exists({ name: 'Modified' })).toBeTruthy();
});
it('enforces trust, strict Viewer registration, case-insensitive uniqueness and password privacy', async () => {
  const post = () =>
    request(app)
      .post(base + '/auth/register')
      .set('Origin', origin);
  const body = {
    name: 'Test Person',
    email: ' Person@Example.org ',
    password: randomBytes(16).toString('hex'),
  };
  await post().set('Origin', 'https://other.example').send(body).expect(403);
  await post()
    .send({ ...body, role: 'ADMIN' })
    .expect(400);
  const response = await post().send(body).expect(201);
  expect(response.body.data).toMatchObject({ email: 'person@example.org', role: 'VIEWER' });
  expect(response.text).not.toMatch(/password|argon2/);
  await post()
    .send({ ...body, email: 'person@example.org' })
    .expect(409);
  const production = createApp({ ...config, DEMO_MODE: false });
  await request(production)
    .post(base + '/auth/register')
    .set('Origin', origin)
    .send(body)
    .expect(404);
});
it('does not disclose whether accounts exist and rate limits login', async () => {
  const client = request(createApp(config));
  const attempt = (email: string) =>
    client
      .post(base + '/auth/login')
      .set('Origin', origin)
      .send({ email, password: 'invalid' });
  const known = await attempt('admin@incidentflow.example').expect(401);
  const unknown = await attempt('unknown@example.org').expect(401);
  expect(known.body.error.message).toBe(unknown.body.error.message);
  for (let i = 0; i < 8; i++)
    await client
      .post(base + '/auth/login')
      .set('Origin', origin)
      .send({})
      .expect(400);
  await attempt('unknown@example.org').expect(429);
});
it('requires a valid session and revokes all sessions on logout', async () => {
  await request(app)
    .get(base + '/users')
    .expect(401);
  await request(app)
    .get(base + '/auth/me')
    .set('Cookie', 'incidentflow_session=invalid')
    .expect(401);
  const first = await login('viewer'),
    second = await login('viewer');
  const me = await first.agent.get(base + '/auth/me').expect(200);
  expect(me.body.data.csrfToken).toBe(first.csrf);
  const logout = () => first.agent.post(base + '/auth/logout').set('Origin', origin);
  await logout().expect(403);
  await logout().set('X-CSRF-Token', second.csrf).expect(403);
  await logout()
    .set('X-CSRF-Token', first.csrf)
    .set('Origin', 'https://invalid.example')
    .expect(403);
  await logout().set('X-CSRF-Token', first.csrf).expect(204);
  await second.agent.get(base + '/auth/me').expect(401);
});
it('restricts role mutations and assignment directory visibility', async () => {
  for (const key of ['viewer', 'engineer1']) {
    const { agent, csrf, id } = await login(key);
    const users = await agent.get(base + '/users').expect(200);
    expect(users.body.meta.total).toBe(3);
    expect(Object.keys(users.body.data[0]).sort()).toEqual(['id', 'name']);
    await agent
      .patch(base + '/users/' + id + '/role')
      .set('Origin', origin)
      .set('X-CSRF-Token', csrf)
      .send({ role: 'ADMIN' })
      .expect(403);
  }
});
it('prevents losing the last Admin and revokes sessions after a role change', async () => {
  const admin = await login('admin'),
    viewer = await login('viewer');
  const patch = (id: string, role: string) =>
    admin.agent
      .patch(base + '/users/' + id + '/role')
      .set('Origin', origin)
      .set('X-CSRF-Token', admin.csrf)
      .send({ role });
  await patch(admin.id, 'VIEWER').expect(409);
  await patch('bad', 'ENGINEER').expect(400);
  await patch(viewer.id, 'ROOT').expect(400);
  await patch(viewer.id, 'ENGINEER').expect(200);
  await viewer.agent.get(base + '/auth/me').expect(401);
  await patch(viewer.id, 'VIEWER').expect(200);
});
it('serializes competing self-demotions to preserve one Admin', async () => {
  const original = await login('admin');
  const second = await User.findOne({ fixtureKey: 'engineer2' }).orFail();
  const change = (session: typeof original, id: string, role: string) =>
    session.agent
      .patch(base + '/users/' + id + '/role')
      .set('Origin', origin)
      .set('X-CSRF-Token', session.csrf)
      .send({ role });
  await change(original, second.id, 'ADMIN').expect(200);
  const partner = await login('engineer2');
  const responses = await Promise.all([original, partner].map((s) => change(s, s.id, 'ENGINEER')));
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await User.countDocuments({ role: 'ADMIN' })).toBe(1);
  if (responses[0]?.status === 200) await change(partner, original.id, 'ADMIN').expect(200);
  if (await User.exists({ _id: partner.id, role: 'ADMIN' }))
    await change(partner, partner.id, 'ENGINEER').expect(200);
});
it('enforces active-owner and automatic incident uniqueness, nullable system actors and SLA', async () => {
  const owner = await User.findOne({ fixtureKey: 'engineer1' }).orFail();
  const service = await Service.findOne({ probeKey: 'payment' }).orFail();
  const input = {
    code: 'INC-ABCDEF01',
    title: 'Payment failure',
    description: 'Payment API unavailable',
    severity: 'CRITICAL',
    serviceId: service._id,
    assigneeId: owner._id,
    source: 'AUTOMATIC',
    activeProbeKey: 'payment',
    firstFailureAt: new Date(),
    events: [{ type: 'OPENED', actorType: 'SYSTEM', actorId: null, to: 'OPEN' }],
  };
  const incident = await new Incident(input).save();
  expect(incident.dueAt.getTime() - incident.createdAt.getTime()).toBe(3600000);
  await expect(new Incident({ ...input, code: 'INC-ABCDEF02' }).save()).rejects.toMatchObject({
    code: 11000,
  });
  const admin = await login('admin');
  await admin.agent
    .patch(base + '/users/' + owner.id + '/role')
    .set('Origin', origin)
    .set('X-CSRF-Token', admin.csrf)
    .send({ role: 'VIEWER' })
    .expect(409);
});
it('enforces one check per slot and a seven-day TTL index', async () => {
  const service = await Service.findOne().orFail();
  const check = {
    serviceId: service._id,
    slot: new Date(),
    result: 'HEALTHY',
    durationMs: 30,
    httpStatus: 200,
  } as const;
  await HealthCheck.create(check);
  await expect(HealthCheck.create(check)).rejects.toMatchObject({ code: 11000 });
  expect(await HealthCheck.collection.indexes()).toContainEqual(
    expect.objectContaining({ expireAfterSeconds: 604800 }),
  );
});

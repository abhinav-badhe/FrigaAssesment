import { SignJWT } from 'jose';
import { User } from '../src/modules/users/user.model.ts';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Ajv } from 'ajv';
import { z } from 'zod';
import SwaggerParser from '@apidevtools/swagger-parser';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { createApp } from '../src/app.ts';
import { readConfig } from '../src/config/env.ts';
import { connectDatabase, disconnectDatabase } from '../src/database/connection.ts';
import { populateDemo } from '../src/scripts/demo.ts';
import { populateIncidents } from '../src/scripts/incident-fixtures.ts';
import { Monitor } from '../src/modules/monitoring/engine.ts';
import { LiveUpdates } from '../src/realtime/live.ts';
import { Service } from '../src/modules/services/service.model.ts';

const origin = 'http://localhost:5173';
const env = {
  APP_ORIGIN: origin,
  DEMO_MODE: 'true',
  MONITOR_ENABLED: 'true',
  JWT_SECRET: randomBytes(32).toString('hex'),
};
const config = readConfig(env);
const live = new LiveUpdates();
const monitor = new Monitor(config, live);
const app = createApp(config, live, monitor);
const hosted = {
  ...env,
  APP_ORIGIN: 'https://workspace.example.org',
  DEMO_MODE: 'false',
  NODE_ENV: 'production',
  HOSTED_ASSESSMENT: 'true',
  MONGODB_URI: 'mongodb+srv://cluster.example.org/incidentflow_assessment',
};
const accounts = new Map<string, string>();
let mongo: MongoMemoryServer;
const ajv = new Ajv({
  strict: false,
  formats: {
    'date-time': (v: string) => z.iso.datetime().safeParse(v).success,
    email: (v: string) => z.email().safeParse(v).success,
    password: true,
  },
});
type Content = { content?: { 'application/json': { schema: object } } };
type Operation = { requestBody?: Content; responses: Record<string, Content> };
let paths: Record<string, Record<string, Operation>>;
const base = '/api/v1';
beforeAll(async () => {
  const spec = await SwaggerParser.dereference(
    fileURLToPath(new URL('../openapi.yaml', import.meta.url)),
    { resolve: { external: false } },
  );
  paths = spec.paths as unknown as typeof paths;
  mongo = await MongoMemoryServer.create();
  await connectDatabase(mongo.getUri('incidentflow_test'));
  await populateDemo((email, password) => accounts.set(email, password));
  await populateIncidents();
  await monitor.start();
}, 600000);
afterAll(async () => {
  await monitor.stop();
  await live.close();
  await disconnectDatabase();
  await mongo?.stop();
}, 30000);
function matches(content: Content | undefined, value: unknown) {
  const schema = content?.content?.['application/json'].schema;
  if (!schema) throw new Error('Missing JSON schema');
  const validate = ajv.compile(schema);
  expect(validate(value), ajv.errorsText(validate.errors)).toBe(true);
}
it('serves a development-only interactive contract and local assets', async () => {
  const spec = await request(app).get('/openapi.json').expect(200);
  expect(spec.body.openapi).toBe('3.0.3');
  await request(app)
    .get('/docs/')
    .expect(200, /swagger-ui/);
  await request(app)
    .get('/docs/swagger-ui-init.js')
    .expect(200, /openapi.json/);
  await request(app).get('/docs/swagger-ui.css').expect(200);
});
it('checks real HTTP response shapes and accepted request bodies for every documented operation', async () => {
  const agent = request.agent(app);
  const visited = new Set<string>();
  let csrf = '';
  async function call(
    method: 'get' | 'post' | 'patch',
    route: string,
    status: number,
    input?: object,
    id?: string,
  ) {
    const path = route.endsWith('z') ? route : base + route;
    const op = paths[path]?.[method];
    if (!op) throw new Error('Missing contract for ' + method + ' ' + path);
    visited.add(method + path);
    const req = agent[method](path.replace('{id}', id ?? '')).set('Origin', origin);
    if (csrf) req.set('X-CSRF-Token', csrf);
    if (method === 'post' && route === '/incidents') req.set('Idempotency-Key', randomUUID());
    if (input) {
      if (status < 400) matches(op.requestBody, input);
      req.send(input);
    }
    const result = await req.expect(status);
    if (status !== 204) matches(op.responses[String(status)], result.body);
    else expect(result.text).toBe('');
    return result.body.data;
  }
  await call('get', '/healthz', 200);
  await call('get', '/readyz', 200);
  await call('get', '/config', 200);
  await call('get', '/users', 401);
  const newUser = await call('post', '/auth/register', 201, {
    name: 'Contract reviewer',
    email: 'review@example.org',
    password: randomBytes(20).toString('hex'),
  });
  const email = 'admin@incidentflow.example';
  const login = await call('post', '/auth/login', 200, { email, password: accounts.get(email) });
  csrf = login.csrfToken;
  await call('get', '/auth/me', 200);
  await call('get', '/users', 200);
  await agent.get(base + '/users?page=1&page=1').expect(400);
  await agent.get(base + '/users?role[$ne]=VIEWER').expect(400);
  await call('patch', '/users/{id}/role', 200, { role: 'ENGINEER' }, newUser.id);
  await call('post', '/services', 201, { name: 'Review service' });
  await call('get', '/services', 200);
  const service = await Service.findOne({ probeKey: 'payment' }).orFail();
  await call('get', '/services/{id}', 200, undefined, service.id);
  await call('get', '/services/{id}/health', 200, undefined, service.id);
  await call('post', '/demo/services/{id}/simulation', 200, { mode: 'healthy' }, service.id);
  const doc = await call('post', '/incidents', 201, {
    title: 'Report contract check',
    description: 'Real persistence for the API check.',
    severity: 'MEDIUM',
    serviceId: service.id,
  });
  await call('get', '/incidents', 200);
  await call('get', '/incidents/{id}', 200, undefined, doc.id);
  await call(
    'patch',
    '/incidents/{id}/assignment',
    200,
    { assigneeId: login.user.id, expectedVersion: 0 },
    doc.id,
  );
  await call(
    'post',
    '/incidents/{id}/transitions',
    200,
    { to: 'INVESTIGATING', expectedVersion: 1 },
    doc.id,
  );
  await call(
    'post',
    '/incidents/{id}/transitions',
    409,
    { to: 'INVESTIGATING', expectedVersion: 1 },
    doc.id,
  );
  await call('get', '/dashboard', 200);
  await call('post', '/realtime/ticket', 200, {});
  await call('post', '/auth/logout', 204);
  expect(visited.size).toBe(Object.values(paths).flatMap((p) => Object.keys(p)).length);
}, 30000);
it('fails closed for unsafe assessment, transport or origin settings', () => {
  for (const changes of [
    { TRUST_PROXY_HOPS: '2' },
    { JWT_SECRET: '0'.repeat(64) },
    { NODE_ENV: 'development' },
    { APP_ORIGIN: 'http://example.org' },
    { APP_ORIGIN: 'invalid' },
    { DEMO_MODE: 'true' },
    { REGISTRATION_ENABLED: 'yes' },
    { MONITOR_ENABLED: 'false' },
    { CHECK_INTERVAL_SECONDS: '2' },
    { MONGODB_URI: 'mongodb+srv://cluster.example.org/production' },
    { MONGODB_URI: hosted.MONGODB_URI + '?tls=false' },
    { MONGODB_URI: hosted.MONGODB_URI + '?tls=true&tls=false' },
    { MONGODB_URI: hosted.MONGODB_URI + '?tlsAllowInvalidHostnames=true' },
    { MONGODB_URI: hosted.MONGODB_URI + '?dbName=production' },
    { HOSTED_ASSESSMENT: 'false' },
  ])
    expect(() => readConfig({ ...hosted, ...changes })).toThrow('Invalid environment');
});
it('allows opt-in production signup as a Viewer without enabling demo mode', async () => {
  const client = request(
    createApp(
      readConfig({
        ...hosted,
        HOSTED_ASSESSMENT: 'false',
        MONITOR_ENABLED: 'false',
        REGISTRATION_ENABLED: 'true',
      }),
    ),
  );
  await client.get(base + '/config').expect(200, { data: { registrationEnabled: true } });
  const credentials = { email: 'signup@example.org', password: randomBytes(16).toString('hex') };
  const body = { name: 'New Viewer', ...credentials };
  const signup = () => client.post(base + '/auth/register').set('Origin', hosted.APP_ORIGIN);
  await signup().set('Origin', origin).send(body).expect(403);
  await signup()
    .send({ ...body, role: 'ADMIN' })
    .expect(400);
  const created = await signup().send(body).expect(201);
  expect(created.body.data.role).toBe('VIEWER');
  const login = await client
    .post(base + '/auth/login')
    .set('Origin', hosted.APP_ORIGIN)
    .send(credentials)
    .expect(200);
  expect(login.body.data.user.role).toBe('VIEWER');
});
it('keeps production cookies secure, refuses cross-origin writes and isolates assessment simulation', async () => {
  // No connection to the example URI: every app in this suite shares the disposable mongod.
  const settings = readConfig({ ...hosted, TRUST_PROXY_HOPS: '1' });
  const assessment = new Monitor(settings, live);
  const target = createApp(settings, live, assessment);
  expect(target.get('trust proxy')).toBe(1);
  const normal = createApp(
    readConfig({
      ...hosted,
      HOSTED_ASSESSMENT: 'false',
      MONITOR_ENABLED: 'false',
      MONGODB_URI: 'mongodb+srv://cluster.example.org/incidentflow_prod',
    }),
  );
  await monitor.stop();
  await assessment.start();
  try {
    for (const instance of [target, normal]) {
      await request(instance).get('/docs/').expect(404);
      await request(instance).get('/openapi.json').expect(404);
      await request(instance)
        .get(base + '/config')
        .expect(200, { data: { registrationEnabled: false } });
      await request(instance)
        .post(base + '/auth/register')
        .set('Origin', hosted.APP_ORIGIN)
        .send({})
        .expect(404);
    }
    const service = await Service.findOne({ probeKey: 'payment' }).orFail();
    const path = base + '/demo/services/' + service.id + '/simulation';
    const openSettings = readConfig({ ...hosted, REGISTRATION_ENABLED: 'true' });
    const publicDemo = request(createApp(openSettings, live, assessment));
    await publicDemo.get(base + '/config').expect(200, { data: { registrationEnabled: true } });
    const credentials = {
      email: 'hosted-viewer@example.org',
      password: randomBytes(16).toString('hex'),
    };
    await publicDemo
      .post(base + '/auth/register')
      .set('Origin', hosted.APP_ORIGIN)
      .send({ name: 'Assessment Viewer', ...credentials })
      .expect(201);
    const viewer = await publicDemo
      .post(base + '/auth/login')
      .set('Origin', hosted.APP_ORIGIN)
      .send(credentials)
      .expect(200);
    expect(viewer.body.data.user.role).toBe('VIEWER');
    const viewerHeaders = {
      Origin: hosted.APP_ORIGIN,
      Cookie: String(viewer.headers['set-cookie']?.[0]).split(';')[0]!,
      'X-CSRF-Token': viewer.body.data.csrfToken,
    };
    const healthPath = base + '/services/' + service.id + '/health';
    const health = await publicDemo.get(healthPath).set(viewerHeaders).expect(200);
    expect(health.body.data.enabled).toBe(true);
    await publicDemo.post(path).set(viewerHeaders).send({ mode: 'error' }).expect(403);
    await request(normal)
      .post(path)
      .set('Origin', hosted.APP_ORIGIN)
      .send({ mode: 'healthy' })
      .expect(404);
    const email = 'admin@incidentflow.example';
    const login = await request(target)
      .post(base + '/auth/login')
      .set('Origin', hosted.APP_ORIGIN)
      .send({ email, password: accounts.get(email) })
      .expect(200);
    const cookie = String(login.headers['set-cookie']?.[0]);
    for (const flag of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/'])
      expect(cookie.includes(flag)).toBe(true);
    expect(cookie.includes('Domain=')).toBe(false);
    const headers = {
      Origin: hosted.APP_ORIGIN,
      Cookie: cookie.split(';')[0]!,
      'X-CSRF-Token': login.body.data.csrfToken,
    };
    await Service.create({
      name: 'A manual service',
      createdBy: login.body.data.user.id,
    });
    const firstPage = await request(target)
      .get(base + '/services?limit=3')
      .set(headers)
      .expect(200);
    expect(firstPage.body.data.map((s: { name: string }) => s.name).sort()).toEqual([
      'Catalog API',
      'Orders API',
      'Payment API',
    ]);
    const foreign = await request(target)
      .post(path)
      .set(headers)
      .set('Origin', 'https://evil.example')
      .send({ mode: 'error' })
      .expect(403);
    expect(foreign.headers['access-control-allow-origin']).toBeUndefined();
    await publicDemo.post(path).set(headers).send({ mode: 'error' }).expect(200);
    expect(assessment.probes.mode('payment')).toBe('error');
    const outage = await publicDemo.get(healthPath).set(viewerHeaders).expect(200);
    expect(outage.body.data.mode).toBe('error');
    await request(target).post(path).set(headers).send({ mode: 'healthy' }).expect(200);
    await request(target).get('/readyz').expect(200);
    await request(target).get('/api/unknown').expect(404);
  } finally {
    await assessment.stop();
  }
}, 20000);
it('rejects invalid issuer, audience, algorithm, signatures and missing required JWT claims', async () => {
  const user = await User.findOne({ fixtureKey: 'admin' }).select('+sessionVersion').orFail();
  for (const patch of [
    { iss: 'other' },
    { aud: 'other' },
    { sub: 'invalid' },
    { jti: undefined },
    { jti: 42 },
    { iat: undefined },
    { iat: Math.floor(Date.now() / 1000) + 300 },
    { version: user.sessionVersion + 1 },
    { alg: 'HS384' },
    { wrongKey: true },
  ]) {
    const { alg, wrongKey, ...claims } = patch;
    // Keep deliberately malformed claims outside the typed JWT builder's claim model.
    const payload: Record<string, unknown> = {
      sub: String(user._id),
      jti: randomUUID(),
      iss: 'incidentflow-api',
      aud: 'incidentflow-web',
      version: user.sessionVersion,
      iat: Math.floor(Date.now() / 1000),
      ...claims,
    };
    const token = await new SignJWT(payload)
      .setProtectedHeader({ alg: alg ?? 'HS256' })
      .setExpirationTime('10m')
      .sign(wrongKey ? randomBytes(32) : Buffer.from(config.JWT_SECRET, 'hex'));
    const result = await request(app)
      .get(base + '/auth/me')
      .set('Cookie', 'incidentflow_session=' + token)
      .expect(401);
    expect(result.body.error.code).toBe('UNAUTHENTICATED');
    expect(result.text.includes(token)).toBe(false);
  }
});
it('does not reflect arbitrary Origin or accept forged credentials and NoSQL objects', async () => {
  const preflight = await request(app)
    .options(base + '/auth/login')
    .set('Origin', 'https://not-the-app.example')
    .set('Access-Control-Request-Method', 'POST');
  expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
  await request(app)
    .post(base + '/auth/login')
    .send({})
    .expect(403);
  await request(app)
    .post(base + '/auth/login')
    .set('Origin', origin)
    .send({ email: { $ne: null }, password: { $gt: '' } })
    .expect(400);
  const denied = await request(app)
    .get(base + '/services')
    .set('Authorization', 'Bearer not-a-session')
    .expect(401);
  expect(denied.headers['x-content-type-options']).toBe('nosniff');
  expect(denied.headers['cache-control']).toBe('no-store');
  expect(denied.text).not.toMatch(/stack|passwordHash|sessionVersion|mongodb:/);
});

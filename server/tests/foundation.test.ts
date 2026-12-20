import { randomBytes } from 'node:crypto';
import { it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.ts';
import { readConfig } from '../src/config/env.ts';
import { hashPassword, verifyPassword } from '../src/modules/auth/password.ts';
import { assertDemoTarget } from '../src/scripts/demo.ts';
import { registerSchema } from '../src/modules/auth/auth.schema.ts';

const env = {
  NODE_ENV: 'development',
  APP_ORIGIN: 'http://localhost:5173',
  JWT_SECRET: randomBytes(32).toString('hex'),
  DEMO_MODE: 'true',
};
const config = readConfig(env);
const app = createApp(config);
it('serves liveness but not readiness without MongoDB', async () => {
  await request(app).get('/healthz').expect('X-Request-Id', /.+/).expect(200, { status: 'ok' });
  await request(app).get('/readyz').expect(503);
  await request(app).get('/api/v1/auth/me').expect(503);
});
it('returns a correlated JSON error for unknown paths', async () => {
  const result = await request(app).get('/api/v1/missing').expect(404);
  expect(result.body.error.requestId).toBe(result.headers['x-request-id']);
});
it('rejects oversized and malformed JSON', async () => {
  for (const [payload, status] of [
    ['{', 400],
    ['x'.repeat(17000), 413],
  ] as const)
    await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', env.APP_ORIGIN)
      .type('json')
      .send(payload)
      .expect(status);
});
it('rejects insecure or ambiguous environment values', () => {
  for (const invalid of [
    { JWT_SECRET: 'short' },
    { APP_ORIGIN: 'https://example.com/path' },
    { NODE_ENV: 'production' },
    { PORT: '0' },
    { MONITOR_ENABLED: 'yes' },
    { CHECK_TIMEOUT_MS: '10000' },
    { MONGODB_URI: 'mongodb://localhost/incidentflow_test' },
    { TEST_MONGODB_URI: 'mongodb://localhost/incidentflow_dev' },
  ]) {
    expect(() => readConfig({ ...env, ...invalid })).toThrow('Invalid environment');
  }
});
it('refuses seeding outside a dedicated demo development database', () => {
  const demo = { ...config, MONGODB_URI: 'mongodb://localhost/incidentflow_dev' };
  expect(() => assertDemoTarget(demo)).not.toThrow();
  for (const invalid of [
    { NODE_ENV: 'production' as const },
    { DEMO_MODE: false },
    { MONGODB_URI: 'mongodb://localhost/incidentflow_test' },
    { MONGODB_URI: 'mongodb://localhost/production' },
  ])
    expect(() => assertDemoTarget({ ...demo, ...invalid })).toThrow();
});
it('validates registration fields and disallows privilege injection', () => {
  const valid = {
    name: 'Alex',
    email: 'Test@Example.org',
    password: randomBytes(16).toString('hex'),
  };
  expect(registerSchema.parse(valid).email).toBe('test@example.org');
  for (const patch of [
    { name: ' ' },
    { email: { $ne: null } },
    { role: 'ADMIN' },
    { password: 'short' },
    { email: 'not-email' },
  ])
    expect(registerSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
});
it('hashes using salted Argon2id and checks passwords', async () => {
  const password = randomBytes(24).toString('hex');
  const hash = await hashPassword(password);
  expect(hash.startsWith('$argon2id$')).toBe(true);
  expect(await hashPassword(password)).not.toBe(hash);
  expect(await verifyPassword(hash, password)).toBe(true);
  expect(await verifyPassword(hash, 'wrong')).toBe(false);
});

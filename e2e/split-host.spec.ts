import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer, request, type Server } from 'node:https';
import express from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { build } from 'vite';
import { createApp } from '../server/src/app.ts';
import { readConfig } from '../server/src/config/env.ts';
import { connectDatabase, disconnectDatabase } from '../server/src/database/connection.ts';
import { populateDemo } from '../server/src/scripts/demo.ts';
import { Monitor } from '../server/src/modules/monitoring/engine.ts';
import { LiveUpdates } from '../server/src/realtime/live.ts';

function ephemeralTls() {
  const dir = mkdtempSync(join(tmpdir(), 'incidentflow-cert-'));
  const key = join(dir, 'key.pem'),
    cert = join(dir, 'cert.pem');
  const gitSSL = 'C:/Program Files/Git/usr/bin/openssl.exe';
  try {
    execFileSync(
      existsSync(gitSSL) ? gitSSL : 'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
        '-addext',
        'subjectAltName=DNS:localhost,IP:127.0.0.1',
        '-keyout',
        key,
        '-out',
        cert,
      ],
      { stdio: 'ignore' },
    );
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } finally {
    for (const path of [key, cert]) if (existsSync(path)) unlinkSync(path);
    rmdirSync(dir);
  }
}
async function listen(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const info = server.address();
  if (!info || typeof info === 'string') throw new Error('No listener');
  return info.port;
}

// Model the edge rewrite with real HTTPS listeners. No requests go to cloud infrastructure.
test('split HTTPS origins: host-only cookies, proxy, SPA deep link and ticket-authenticated socket', async ({
  browser,
}, info) => {
  test.setTimeout(120000);
  const tls = ephemeralTls();
  const front = express(),
    back = express();
  const edge = createServer(tls, front),
    api = createServer(tls, back);
  const ui = 'https://localhost:' + (await listen(edge));
  const port = await listen(api),
    socketOrigin = 'https://127.0.0.1:' + port;
  const live = new LiveUpdates();
  const config = readConfig({
    NODE_ENV: 'production',
    APP_ORIGIN: ui,
    JWT_SECRET: randomBytes(32).toString('hex'),
    MONGODB_URI: 'mongodb+srv://example.invalid/incidentflow_prod',
  });
  const mongo = await MongoMemoryServer.create();
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    await connectDatabase(mongo.getUri('incidentflow_test'));
    const users = new Map<string, string>();
    await populateDemo((email, password) => users.set(email, password));
    back.use(createApp(config, live, new Monitor(config, live)));
    live.attach(api, config);
    const dist = info.outputPath('split-build');
    await build({
      root: resolve('client'),
      configFile: resolve('client/vite.config.ts'),
      logLevel: 'error',
      define: { 'import.meta.env.VITE_SOCKET_ORIGIN': JSON.stringify(socketOrigin) },
      build: { outDir: dist, emptyOutDir: false },
    });
    const template = JSON.parse(readFileSync('vercel.example.json', 'utf8'));
    expect(template.rewrites[0].source).toBe('/api/:path*');
    expect(template.rewrites.at(-1).destination).toBe('/index.html');
    front.use((_req, res, next) => {
      const policy = template.headers[1].headers.find(
        (h: { key: string }) => h.key === 'Content-Security-Policy',
      ).value;
      res.set(
        'Content-Security-Policy',
        policy.replace('wss://replace-with-render-service.invalid', 'wss://127.0.0.1:' + port),
      );
      next();
    });
    front.use((req, res, next) => {
      if (!/^\/(api\/|healthz$|readyz$)/.test(req.url)) return next();
      const proxy = request(
        {
          hostname: '127.0.0.1',
          port,
          path: req.url,
          method: req.method,
          headers: { ...req.headers, host: '127.0.0.1:' + port },
          ca: tls.cert,
        },
        (reply) => {
          res.writeHead(reply.statusCode ?? 502, reply.headers);
          reply.pipe(res);
        },
      );
      proxy.on('error', () => res.sendStatus(502));
      req.pipe(proxy);
    });
    front.use(express.static(dist));
    front.get('/{*path}', (_req, res) => res.sendFile(join(dist, 'index.html')));
    const page = await context.newPage();
    await page.goto(ui + '/login');
    await expect(page.getByRole('link', { name: 'Create account' })).toHaveCount(0);
    const email = 'admin@incidentflow.example';
    await page.locator('[name=email]').fill(email);
    await page.locator('[name=password]').fill(users.get(email)!);
    const ticket = page.waitForResponse((r) => r.url() === ui + '/api/v1/realtime/ticket', {
      timeout: 12000,
    });
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    expect((await ticket).status()).toBe(200);
    await expect(page.getByText('Live', { exact: true }).first()).toBeVisible();
    const cookies = await context.cookies(ui);
    expect(
      cookies.some(
        (c) => c.name === 'incidentflow_session' && c.secure && c.httpOnly && c.sameSite === 'Lax',
      ),
    ).toBe(true);
    expect((await context.cookies(socketOrigin)).length).toBe(0);
    await page.goto(ui + '/services');
    await expect(page.getByRole('heading', { name: 'Payment API' })).toBeVisible();
    expect(
      await page.evaluate(async () =>
        Promise.all(
          ['/readyz', '/healthz', '/api/v1/auth/me'].map(
            async (path) => (await fetch(path)).status,
          ),
        ),
      ),
    ).toEqual([200, 200, 200]);
    await page.getByRole('button', { name: /Account menu/ }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  } finally {
    await context.close();
    edge.closeAllConnections();
    edge.close();
    api.closeAllConnections();
    await live.close();
    await disconnectDatabase();
    await mongo.stop();
  }
});

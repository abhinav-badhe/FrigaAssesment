import { LiveUpdates } from '../server/src/realtime/live.ts';
import { Monitor } from '../server/src/modules/monitoring/engine.ts';
let live: LiveUpdates;
let monitor: Monitor;
import { randomBytes, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { test, expect, type Page } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import express from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { createApp } from '../server/src/app.ts';
import { readConfig } from '../server/src/config/env.ts';
import { connectDatabase, disconnectDatabase } from '../server/src/database/connection.ts';
import { populateDemo } from '../server/src/scripts/demo.ts';
import { populateIncidents } from '../server/src/scripts/incident-fixtures.ts';

let mongo: MongoMemoryServer, server: Server, origin: string;
const accounts = new Map<string, string>();
// Each workflow has independent rate-limit counters, fixtures and socket sessions.
test.beforeEach(async () => {
  live = new LiveUpdates();
  accounts.clear();
  test.setTimeout(120000);
  process.env.NODE_ENV = 'test';
  mongo = await MongoMemoryServer.create();
  await connectDatabase(mongo.getUri('incidentflow_test'));
  await populateDemo((email, password) => accounts.set(email, password));
  await populateIncidents();
  const site = express();
  server = site.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No HTTP listener');
  origin = 'http://127.0.0.1:' + address.port;
  const config = readConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: origin,
    DEMO_MODE: 'true',
    MONITOR_ENABLED: 'true',
    CHECK_INTERVAL_SECONDS: '1',
    CHECK_TIMEOUT_MS: '700',
    JWT_SECRET: randomBytes(32).toString('hex'),
  });
  const dist = resolve('client/dist');
  site.use(express.static(dist));
  site.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(resolve(dist, 'index.html')));
  monitor = new Monitor(config, live);
  site.use(createApp(config, live, monitor));
  live.attach(server, config);
});
test.afterEach(async () => {
  await monitor?.stop();
  await live.close();
  await disconnectDatabase();
  await mongo?.stop();
});
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const link = (p: Page, name: string) => p.getByRole('link', { name, exact: true });
async function signIn(p: Page, key = 'admin') {
  await p.goto(origin + '/login');
  const email = key + '@incidentflow.example';
  await p.locator('input[name=email]').fill(email);
  await p.locator('input[name=password]').fill(accounts.get(email)!);
  await button(p, 'Sign in').click();
  await expect(p.getByText('Incident trend', { exact: true })).toBeVisible();
}
async function shot(p: Page, name: string) {
  await p.mouse.move(0, 0);
  await p.evaluate(() => document.fonts.ready);
  await expect(p.getByRole('main')).toBeVisible();
  await p.screenshot({
    path: test.info().outputPath(name + '.png'),
    fullPage: true,
    animations: 'disabled',
  });
}
async function widths(p: Page) {
  for (const width of [360, 390, 768, 1024, 1366, 1440, 1920]) {
    await p.setViewportSize({ width, height: 900 });
    await p.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    // Allow ResizeObserver-driven charts to settle after a viewport change.
    await expect
      .poll(() => p.evaluate(() => document.documentElement.scrollWidth), {
        timeout: 2500,
        message: p.url() + ' at ' + width,
      })
      .toBeLessThanOrEqual(width);
  }
  await p.setViewportSize({ width: 1366, height: 900 });
}
async function audit(p: Page, label: string) {
  const result = await new AxeBuilder({ page: p })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const problems = result.violations.map((v) => [
    v.id,
    v.nodes.length,
    v.nodes[0]?.target,
    v.nodes[0]?.failureSummary,
  ]);
  expect.soft(problems, label).toEqual([]);
}
test('visual and responsive review across the workspace', async ({ page: p }) => {
  const errors: string[] = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(origin + '/login');
  await button(p, 'Sign in').waitFor();
  await shot(p, 'login');
  await widths(p);
  await audit(p, 'login');
  await signIn(p);
  await p.reload();
  await p.getByText('Incident trend').waitFor();
  await p.getByText('Order confirmation queue delayed', { exact: true }).first().waitFor();
  await shot(p, 'dashboard');
  await p.setViewportSize({ width: 768, height: 960 });
  await shot(p, 'tablet');
  await widths(p);
  await audit(p, 'dashboard');
  await button(p, 'Collapse sidebar').click();
  await button(p, 'Expand sidebar').click();
  await button(p, 'Switch to dark mode').click();
  await expect(p.locator('html')).toHaveClass(/dark/);
  await shot(p, 'dark');
  await audit(p, 'dark');
  await p.reload();
  await expect(p.locator('html')).toHaveClass(/dark/);
  await button(p, 'Switch to light mode').click();
  await p.setViewportSize({ width: 390, height: 844 });
  await expect(p.getByText('Incident trend')).toBeVisible();
  await shot(p, 'mobile');
  await audit(p, 'mobile');
  await button(p, 'Open navigation').click();
  await p.keyboard.press('Escape');
  await expect(button(p, 'Open navigation')).toBeFocused();
  await button(p, 'Open navigation').click();
  await link(p, 'Incidents').click();
  await p.setViewportSize({ width: 1366, height: 900 });
  await p.getByRole('table').getByText('Order confirmation queue delayed').waitFor();
  await shot(p, 'queue');
  await p.setViewportSize({ width: 360, height: 820 });
  await shot(p, 'mobile-queue');
  await widths(p);
  await audit(p, 'queue');
  await p.getByRole('table').getByText('Order confirmation queue delayed').click();
  await p.getByText('Activity timeline').waitFor();
  await shot(p, 'details');
  await button(p, 'Assign engineer').click();
  await expect(p.getByRole('dialog')).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(button(p, 'Assign engineer')).toBeFocused();
  await widths(p);
  await audit(p, 'details');
  await link(p, 'Incidents').first().click();
  await link(p, 'Report incident').click();
  await p.locator('input[name=title]').waitFor();
  await shot(p, 'report');
  await widths(p);
  await audit(p, 'report');
  await link(p, 'Services').click();
  await p.getByText('Payment API', { exact: true }).waitFor();
  await shot(p, 'services');
  await widths(p);
  await audit(p, 'services');
  await p.getByRole('heading', { name: 'Payment API', exact: true }).click();
  await link(p, 'View all incidents').waitFor();
  await shot(p, 'service');
  await widths(p);
  await audit(p, 'service detail');
  await link(p, 'Team management').click();
  await p.getByText('Alex Morgan').waitFor();
  await shot(p, 'team');
  await widths(p);
  await audit(p, 'team');
  expect(errors).toEqual([]);
});
test('full incident lifecycle with concurrent edit, recovery of the draft and analytics refresh', async ({
  page: p,
  context,
}) => {
  await signIn(p);
  const title = 'Checkout failed after deployment';
  await link(p, 'Report incident').click();
  await p.locator('[name=title]').fill(title);
  await p
    .locator('[name=description]')
    .fill('The card payment endpoint is returning errors. <img src=x onerror="alert(1)">');
  await p.locator('[name=serviceId]').selectOption({ label: 'Payment API' });
  await p.locator('[name=severity]').selectOption('CRITICAL');
  const submissions: string[] = [];
  await p.route('**/api/v1/incidents', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      submissions.push(req.headers()['idempotency-key'] ?? '');
      if (submissions.length === 1) {
        await route.fetch();
        await route.abort('connectionfailed');
        return;
      }
    }
    await route.continue();
  });
  await button(p, 'Report incident').click();
  await expect(p.getByText(/Cannot reach IncidentFlow/)).toBeVisible();
  await expect(p.locator('[name=title]')).toHaveValue(title);
  await button(p, 'Report incident').click();
  await expect(p.getByRole('heading', { name: title })).toBeVisible();
  expect(submissions).toHaveLength(2);
  expect(submissions[0]).toBeTruthy();
  expect(submissions[1]).toBe(submissions[0]);
  await expect(p.locator('main img')).toHaveCount(0);
  await expect(p.getByText(/<img src=x/)).toBeVisible();
  const act = async (name: string) => {
    await button(p, name).click();
    return p.getByRole('dialog');
  };
  const save = async (name: string) => {
    await p.getByRole('dialog').getByRole('button', { name, exact: true }).click();
    await expect(p.getByRole('dialog')).not.toBeVisible();
  };
  await act('Claim incident');
  await save('Claim incident');
  await act('Start investigation');
  await save('Start investigation');
  await act('Record diagnosis');
  await p.locator('[name=note]').fill('Connection pool exhausted');
  const other = await context.newPage();
  await other.goto(p.url());
  await button(other, 'Reassign incident').click();
  await other.locator('[name=assigneeId]').selectOption({ label: 'Alex Morgan' });
  await other.getByRole('dialog').getByRole('button', { name: 'Reassign incident' }).click();
  await expect(other.getByRole('dialog')).not.toBeVisible();
  await other.close();
  await p.getByRole('dialog').getByRole('button', { name: 'Record diagnosis' }).click();
  await button(p, 'Reload latest').click();
  await expect(p.locator('[name=note]')).toHaveValue('Connection pool exhausted');
  await expect(
    p.getByRole('dialog').getByRole('button', { name: 'Record diagnosis' }),
  ).toBeDisabled();
  await p.getByRole('checkbox').check();
  await save('Record diagnosis');
  await act('Start monitoring');
  await p.locator('[name=note]').fill('Restored the previous limit');
  await save('Start monitoring');
  await act('Return to investigation');
  await save('Return to investigation');
  await act('Record diagnosis');
  await p.locator('[name=note]').fill('Retry limit too high');
  await save('Record diagnosis');
  await act('Start monitoring');
  await p.locator('[name=note]').fill('Reduced retries');
  await save('Start monitoring');
  const dialog = await act('Resolve incident');
  await dialog.getByRole('button', { name: 'Resolve incident' }).click();
  await expect(dialog.getByText('This field is required.')).toHaveCount(2);
  await p.locator('[name=rootCause]').fill('Retry defaults overloaded payment workers');
  await p.locator('[name=note]').fill('Rolled back and checked payment flow');
  await save('Resolve incident');
  await p.reload();
  await expect(p.getByText('Resolution summary')).toBeVisible();
  await shot(p, 'resolved');
  await expect(button(p, 'Reassign incident')).toHaveCount(0);
  await link(p, 'Dashboard').click();
  await expect(p.locator('a[href="/incidents?status=RESOLVED"]')).toContainText('3');
  await p.getByText(title, { exact: true }).first().click();
  await expect(p.getByText('Activity timeline')).toBeVisible();
});
test('registration, viewer restrictions, logout, role changes and service creation', async ({
  page: p,
}) => {
  await p.route('**/api/v1/config', (route) => route.fulfill({ status: 503, json: {} }), {
    times: 1,
  });
  await p.goto(origin + '/login');
  await expect(p.getByRole('alert')).toContainText('Account settings could not be loaded');
  await expect(button(p, 'Sign in')).toBeEnabled();
  await expect(link(p, 'Create account')).toHaveCount(0);
  await button(p, 'Retry account settings').click();
  await link(p, 'Create account').click();
  await p.locator('[name=name]').waitFor();
  await widths(p);
  await audit(p, 'register');
  await p.locator('[name=name]').fill('Browser Reviewer');
  await p.locator('[name=email]').fill(randomUUID() + '@example.org');
  await p.locator('[name=password]').fill(randomBytes(20).toString('hex'));
  await button(p, 'Create account').click();
  await p.getByText('Incident trend').waitFor();
  await expect(link(p, 'Report incident')).toHaveCount(0);
  await expect(link(p, 'Team management')).toHaveCount(0);
  await p.goto(origin + '/team');
  await expect(p).toHaveURL(origin + '/');
  await link(p, 'Services').click();
  await expect(button(p, 'Add service')).toHaveCount(0);
  await p.getByRole('button', { name: /Account menu/ }).click();
  await p.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(button(p, 'Sign in')).toBeVisible();
  await signIn(p);
  await link(p, 'Team management').click();
  await p.getByLabel('Role for Demo Admin').selectOption('VIEWER');
  await button(p, 'Change role').click();
  await expect(p.getByText(/team must have an Admin/)).toBeVisible();
  await p.keyboard.press('Escape');
  await p.getByLabel('Role for Browser Reviewer').selectOption('ENGINEER');
  await button(p, 'Change role').click();
  await expect(p.getByLabel('Role for Browser Reviewer')).toHaveValue('ENGINEER');
  await link(p, 'Services').click();
  await button(p, 'Add service').click();
  await p.locator('[name=name]').fill('Returns API');
  await p.getByRole('dialog').getByRole('button', { name: 'Add service' }).click();
  await link(p, 'View all incidents').click();
  await expect(p.getByText('No matching incidents')).toBeVisible();
});
test('server pagination, column selection, literal search and persistent filters', async ({
  page: p,
}) => {
  await populateIncidents(true);
  await signIn(p);
  await link(p, 'Incidents').click();
  await button(p, 'Next page').click();
  await expect(p).toHaveURL(/page=2/);
  await p.getByLabel('Severity', { exact: true }).selectOption('CRITICAL');
  await expect(p).not.toHaveURL(/page=2/);
  await p.getByLabel('Search incidents').fill('Card payments');
  await expect(p).toHaveURL(/q=Card/);
  await p.reload();
  await expect(p.getByRole('table').getByText('Card payments returning HTTP 500')).toBeVisible();
  await expect(p.getByLabel('Severity', { exact: true })).toHaveValue('CRITICAL');
  await button(p, 'Columns').click();
  await p.getByRole('menuitemcheckbox', { name: 'Service' }).click();
  await p.keyboard.press('Escape');
  await expect(p.getByRole('columnheader', { name: 'Service' })).toHaveCount(0);
  await button(p, 'Clear filters').click();
  await expect(p).toHaveURL(origin + '/incidents');
});
test('live outage, two browser sessions, recovery review and reconnect reconciliation', async ({
  page: p,
  browser,
}) => {
  await monitor.start();
  const second = await browser.newContext({
    viewport: { width: 390, height: 844 },
    colorScheme: 'dark',
  });
  try {
    const viewer = await second.newPage();
    await Promise.all([signIn(p), signIn(viewer, 'viewer')]);
    await expect(p.getByRole('status').filter({ hasText: 'Live' }).first()).toBeVisible();
    await link(p, 'Services').click();
    await p.getByRole('heading', { name: 'Payment API', exact: true }).click();
    await button(p, 'Simulate outage').waitFor();
    await viewer.goto(p.url());
    await expect(viewer.getByRole('region', { name: 'Check history' })).toBeVisible();
    await expect(button(viewer, 'Simulate outage')).toHaveCount(0);
    const board = await second.newPage();
    await board.goto(origin);
    const critical = board.locator('a[href="/incidents?active=true&severity=CRITICAL"]');
    await expect(critical).toContainText('0');
    await button(p, 'Simulate outage').click();
    await button(p, 'Start simulation').click();
    const code = p
      .locator('section')
      .filter({ has: p.getByRole('heading', { name: 'Monitoring', exact: true }) })
      .locator('a');
    await expect(code).toHaveCount(1, { timeout: 12000 });
    const id = await code.innerText();
    await expect(critical).toContainText('1');
    await expect(board.getByText('Simulated outage: Payment API', { exact: true })).toBeVisible();
    await expect(viewer.getByRole('link', { name: id, exact: true })).toBeVisible();
    await expect(viewer.getByText('Down', { exact: true }).first()).toBeVisible();
    await expect(p.getByText(/([4-9]|\d\d+) consecutive failures/)).toBeVisible();
    await shot(p, 'outage');
    await shot(viewer, 'mobile-outage');
    await audit(p, 'outage');
    await audit(viewer, 'mobile outage');
    await expect(code).toHaveText(id);
    await code.click();
    await viewer.getByRole('link', { name: id, exact: true }).click();
    await viewer.getByText('Reported incident').waitFor();
    await button(p, 'Claim incident').click();
    await p.getByRole('dialog').getByRole('button', { name: 'Claim incident' }).click();
    await button(p, 'Start investigation').waitFor();
    await expect(viewer.getByText('Assigned incident')).toBeVisible();
    await button(p, 'Start investigation').click();
    await p.getByRole('dialog').getByRole('button', { name: 'Start investigation' }).click();
    await expect(viewer.getByText('Started investigation')).toBeVisible();
    await expect(viewer.getByRole('button', { name: 'Record diagnosis' })).toHaveCount(0);
    await second.setOffline(true);
    await expect(viewer.getByText('Reconnecting', { exact: true }).first()).toBeAttached({
      timeout: 12000,
    });
    await link(p, 'Payment API').click();
    await button(p, 'Restore service').click();
    await expect(p.getByText(/Recovery confirmed/)).toBeVisible({ timeout: 10000 });
    await expect(p.getByText('Simulator restored')).toHaveCount(0);
    await p.locator('[data-sonner-toast]').last().waitFor({ state: 'hidden' });
    await shot(p, 'recovered');
    await second.setOffline(false);
    await viewer.bringToFront();
    await expect(viewer.getByText('Live', { exact: true }).first()).toBeAttached({
      timeout: 20000,
    });
    await expect(viewer.getByText('Confirmed recovery')).toHaveCount(1, { timeout: 20000 });
    await expect(viewer.getByText('Reported incident')).toHaveCount(1);
    await expect(viewer.getByText('Investigating', { exact: true }).first()).toBeVisible();
    await shot(viewer, 'mobile-recovery');
    await p.bringToFront();
    await widths(p);
    await code.click();
    for (const [name, note] of [
      ['Record diagnosis', 'Simulator returned HTTP 503'],
      ['Start monitoring', 'Restored local demo handler'],
      ['Resolve incident', 'Verified recovery on two consecutive checks'],
    ] as const) {
      await button(p, name).click();
      const dialog = p.getByRole('dialog');
      if (name === 'Resolve incident')
        await dialog.locator('[name=rootCause]').fill('Controlled outage');
      await dialog.locator('[name=note]').fill(note);
      await dialog.getByRole('button', { name }).click();
      await expect(dialog).not.toBeVisible();
    }
    await expect(viewer.getByText('Resolved incident')).toHaveCount(1);
    await expect(critical).toContainText('0');
    await expect(viewer.getByText('Confirmed recovery')).toHaveCount(1);
    await expect(p.getByText('Incident resolved', { exact: true })).toHaveCount(0);
    await shot(p, 'simulated-resolution');
  } finally {
    await second.close();
    await monitor.stop();
  }
});

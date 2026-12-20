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
test.beforeAll(async () => {
  test.setTimeout(600000);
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
    JWT_SECRET: randomBytes(32).toString('hex'),
  });
  const dist = resolve('client/dist');
  site.use(express.static(dist));
  site.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(resolve(dist, 'index.html')));
  site.use(createApp(config));
});
test.afterAll(async () => {
  server?.close();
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
    path: 'test-results/' + name + '.png',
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
    expect
      .soft(await p.evaluate(() => document.documentElement.scrollWidth), p.url() + ' at ' + width)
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
  await p.getByText('Payment API', { exact: true }).click();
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
  await p.locator('[name=description]').fill('The card payment endpoint is returning errors.');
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
  await p.goto(origin + '/register');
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

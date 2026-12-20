import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './e2e',
  workers: 3,
  timeout: 90000,
  expect: { timeout: 12000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', testIgnore: '**/split-host.spec.ts', use: { browserName: 'firefox' } },
    { name: 'webkit', testIgnore: '**/split-host.spec.ts', use: { browserName: 'webkit' } },
  ],
  use: {
    viewport: { width: 1366, height: 900 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
    actionTimeout: 15000,
    navigationTimeout: 25000,
  },
});

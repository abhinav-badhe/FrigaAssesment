import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 90000,
  expect: { timeout: 8000 },
  reporter: 'list',
  use: {
    channel: existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')
      ? 'chrome'
      : undefined,
    viewport: { width: 1366, height: 900 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
  },
});

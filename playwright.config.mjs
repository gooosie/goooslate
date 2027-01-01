import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  // Each test creates and removes an isolated Chromium profile. On Windows
  // this can take over 30 seconds. Keep the shorter assertion timeouts.
  timeout: process.platform === 'win32' ? 120_000 : 30_000,
  reporter: 'list',
  outputDir: 'test-results',
});

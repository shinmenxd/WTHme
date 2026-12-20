import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:8791',
    // PW_EXECUTABLE_PATH lets machines without Edge/Playwright browsers
    // point at any installed Chromium build instead.
    ...(process.env.PW_EXECUTABLE_PATH
      ? { launchOptions: { executablePath: process.env.PW_EXECUTABLE_PATH } }
      : { channel: process.env.PW_CHANNEL || 'msedge' }),
    headless: true,
    viewport: { width: 1366, height: 900 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node tests/e2e/start-e2e-server.mjs',
    url: 'http://127.0.0.1:8791/api/health',
    reuseExistingServer: false,
    timeout: 60_000,
  },
});

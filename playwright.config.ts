import { defineConfig, devices } from '@playwright/test';
import { browserOptions } from './tests/browser-setup';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 120_000,
  expect: { timeout: 12_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['json', { outputFile: 'test-results/results.json' }]],
  use: {
    baseURL: process.env.TEST_BASE_URL || 'http://localhost:5173',
    headless: true,
    trace: 'retain-on-failure',
    launchOptions: await browserOptions(),
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 960 } },
    },
  ],
  webServer: {
    command: process.env.TEST_PRODUCTION ? 'npm run preview:legacy' : 'npm run dev:legacy',
    url: process.env.TEST_PRODUCTION ? 'http://localhost:4173' : 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 30_000,
  },
});

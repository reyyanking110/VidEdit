import { defineConfig, devices } from '@playwright/test';
import { browserOptions } from './tests/browser-setup';
export default defineConfig({
  testDir: './tests/platform',
  timeout: 180_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['json', { outputFile: 'artifacts/platform/browser-results.json' }]],
  use: {
    baseURL: process.env.PLATFORM_BASE_URL || 'http://localhost:3000',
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
});

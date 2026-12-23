import { test, expect, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const origin = process.env.PLATFORM_BASE_URL || 'http://localhost:3000';
const fixture = '.cache/platform-fixtures/dark.mp4';

async function register(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Email address' })
    .fill(`browser-${randomBytes(6).toString('hex')}@example.test`);
  await page.getByLabel('Password', { exact: true }).fill(randomBytes(18).toString('hex'));
  await page.getByRole('button', { name: 'Create your studio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Start a project', exact: true })).toBeVisible();
}
async function project(page: Page, name: string) {
  await page.getByRole('button', { name: 'Start a project', exact: true }).click();
  await page.getByRole('textbox', { name: 'Project name' }).fill(name);
  await page.getByRole('button', { name: 'Create project', exact: true }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

for (const mobile of [false, true]) {
  test(`${mobile ? 'Android touch / 4GB-tier emulation' : 'desktop'} actual upload → analysis → selected processing → private download`, async ({
    page,
    context,
  }) => {
    mkdirSync('artifacts/platform', { recursive: true });
    if (mobile) {
      await page.setViewportSize({ width: 393, height: 851 });
      await context.addInitScript(() => {
        Object.defineProperty(navigator, 'deviceMemory', { configurable: true, get: () => 4 });
        Object.defineProperty(navigator, 'hardwareConcurrency', {
          configurable: true,
          get: () => 4,
        });
      });
      const session = await context.newCDPSession(page);
      await session.send('Emulation.setTouchEmulationEnabled', {
        enabled: true,
        maxTouchPoints: 5,
      });
      await session.send('Network.setUserAgentOverride', {
        userAgent:
          'Mozilla/5.0 (Linux; Android 13; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
        platform: 'Android',
      });
    }
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await register(page);
    await project(page, mobile ? 'Weekend, reimagined.' : 'An afternoon outside.');
    await page.screenshot({
      path: `artifacts/platform/${mobile ? 'mobile' : 'desktop'}-empty.png`,
      fullPage: true,
    });
    await page.getByTestId('video-upload').setInputFiles([fixture, 'tests/fixtures/rotated.mp4']);
    await expect(page.locator('.asset-row .asset-state.ready')).toHaveCount(2, { timeout: 90_000 });
    const responsePromise = page.waitForResponse(
      (response) => /\/analysis$/.test(response.url()) && response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Analyze footage', exact: true }).click();
    const analysisJob = (await (await responsePromise).json()).id;
    await expect(page.locator('.analysis-clip')).toHaveCount(2, { timeout: 90_000 });
    await expect(
      page.getByText('Content understanding unavailable.', { exact: true }).first(),
    ).toBeVisible();
    await expect(page.locator('.analysis-clip .diagnosis').first()).toBeVisible();
    await page.screenshot({
      path: `artifacts/platform/${mobile ? 'mobile' : 'desktop'}-analysis.png`,
      fullPage: true,
    });
    await page
      .getByRole('navigation', { name: 'Project workflow' })
      .getByRole('button', { name: 'Enhancements' })
      .click();
    await expect(page.getByRole('switch', { checked: true })).toHaveCount(0);
    await page
      .getByRole('switch', { name: 'Lighting correction', exact: true })
      .check({ force: true });
    await expect(
      page.getByRole('switch', { name: 'Stabilization', exact: true }),
    ).not.toBeChecked();
    await expect(
      page.getByRole('switch', { name: 'Real-ESRGAN super-resolution', exact: true }),
    ).toHaveCount(0); // disclosed inside collapsed additional tools
    await page.screenshot({
      path: `artifacts/platform/${mobile ? 'mobile' : 'desktop'}-choices.png`,
      fullPage: true,
    });
    await page.getByRole('button', { name: 'Review execution plan', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('dialog').locator('.plan-operations li')).toHaveCount(1);
    await expect(
      page.getByRole('dialog').getByText('Lighting correction', { exact: true }),
    ).toBeVisible();
    const renderPromise = page.waitForResponse(
      (response) => /\/jobs$/.test(response.url()) && response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Start automatic processing', exact: true }).click();
    const renderJob = (await (await renderPromise).json()).id;
    await expect(page.getByRole('button', { name: 'Download MP4', exact: true })).toBeVisible({
      timeout: 120_000,
    });
    await expect(page.getByLabel('Enhanced result')).toHaveJSProperty('readyState', 4, {
      timeout: 30_000,
    });
    await page.getByRole('button', { name: 'Play comparison', exact: true }).click();
    await expect
      .poll(() =>
        page
          .getByLabel('Enhanced result')
          .evaluate((element: HTMLVideoElement) => element.currentTime),
      )
      .toBeGreaterThan(0.2);
    await page.getByRole('button', { name: 'Pause comparison', exact: true }).click();
    await page.getByLabel('Before and after split').fill('30');
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download MP4', exact: true }).click();
    const download = await downloadPromise;
    await download.saveAs(`artifacts/platform/${mobile ? 'mobile' : 'desktop'}-processed.mp4`);
    expect(
      readFileSync(`artifacts/platform/${mobile ? 'mobile' : 'desktop'}-processed.mp4`).length,
    ).toBeGreaterThan(1000);
    await page.screenshot({
      path: `artifacts/platform/${mobile ? 'mobile' : 'desktop'}-results.png`,
      fullPage: true,
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const state = await page.evaluate(async () => {
      const response = await fetch('/api/v1/projects');
      return response.json();
    });
    expect(state).toHaveLength(1);
    const detail = await page.evaluate(
      async (id) => (await fetch(`/api/v1/projects/${id}`)).json(),
      state[0].id,
    );
    expect(detail.jobs.find((job: { id: string }) => job.id === analysisJob).state).toBe(
      'succeeded',
    );
    expect(
      detail.jobs.find((job: { id: string }) => job.id === renderJob).selected_operations,
    ).toEqual(['lighting_correction']);
    expect(detail.outputs).toHaveLength(2);
    expect(errors).toEqual([]);
    await page.reload();
    await expect(
      page.getByRole('heading', {
        name: mobile ? 'Weekend, reimagined.' : 'An afternoon outside.',
      }),
    ).toBeVisible();
  });
}

test('authentication, private grants, responsive empty states and no client render engine', async ({
  page,
}) => {
  await page.goto('/');
  for (const width of [320, 393, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  const denied = await page.request.get('/api/v1/projects');
  expect(denied.status()).toBe(401);
  const response = await page.request.get('/api/v1/health');
  expect(response.headers()['cache-control']).toContain('no-store');
  expect((await response.json()).architecture).toBe('server-side processing');
  expect(
    await page.evaluate(() => performance.getEntriesByType('resource').map((entry) => entry.name)),
  ).not.toEqual(expect.arrayContaining([expect.stringMatching(/mediabunny|ffmpeg.*wasm/)]));
});

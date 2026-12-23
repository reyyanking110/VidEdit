import { chromium as playwright } from '@playwright/test';
import chromium from '@sparticuz/chromium';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

// Runs the actual production UI. RSS is an upper-bound sum (shared pages may be counted twice), not an Android certification.
const browser = await playwright.launch({
  headless: true,
  executablePath: await chromium.executablePath(),
  args: chromium.args.filter(
    (arg) =>
      !['--disable-web-security', '--single-process', '--allow-running-insecure-content'].includes(
        arg,
      ),
  ),
  env: { ...process.env, LD_LIBRARY_PATH: `${process.cwd()}/.cache/chromium-libs/lib` },
});
let sampler;
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() =>
    Object.defineProperty(navigator, 'deviceMemory', { get: () => 4 }),
  );
  const page = await context.newPage();
  await page.goto(process.env.TEST_BASE_URL || 'http://localhost:4173');
  await page.waitForFunction(() =>
    document
      .querySelector('[aria-label="Project menu"]')
      ?.textContent.includes('All changes saved'),
  );
  // 12-second demo + four four-second duplicates => 28 seconds / 672 output frames.
  for (let i = 0; i < 4; i++)
    await page.getByRole('button', { name: 'Duplicate selected clip', exact: true }).click();
  await page.getByRole('button', { name: 'Export video', exact: true }).click();
  const dialog = page.getByRole('dialog');
  assert.equal(await dialog.getByLabel('Export resolution').inputValue(), '720');
  await dialog.getByLabel('Export format').selectOption('mp4');
  const session = await context.newCDPSession(page);
  await session.send('Performance.enable');
  let peakRssKiB = 0,
    peakMainJsHeap = 0,
    maxPingMs = 0,
    samples = 0;
  let sampling = false;
  sampler = setInterval(async () => {
    if (sampling) return;
    sampling = true;
    try {
      const rss = execFileSync('ps', ['-eo', 'comm=,rss='], { encoding: 'utf8' })
        .split('\n')
        .reduce((sum, line) => {
          const [name, amount] = line.trim().split(/\s+/);
          return sum + (name === 'chromium' ? +amount : 0);
        }, 0);
      peakRssKiB = Math.max(peakRssKiB, rss);
      const metrics = await session.send('Performance.getMetrics');
      peakMainJsHeap = Math.max(
        peakMainJsHeap,
        metrics.metrics.find((m) => m.name === 'JSHeapUsedSize')?.value || 0,
      );
      const start = performance.now();
      await page.evaluate(() => performance.now());
      maxPingMs = Math.max(maxPingMs, performance.now() - start);
      samples++;
    } catch {
    } finally {
      sampling = false;
    }
  }, 400);
  const start = performance.now();
  await dialog.getByRole('button', { name: 'Export video', exact: true }).click();
  await dialog.getByRole('heading', { name: 'Your story is ready.' }).waitFor({ timeout: 180_000 });
  const elapsedMs = performance.now() - start;
  clearInterval(sampler);
  const downloadEvent = page.waitForEvent('download');
  await dialog.getByRole('link', { name: 'Download video', exact: true }).click();
  const download = await downloadEvent;
  mkdirSync('artifacts', { recursive: true });
  await download.saveAs('artifacts/720p-stress.mp4');
  const info = await page.evaluate(async () => {
    const video = document.querySelector('video[aria-label="Exported video"]');
    const root = await navigator.storage.getDirectory();
    const exports = [];
    for await (const [key, handle] of root.entries())
      if (key.startsWith('videdit-render-') && handle.kind === 'file')
        exports.push({ key, size: (await handle.getFile()).size });
    return {
      width: video.videoWidth,
      height: video.videoHeight,
      duration: video.duration,
      memoryTier: navigator.deviceMemory,
      localOutputFiles: exports,
    };
  });
  assert.equal(info.width, 1280);
  assert.equal(info.height, 720);
  assert.ok(Math.abs(info.duration - 28) < 0.1);
  assert.ok(info.localOutputFiles.length > 0);
  assert.ok(peakRssKiB / 1024 < 1500, 'Chromium RSS upper bound exceeded the test budget.');
  const evidence = {
    test: 'Production UI, 28s timeline, 720p24 MP4, 4 GB reported memory tier',
    ...info,
    frames: 672,
    elapsedSeconds: elapsedMs / 1000,
    peakChromiumRssUpperBoundMiB: peakRssKiB / 1024,
    peakMainThreadJsHeapMiB: peakMainJsHeap / 1024 ** 2,
    maxUiPingMs: maxPingMs,
    samples,
    caveats:
      'Linux Chromium on a 3.8 GiB sandbox, not physical Android. Main JS heap excludes worker/native memory; RSS sum overcounts shared pages.',
  };
  writeFileSync('artifacts/memory-benchmark.json', JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  clearInterval(sampler);
  await browser.close();
}

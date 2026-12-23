import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

async function openStudio(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Project menu', exact: true })).toContainText(
    'All changes saved locally',
  );
}
async function newProject(page: Page) {
  await page.getByRole('button', { name: 'Project menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New project', exact: true }).click();
  await page.getByRole('button', { name: 'Create new project', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your story starts here.' })).toBeVisible();
}
async function importMedia(page: Page, file: string | string[]) {
  await page
    .getByLabel('Import media files', { exact: true })
    .setInputFiles(
      Array.isArray(file) ? file.map((f) => `tests/fixtures/${f}`) : `tests/fixtures/${file}`,
    );
  await expect(page.locator('.timeline-clip').first()).toBeVisible();
}
async function saved(page: Page) {
  await expect(page.getByRole('button', { name: 'Project menu', exact: true })).toContainText(
    'All changes saved locally',
  );
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test('complete desktop upload → trim/speed/split/reorder/look/text/captions/music → reload → MP4 download', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await openStudio(page);
  await newProject(page);
  const requests: { method: string; url: string }[] = [];
  page.on('request', (req) => requests.push({ method: req.method(), url: req.url() }));
  await importMedia(page, 'colors.mp4');
  await expect(page.locator('.timeline-clip')).toHaveCount(1);
  await page.getByRole('spinbutton', { name: 'In point', exact: true }).fill('0.25');
  await page.getByRole('spinbutton', { name: 'Out point', exact: true }).fill('2.75');
  await page.getByLabel('Playback speed', { exact: true }).selectOption('1.25');
  await expect(page.locator('.duration-readout')).toContainText('2.00s');
  await page.getByRole('button', { name: 'Play preview', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause preview', exact: true })).toBeVisible();
  await expect(page.getByTestId('playhead-time')).not.toHaveText('00:00:00');
  await page.getByRole('button', { name: 'Pause preview', exact: true }).click();
  await page.getByRole('button', { name: 'Previous clip', exact: true }).click();
  await page.locator('.preview-heading h2').click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.getByTestId('playhead-time')).toHaveText('00:01:00');
  await page.getByRole('button', { name: /^Split/ }).click();
  await expect(page.locator('.timeline-clip')).toHaveCount(2);
  await page.getByRole('button', { name: 'Duplicate selected clip', exact: true }).click();
  await expect(page.locator('.timeline-clip')).toHaveCount(3);
  await page.getByRole('button', { name: 'Undo (Ctrl+Z)', exact: true }).click();
  await expect(page.locator('.timeline-clip')).toHaveCount(2);
  await page.getByRole('button', { name: 'Redo (Ctrl+Shift+Z)', exact: true }).click();
  await expect(page.locator('.timeline-clip')).toHaveCount(3);
  await page.locator('.timeline-clip').nth(2).click();
  await page.getByRole('button', { name: 'Earlier', exact: true }).click();
  await page.getByRole('tab', { name: 'Color', exact: true }).click();
  await page.getByRole('button', { name: 'Noir', exact: true }).click();
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await page.getByRole('button', { name: 'Add a heading', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Text content', exact: true })
    .fill('Edited entirely on-device');
  await page.getByRole('spinbutton', { name: 'Text start', exact: true }).fill('0');
  await page.getByRole('spinbutton', { name: 'Text end', exact: true }).fill('3');
  await page.getByRole('button', { name: 'Captions', exact: true }).click();
  await page
    .getByLabel('Import SRT file', { exact: true })
    .setInputFiles('tests/fixtures/captions.srt');
  await expect(page.locator('.text-clip')).toHaveCount(3);
  const captionsEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download SRT', exact: true }).click();
  const captionsDownload = await captionsEvent;
  mkdirSync('artifacts', { recursive: true });
  await captionsDownload.saveAs('artifacts/ui-captions.srt');
  expect(readFileSync('artifacts/ui-captions.srt', 'utf8')).toContain('A local-first story');
  expect(readFileSync('artifacts/ui-captions.srt', 'utf8')).not.toContain(
    'Edited entirely on-device',
  );
  await importMedia(page, 'tone.wav');
  await page.getByRole('button', { name: 'Audio', exact: true }).click();
  await page.locator('.audio-library button').filter({ hasText: 'tone.wav' }).click();
  const volume = page.getByRole('slider', { name: 'Soundtrack volume', exact: true });
  await volume.press('Home');
  for (let i = 0; i < 45; i++) await volume.press('ArrowRight');
  await expect(page.locator('.soundtrack-clip').first()).toContainText('tone');
  await page.getByRole('button', { name: 'Project menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Rename project', exact: true }).click();
  await page.getByRole('textbox', { name: 'Project name', exact: true }).fill('Local workflow');
  await page.getByRole('button', { name: 'Save name', exact: true }).click();
  await saved(page);
  await page.getByRole('button', { name: 'Project menu', exact: true }).click();
  const backupEvent = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download project file', exact: true }).click();
  const backup = await backupEvent;
  mkdirSync('artifacts', { recursive: true });
  await backup.saveAs('artifacts/ui-project.videdit.json');
  const json = JSON.parse(readFileSync('artifacts/ui-project.videdit.json', 'utf8'));
  expect(json.project.clips).toHaveLength(3);
  expect(json.project.texts).toHaveLength(3);
  expect(json.project.clips.some((c: { filter: string }) => c.filter === 'mono')).toBe(true);
  expect(json.project.music.volume).toBe(0.45);
  expect(json.media).toHaveLength(2);
  await page.reload();
  await saved(page);
  await expect(page.getByRole('button', { name: 'Project menu', exact: true })).toContainText(
    'Local workflow',
  );
  await expect(page.locator('.timeline-clip')).toHaveCount(3);
  await expect(page.locator('.text-clip')).toHaveCount(3);
  await page.getByRole('button', { name: 'Export video', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Export resolution', { exact: true }).selectOption('360');
  await dialog.getByLabel('Export format', { exact: true }).selectOption('mp4');
  await dialog.getByRole('button', { name: 'Export video', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Your story is ready.' })).toBeVisible({
    timeout: 90_000,
  });
  await expect(dialog.locator('video')).toBeVisible();
  await page.waitForFunction(() => {
    const v = document.querySelector('video[aria-label="Exported video"]') as HTMLVideoElement;
    return v?.readyState >= 1;
  });
  const videoInfo = await dialog.locator('video').evaluate((element) => {
    const v = element as HTMLVideoElement;
    return { width: v.videoWidth, height: v.videoHeight, duration: v.duration };
  });
  expect(videoInfo).toMatchObject({ width: 640, height: 360 });
  expect(videoInfo.duration).toBeCloseTo(3, 1);
  const downloadEvent = page.waitForEvent('download');
  await dialog.getByRole('link', { name: 'Download video', exact: true }).click();
  const download = await downloadEvent;
  await download.saveAs('artifacts/ui-workflow.mp4');
  expect(readFileSync('artifacts/ui-workflow.mp4').length).toBeGreaterThan(10000);
  expect(requests.filter((r) => !['GET', 'HEAD'].includes(r.method))).toEqual([]);
  expect(
    requests.filter(
      (r) => !r.url.startsWith(new URL(page.url()).origin) && !/^(blob:|data:)/.test(r.url),
    ),
  ).toEqual([]);
  await noOverflow(page);
  expect(pageErrors).toEqual([]);
  writeFileSync(
    'artifacts/ui-network-evidence.json',
    JSON.stringify({ videoInfo, requests, pageErrors }, null, 2),
  );
});

test('scene helper works through its worker; invalid imports recover without losing edits', async ({
  page,
}) => {
  await openStudio(page);
  await newProject(page);
  await importMedia(page, 'colors.mp4');
  await page
    .getByLabel('Import media files', { exact: true })
    .setInputFiles('tests/fixtures/invalid.mp4');
  await expect(page.getByRole('alert').filter({ hasText: 'Could not import' })).toBeVisible();
  await expect(page.locator('.timeline-clip')).toHaveCount(1);
  await page.getByRole('button', { name: 'Dismiss notification', exact: true }).click();
  await page.getByRole('button', { name: 'Assist', exact: true }).click();
  await page.getByRole('button', { name: 'Detect scene changes', exact: false }).click();
  await expect(page.locator('.analysis-result')).toContainText('2 cuts found');
  await page.getByRole('button', { name: 'Apply scene cuts', exact: false }).click();
  await expect(page.locator('.timeline-clip')).toHaveCount(3);
  await page.getByRole('button', { name: 'Undo (Ctrl+Z)', exact: true }).click();
  await expect(page.locator('.timeline-clip')).toHaveCount(1);
  await page.getByRole('button', { name: 'Portrait', exact: true }).click();
  const box = await page.getByTestId('video-preview').boundingBox();
  expect(box!.width / box!.height).toBeCloseTo(9 / 16, 1);
});

test('Android touch + 4 GB memory emulation: portrait editing and complete WebM download at 390 px', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 13; moto g power) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
  });
  await context.addInitScript(() =>
    Object.defineProperty(navigator, 'deviceMemory', { get: () => 4 }),
  );
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await openStudio(page);
    await noOverflow(page);
    await newProject(page);
    await importMedia(page, 'portrait.mp4');
    await page.getByLabel('Project aspect ratio', { exact: true }).selectOption('1080:1920');
    await page.getByRole('button', { name: 'Open clip settings', exact: true }).tap();
    await page.getByRole('spinbutton', { name: 'Out point', exact: true }).fill('1.5');
    await page.getByRole('button', { name: 'Fit inside', exact: true }).tap();
    await page.getByRole('button', { name: 'Rotate', exact: true }).tap();
    await page.getByRole('button', { name: 'Close settings', exact: true }).tap();
    await page.getByRole('button', { name: 'Text', exact: true }).tap();
    await page.getByRole('button', { name: 'Add a heading', exact: true }).tap();
    await page
      .getByRole('textbox', { name: 'Text content', exact: true })
      .fill('Made on my device');
    await page.getByRole('button', { name: 'Close settings', exact: true }).tap();
    await page.getByRole('button', { name: 'Play preview', exact: true }).tap();
    await expect(page.getByTestId('playhead-time')).not.toHaveText('00:00:00');
    await page.getByRole('button', { name: 'Pause preview', exact: true }).tap();
    await noOverflow(page);
    await saved(page);
    await page.screenshot({ path: 'artifacts/mobile-workflow.png', fullPage: true });
    await page.getByRole('button', { name: 'Export video', exact: true }).tap();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Export resolution', { exact: true })).toHaveValue('720');
    await expect(dialog.locator('.memory-note')).toContainText('4 GB');
    await dialog.getByLabel('Export format', { exact: true }).selectOption('webm');
    await dialog.getByLabel('Export resolution', { exact: true }).selectOption('360');
    await dialog.getByRole('button', { name: 'Export video', exact: true }).tap();
    await expect(dialog.getByRole('heading', { name: 'Your story is ready.' })).toBeVisible({
      timeout: 90_000,
    });
    const event = page.waitForEvent('download');
    await dialog.getByRole('link', { name: 'Download video', exact: true }).tap();
    const download = await event;
    await download.saveAs('artifacts/mobile-workflow.webm');
    expect(readFileSync('artifacts/mobile-workflow.webm').length).toBeGreaterThan(1000);
    await noOverflow(page);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('UI export cancels, remains editable and can restart; dialog keyboard focus stays contained', async ({
  page,
}) => {
  await openStudio(page);
  await page.getByRole('button', { name: 'Export video', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Export video', exact: true }).click();
  await dialog.getByRole('button', { name: /^Cancel export/ }).click();
  await expect(dialog.getByRole('button', { name: 'Export video', exact: true })).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByLabel('Export resolution', { exact: true }).selectOption('360');
  await dialog.getByLabel('Export format', { exact: true }).selectOption('webm');
  await dialog.getByRole('button', { name: 'Export video', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Your story is ready.' })).toBeVisible({
    timeout: 90_000,
  });
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(
      true,
    );
  }
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.timeline-clip')).toHaveCount(3);
});

test('paused preview paints the actual first frame and paused seeks without a play-button workaround', async ({
  page,
}) => {
  await openStudio(page);
  const pixel = () =>
    page.getByTestId('video-preview').evaluate((element) => {
      const canvas = element as HTMLCanvasElement;
      return [...canvas.getContext('2d')!.getImageData(100, 100, 1, 1).data];
    });
  // A cold first load previously left only the text on black, despite loadeddata.
  await expect
    .poll(async () => (await pixel()).slice(0, 3).reduce((sum, n) => sum + n, 0))
    .toBeGreaterThan(300);
  await newProject(page);
  await importMedia(page, 'colors.mp4');
  await expect
    .poll(async () => {
      const [r, g, b] = await pixel();
      return r > 180 && g < 50 && b < 50;
    })
    .toBe(true);
  await page.locator('.preview-heading h2').click();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await expect
    .poll(async () => {
      const [r, g, b] = await pixel();
      return b > 180 && r < 50 && g < 50;
    })
    .toBe(true);
  await page.getByRole('button', { name: 'Previous clip', exact: true }).click();
  await expect
    .poll(async () => {
      const [r, g, b] = await pixel();
      return r > 180 && g < 50 && b < 50;
    })
    .toBe(true);
  await expect(page.getByRole('button', { name: 'Play preview', exact: true })).toBeVisible();
});

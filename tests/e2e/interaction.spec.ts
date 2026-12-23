import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';

test('real pointer trim/reorder, focused-button playback, fullscreen, project backup/open/relink and responsive bounds', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Project menu', exact: true })).toContainText(
    'All changes saved locally',
  );
  await page.getByRole('button', { name: 'Project menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New project', exact: true }).click();
  await page.getByRole('button', { name: 'Create new project', exact: true }).click();
  await page
    .getByLabel('Import media files', { exact: true })
    .setInputFiles('tests/fixtures/colors.mp4');
  await expect(page.locator('.timeline-clip')).toHaveCount(1);
  const endHandle = page.locator('.timeline-clip .right-handle').first();
  const box = (await endHandle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 80, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole('spinbutton', { name: 'Out point', exact: true })).toHaveValue('2');
  await page.getByRole('button', { name: 'Undo (Ctrl+Z)', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: 'Out point', exact: true })).toHaveValue('3');
  await page
    .getByLabel('Import media files', { exact: true })
    .setInputFiles('tests/fixtures/portrait.mp4');
  await expect(page.locator('.timeline-clip')).toHaveCount(2);
  await page.locator('.timeline-clip').nth(1).dragTo(page.locator('.timeline-clip').nth(0));
  await expect(page.locator('.timeline-clip-name').first()).toContainText('portrait');
  await page.getByRole('button', { name: 'Play preview', exact: true }).focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Pause preview', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Pause preview', exact: true }).click();
  await page.getByRole('button', { name: 'Fullscreen preview', exact: true }).click();
  await page.waitForFunction(() => !!document.fullscreenElement);
  await page.evaluate(() => document.exitFullscreen());
  await expect(page.getByRole('button', { name: 'Project menu', exact: true })).toContainText(
    'All changes saved locally',
  );
  await page.getByRole('button', { name: 'Project menu', exact: true }).click();
  const backupEvent = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download project file', exact: true }).click();
  const backup = await backupEvent;
  mkdirSync('artifacts', { recursive: true });
  await backup.saveAs('artifacts/relink-test.videdit.json');
  await page.getByRole('button', { name: 'Project menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New project', exact: true }).click();
  await page.getByRole('button', { name: 'Create new project', exact: true }).click();
  await page
    .getByLabel('Open project file', { exact: true })
    .setInputFiles('artifacts/relink-test.videdit.json');
  await expect(page.locator('.media-missing')).toHaveCount(2);
  for (const name of ['colors.mp4', 'portrait.mp4']) {
    const chooserEvent = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: `Relink ${name}`, exact: true }).click();
    const chooser = await chooserEvent;
    await chooser.setFiles(`tests/fixtures/${name}`);
    await expect(
      page.getByRole('button', { name: `Add ${name} to timeline`, exact: true }),
    ).toBeVisible();
  }
  await expect(page.locator('.media-missing')).toHaveCount(0);
  await expect(page.locator('.timeline-clip')).toHaveCount(2);
  for (const width of [320, 360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
    const exportButton = (await page
      .getByRole('button', { name: 'Export video', exact: true })
      .boundingBox())!;
    expect(exportButton.x).toBeGreaterThanOrEqual(0);
    expect(exportButton.x + exportButton.width).toBeLessThanOrEqual(width + 1);
  }
  await page.getByRole('button', { name: 'Select clip 1: portrait', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Play preview', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Play preview', exact: true }).click();
  await expect(page.getByTestId('playhead-time')).not.toHaveText('00:00:00');
});

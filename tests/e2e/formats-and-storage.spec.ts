import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
const fileData = (name: string) => ({
  name,
  data: readFileSync(`tests/fixtures/${name}`).toString('base64'),
});

test('real MOV/WebM/PNG/WebP imports and camera-style rotation metadata survive export', async ({
  page,
}) => {
  await page.goto('/');
  await page.waitForFunction(() =>
    document
      .querySelector('[aria-label="Project menu"]')
      ?.textContent?.includes('All changes saved'),
  );
  const result = await page.evaluate(async (files) => {
    const { probeMedia, openMedia } = await import('/src/engine/media.ts');
    const { emptyProject, makeClip } = await import('/src/engine/model.ts');
    const { renderProject, removeExportFile } = await import('/src/engine/render.ts');
    const { CanvasSink } = await import('/tests/engine-api.ts');
    const assets = [];
    for (const item of files)
      assets.push(
        await probeMedia(
          new File([Uint8Array.from(atob(item.data), (c) => c.charCodeAt(0))], item.name),
        ),
      );
    const rotated = assets.find((a) => a.name === 'rotated.mp4')!;
    const source = openMedia(rotated.file);
    const sourceTrack = (await source.getPrimaryVideoTrack())!;
    const sourceFrame = (await new CanvasSink(sourceTrack, {
      width: 360,
      height: 640,
      fit: 'contain',
      poolSize: 1,
    }).getCanvas(0.2))!;
    const expected = [
      ...(sourceFrame.canvas.getContext('2d') as CanvasRenderingContext2D).getImageData(
        40,
        40,
        1,
        1,
      ).data,
    ];
    source.dispose();
    const p = emptyProject();
    p.width = 1080;
    p.height = 1920;
    p.clips = [{ ...makeClip(rotated), out: 0.5 }];
    const output = await renderProject(
      p,
      [rotated],
      { format: 'mp4', height: 360, fps: 24, quality: 'standard', includeAudio: true },
      new AbortController().signal,
    );
    const input = openMedia(output.file);
    const track = (await input.getPrimaryVideoTrack())!;
    const frame = (await new CanvasSink(track, {
      width: 360,
      height: 640,
      fit: 'contain',
      poolSize: 1,
    }).getCanvas(0.2))!;
    const actual = [
      ...(frame.canvas.getContext('2d') as CanvasRenderingContext2D).getImageData(40, 40, 1, 1)
        .data,
    ];
    const dimensions = {
      width: await track.getDisplayWidth(),
      height: await track.getDisplayHeight(),
    };
    input.dispose();
    await removeExportFile(output.storageKey);
    let svgRejected = false;
    try {
      await probeMedia(
        new File(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], 'vector.svg', {
          type: 'image/svg+xml',
        }),
      );
    } catch {
      svgRejected = true;
    }
    return {
      imports: assets.map((a) => ({
        name: a.name,
        kind: a.kind,
        width: a.width,
        height: a.height,
      })),
      actual,
      expected,
      dimensions,
      svgRejected,
    };
  }, ['colors.mov', 'colors.webm', 'still.png', 'still.webp', 'rotated.mp4'].map(fileData));
  expect(result.imports).toHaveLength(5);
  expect(result.imports.find((a) => a.name === 'colors.mov')?.kind).toBe('video');
  expect(result.imports.find((a) => a.name === 'still.webp')).toMatchObject({
    kind: 'image',
    width: 480,
    height: 320,
  });
  expect(result.imports.find((a) => a.name === 'rotated.mp4')).toMatchObject({
    width: 360,
    height: 640,
  });
  expect(result.dimensions).toEqual({ width: 360, height: 640 });
  for (let i = 0; i < 3; i++)
    expect(Math.abs(result.actual[i] - result.expected[i])).toBeLessThan(20);
  expect(result.svgRejected).toBe(true);
});

test('a relink with identical name/size/lastModified still replaces the actual stored File bytes', async ({
  page,
}) => {
  await page.goto('/');
  await page.waitForFunction(() =>
    document
      .querySelector('[aria-label="Project menu"]')
      ?.textContent?.includes('All changes saved'),
  );
  const result = await page.evaluate(async (item) => {
    const { probeMedia } = await import('/src/engine/media.ts');
    const { emptyProject, makeClip } = await import('/src/engine/model.ts');
    const { saveWorkspace, loadWorkspace } = await import('/src/storage.ts');
    const bytes = Uint8Array.from(atob(item.data), (c) => c.charCodeAt(0));
    const file = new File([bytes], item.name, { lastModified: 1000000, type: 'video/mp4' });
    const asset = await probeMedia(file);
    const p = emptyProject();
    p.clips = [makeClip(asset)];
    await saveWorkspace(p, [asset]);
    const original = bytes[bytes.length - 1];
    bytes[bytes.length - 1] ^= 1;
    const replacement = new File([bytes], file.name, {
      lastModified: file.lastModified,
      type: file.type,
    });
    await saveWorkspace(p, [{ ...asset, file: replacement }]);
    const restored = (await loadWorkspace())!;
    return {
      original,
      expected: bytes[bytes.length - 1],
      actual: new Uint8Array(await restored.assets[0].file.slice(-1).arrayBuffer())[0],
      size: restored.assets[0].file.size,
      inputSize: file.size,
    };
  }, fileData('colors.mp4'));
  expect(result.size).toBe(result.inputSize);
  expect(result.expected).not.toBe(result.original);
  expect(result.actual).toBe(result.expected);
});

test('surround audio is rejected explicitly rather than silently dropping channels', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Project menu', exact: true })).toContainText(
    'All changes saved locally',
  );
  await page
    .getByLabel('Import media files', { exact: true })
    .setInputFiles('tests/fixtures/surround.wav');
  await expect(page.getByRole('alert').filter({ hasText: 'mono or stereo' })).toBeVisible();
  await expect(page.locator('.timeline-clip')).toHaveCount(3);
});

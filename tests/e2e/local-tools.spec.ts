import { expect, test } from '@playwright/test';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const fixture = (name: string) => readFileSync(`tests/fixtures/${name}`).toString('base64');

test('MP4 worker export includes playable H.264 and AAC via local fallback', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() =>
    document
      .querySelector('[aria-label="Project menu"]')
      ?.textContent?.includes('All changes saved'),
  );
  const result = await page.evaluate(async (video) => {
    const { probeMedia, openMedia } = await import('/src/engine/media.ts');
    const { emptyProject, makeClip } = await import('/src/engine/model.ts');
    const { startExport } = await import('/src/engine/export-client.ts');
    const { removeExportFile } = await import('/src/engine/render.ts');
    const { AudioSampleSink } = await import('/tests/engine-api.ts');
    const asset = await probeMedia(
      new File([Uint8Array.from(atob(video), (c) => c.charCodeAt(0))], 'colors.mp4', {
        type: 'video/mp4',
      }),
    );
    const p = emptyProject();
    p.clips = [{ ...makeClip(asset), in: 0.25, out: 1.25 }];
    const output = await startExport(
      p,
      [asset],
      { format: 'mp4', height: 360, fps: 24, quality: 'standard', includeAudio: true },
      () => {},
    ).result;
    const input = openMedia(output.file);
    const videoTrack = (await input.getPrimaryVideoTrack())!;
    const audioTrack = (await input.getPrimaryAudioTrack())!;
    let samples = 0;
    for await (const sample of new AudioSampleSink(audioTrack).samples()) {
      samples += sample.numberOfFrames;
      sample.close();
    }
    const decoded = {
      width: await videoTrack.getDisplayWidth(),
      audioCodec: audioTrack.codec,
      videoCodec: videoTrack.codec,
      duration: await input.computeDuration(),
      samples,
    };
    input.dispose();
    let binary = '';
    for (const byte of new Uint8Array(await output.file.arrayBuffer()))
      binary += String.fromCharCode(byte);
    await removeExportFile(output.storageKey);
    return { ...decoded, size: output.file.size, base64: btoa(binary) };
  }, fixture('colors.mp4'));
  expect(result.videoCodec).toBe('avc');
  expect(result.audioCodec).toBe('aac');
  expect(result.samples).toBeGreaterThan(47000);
  expect(result.duration).toBeCloseTo(1, 1);
  mkdirSync('artifacts', { recursive: true });
  writeFileSync('artifacts/engine-render.mp4', Buffer.from(result.base64, 'base64'));
});

test('local scene analysis detects real color cuts and supports non-destructive application', async ({
  page,
}) => {
  await page.goto('/');
  await page.waitForFunction(() =>
    document
      .querySelector('[aria-label="Project menu"]')
      ?.textContent?.includes('All changes saved'),
  );
  const result = await page.evaluate(async (video) => {
    const { probeMedia } = await import('/src/engine/media.ts');
    const { emptyProject, makeClip, duration } = await import('/src/engine/model.ts');
    const { detectScenes, applySceneCuts } = await import('/src/engine/analysis.ts');
    const asset = await probeMedia(
      new File([Uint8Array.from(atob(video), (c) => c.charCodeAt(0))], 'colors.mp4', {
        type: 'video/mp4',
      }),
    );
    const p = emptyProject();
    p.clips = [makeClip(asset)];
    const analysis = await detectScenes(asset, new AbortController().signal);
    const cut = applySceneCuts(p, p.clips[0].id, analysis.cuts);
    return {
      cuts: analysis.cuts,
      clips: cut.clips.length,
      duration: duration(cut),
      originalClips: p.clips.length,
    };
  }, fixture('colors.mp4'));
  expect(result.cuts).toEqual([1, 2]);
  expect(result.clips).toBe(3);
  expect(result.originalClips).toBe(1);
  expect(result.duration).toBe(3);
});

test('IndexedDB restores actual File data and project backups relink missing media', async ({
  page,
}) => {
  await page.goto('/');
  await page.waitForFunction(() =>
    document
      .querySelector('[aria-label="Project menu"]')
      ?.textContent?.includes('All changes saved'),
  );
  const stored = await page.evaluate(async (video) => {
    const { probeMedia } = await import('/src/engine/media.ts');
    const { emptyProject, makeClip } = await import('/src/engine/model.ts');
    const { saveWorkspace, projectFile, parseProjectFile } = await import('/src/storage.ts');
    const asset = await probeMedia(
      new File([Uint8Array.from(atob(video), (c) => c.charCodeAt(0))], 'colors.mp4', {
        type: 'video/mp4',
      }),
    );
    const p = emptyProject();
    p.name = 'Persistence test';
    p.clips = [makeClip(asset)];
    await saveWorkspace(p, [asset]);
    const json = await projectFile(p, [asset]).text();
    const missing = parseProjectFile(json, []);
    const linked = parseProjectFile(json, [asset]);
    let rejected = false;
    try {
      parseProjectFile('{"format":"videdit-project","version":1}', []);
    } catch {
      rejected = true;
    }
    return { size: asset.file.size, missing: missing.missing, linked: linked.missing, rejected };
  }, fixture('colors.mp4'));
  await page.reload();
  const restored = await page.evaluate(async () => {
    const { loadWorkspace } = await import('/src/storage.ts');
    const saved = (await loadWorkspace())!;
    return {
      name: saved.project.name,
      size: saved.assets[0].file.size,
      magic: [...new Uint8Array(await saved.assets[0].file.slice(4, 8).arrayBuffer())],
    };
  });
  expect(stored).toMatchObject({ missing: 1, linked: 0, rejected: true });
  expect(restored.name).toBe('Persistence test');
  expect(restored.size).toBe(stored.size);
  expect(String.fromCharCode(...restored.magic)).toBe('ftyp');
});

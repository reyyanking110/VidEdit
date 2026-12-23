import { expect, test } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const data = (name: string) => readFileSync(`tests/fixtures/${name}`).toString('base64');

test('real MP4 + WAV + image: probe, trim, speed, reorder, composite, audio and native WebM render', async ({
  page,
}) => {
  await page.goto('/');
  await page.waitForFunction(() =>
    document
      .querySelector('[aria-label="Project menu"]')
      ?.textContent?.includes('All changes saved'),
  );
  const requests: { method: string; url: string }[] = [];
  page.on('request', (req) => requests.push({ method: req.method(), url: req.url() }));
  const result = await page.evaluate(
    async (files) => {
      const { probeMedia, detectCapabilities } = await import('/src/engine/media.ts');
      const { emptyProject, makeClip } = await import('/src/engine/model.ts');
      const { renderProject, removeExportFile } = await import('/src/engine/render.ts');
      const { openMedia } = await import('/src/engine/media.ts');
      const { CanvasSink, AudioSampleSink } = await import('/tests/engine-api.ts');
      const file = (name: string, base64: string, type: string) =>
        new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name, { type });
      const video = await probeMedia(file('colors.mp4', files.video, 'video/mp4'));
      const audio = await probeMedia(file('tone.wav', files.audio, 'audio/wav'));
      const image = await probeMedia(file('still.jpg', files.image, 'image/jpeg'));
      const caps = await detectCapabilities();
      const p = emptyProject();
      // 0-.5s blue (2x speed), .5-1.5s red, 1.5-2s image.
      p.clips = [
        { ...makeClip(video), in: 2, out: 3, speed: 2, volume: 0.4 },
        { ...makeClip(video), in: 0, out: 1, volume: 0.4 },
        { ...makeClip(image), out: 0.5 },
      ];
      p.music = {
        id: 'music',
        name: audio.name,
        assetId: audio.id,
        start: 0,
        in: 0,
        out: 2,
        volume: 0.3,
        fadeIn: 0,
        fadeOut: 0,
      };
      p.texts = [
        {
          id: 'title',
          text: 'LOCAL',
          start: 0,
          end: 2,
          x: 0.5,
          y: 0.5,
          size: 0.1,
          color: '#ffffff',
          style: 'title',
        },
      ];
      const updates: number[] = [];
      const rendered = await renderProject(
        p,
        [video, audio, image],
        { format: 'webm', height: 360, fps: 24, quality: 'standard', includeAudio: true },
        new AbortController().signal,
        (v) => updates.push(v.progress),
      );
      const input = openMedia(rendered.file);
      const track = (await input.getPrimaryVideoTrack())!;
      const sink = new CanvasSink(track, { width: 640, height: 360, fit: 'contain', poolSize: 1 });
      const pixels: number[][] = [];
      for (const time of [0.2, 0.8, 1.8]) {
        const frame = (await sink.getCanvas(time))!;
        const ctx = (frame.canvas as HTMLCanvasElement).getContext('2d')!;
        pixels.push([...ctx.getImageData(30, 30, 1, 1).data]);
      }
      const frame = (await sink.getCanvas(0.2))!;
      const ctx = (frame.canvas as HTMLCanvasElement).getContext('2d')!;
      const textPixels = [...ctx.getImageData(250, 150, 140, 60).data].filter(
        (v, i, arr) => i % 4 === 0 && v > 210 && arr[i + 1] > 210 && arr[i + 2] > 210,
      ).length;
      const at = (await input.getPrimaryAudioTrack())!;
      let energy = 0,
        audioSamples = 0;
      for await (const sample of new AudioSampleSink(at).samples()) {
        const values = new Float32Array(sample.numberOfFrames);
        sample.copyTo(values, { format: 'f32-planar', planeIndex: 0 });
        for (const value of values) energy += value * value;
        audioSamples += sample.numberOfFrames;
        sample.close();
      }
      const outputDuration = await input.computeDuration();
      input.dispose();
      const buffer = new Uint8Array(await rendered.file.arrayBuffer());
      // Small fixtures only; this conversion is test evidence, not the production export path.
      let binary = '';
      for (const byte of buffer) binary += String.fromCharCode(byte);
      await removeExportFile(rendered.storageKey);
      return {
        caps,
        source: { duration: video.duration, hasAudio: video.hasAudio, width: video.width },
        output: {
          size: rendered.file.size,
          duration: outputDuration,
          frames: rendered.frames,
          streamed: rendered.streamed,
          pixels,
          textPixels,
          audioSamples,
          rms: Math.sqrt(energy / audioSamples),
        },
        progress: updates,
        base64: btoa(binary),
      };
    },
    { video: data('colors.mp4'), audio: data('tone.wav'), image: data('still.jpg') },
  );
  expect(result.source).toMatchObject({ duration: 3, width: 640, hasAudio: true });
  expect(result.caps.webCodecs).toBe(true);
  expect(result.caps.webm).toBe(true);
  expect(result.output.duration).toBeCloseTo(2, 1);
  expect(result.output.frames).toBe(48);
  expect(result.output.streamed).toBe(true);
  expect(result.output.size).toBeGreaterThan(5000);
  expect(result.output.pixels[0][2]).toBeGreaterThan(200);
  expect(result.output.pixels[0][0]).toBeLessThan(40);
  expect(result.output.pixels[1][0]).toBeGreaterThan(200);
  expect(result.output.pixels[1][1]).toBeLessThan(40);
  expect(result.output.pixels[2][0]).toBeGreaterThan(200);
  expect(result.output.pixels[2][1]).toBeGreaterThan(130);
  expect(result.output.textPixels).toBeGreaterThan(200);
  expect(result.output.rms).toBeGreaterThan(0.02);
  expect(result.progress.at(-1)).toBe(1);
  expect(requests.filter((req) => !['GET', 'HEAD'].includes(req.method))).toEqual([]);
  mkdirSync('artifacts', { recursive: true });
  writeFileSync('artifacts/engine-render.webm', Buffer.from(result.base64, 'base64'));
  const { base64: _, ...evidence } = result;
  writeFileSync(
    'artifacts/engine-evidence.json',
    JSON.stringify({ ...evidence, requests }, null, 2),
  );
});

test('independent Big Buck Bunny MP4 decodes and exports; invalid media is rejected', async ({
  page,
}) => {
  await page.goto('/');
  await page.waitForFunction(() =>
    document
      .querySelector('[aria-label="Project menu"]')
      ?.textContent?.includes('All changes saved'),
  );
  const result = await page.evaluate(async (fixture) => {
    const { probeMedia } = await import('/src/engine/media.ts');
    const { emptyProject, makeClip } = await import('/src/engine/model.ts');
    const { renderProject, removeExportFile } = await import('/src/engine/render.ts');
    const file = new File(
      [Uint8Array.from(atob(fixture), (c) => c.charCodeAt(0))],
      'big-buck-bunny.mp4',
      { type: 'video/mp4' },
    );
    const asset = await probeMedia(file);
    const p = emptyProject();
    p.clips = [{ ...makeClip(asset), in: 5, out: 5.5 }];
    const result = await renderProject(
      p,
      [asset],
      { format: 'webm', height: 360, fps: 24, quality: 'standard', includeAudio: true },
      new AbortController().signal,
    );
    let invalid = '';
    try {
      await probeMedia(new File(['not a video'], 'invalid.mp4'));
    } catch (e) {
      invalid = (e as Error).message;
    }
    await removeExportFile(result.storageKey);
    return {
      size: result.file.size,
      frames: result.frames,
      sourceDuration: asset.duration,
      invalid,
    };
  }, data('big-buck-bunny.mp4'));
  expect(result.sourceDuration).toBeGreaterThan(30);
  expect(result.frames).toBe(12);
  expect(result.size).toBeGreaterThan(1000);
  expect(result.invalid).toMatch(/Could not import/);
});

test('module worker export can be cancelled and successfully restarted', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() =>
    document
      .querySelector('[aria-label="Project menu"]')
      ?.textContent?.includes('All changes saved'),
  );
  const result = await page.evaluate(async (video) => {
    const { probeMedia } = await import('/src/engine/media.ts');
    const { emptyProject, makeClip } = await import('/src/engine/model.ts');
    const { startExport } = await import('/src/engine/export-client.ts');
    const { removeExportFile } = await import('/src/engine/render.ts');
    const asset = await probeMedia(
      new File([Uint8Array.from(atob(video), (c) => c.charCodeAt(0))], 'colors.mp4', {
        type: 'video/mp4',
      }),
    );
    const p = emptyProject();
    p.clips = [makeClip(asset), makeClip(asset), makeClip(asset), makeClip(asset)];
    const settings = {
      format: 'webm',
      height: 360,
      fps: 24,
      quality: 'standard',
      includeAudio: true,
    } as const;
    const run = startExport(p, [asset], settings, (v) => {
      if (v.progress > 0.02) run.cancel();
    });
    let cancelled = false;
    try {
      await run.result;
    } catch (error) {
      cancelled = (error as Error).name === 'AbortError';
    }
    p.clips = [{ ...makeClip(asset), out: 0.5 }];
    const restarted = await startExport(p, [asset], settings, () => {}).result;
    await removeExportFile(restarted.storageKey);
    return { cancelled, size: restarted.file.size, streamed: restarted.streamed };
  }, data('colors.mp4'));
  expect(result.cancelled).toBe(true);
  expect(result.size).toBeGreaterThan(1000);
  expect(result.streamed).toBe(true);
});

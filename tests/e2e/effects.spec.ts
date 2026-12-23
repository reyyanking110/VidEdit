import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const fixture = (name: string) => readFileSync(`tests/fixtures/${name}`).toString('base64');

test('actual rendered pixels and PCM verify rotate/mirror/fit, monochrome, linked fades, mute and speed pitch', async ({
  page,
}) => {
  await page.goto('/');
  await page.waitForFunction(() =>
    document
      .querySelector('[aria-label="Project menu"]')
      ?.textContent?.includes('All changes saved'),
  );
  const result = await page.evaluate(async (video) => {
    const { probeMedia, openMedia } = await import('/src/engine/media.ts');
    const { emptyProject, makeClip } = await import('/src/engine/model.ts');
    const { renderProject, removeExportFile } = await import('/src/engine/render.ts');
    const { CanvasSink, AudioSampleSink } = await import('/tests/engine-api.ts');
    const asset = await probeMedia(
      new File([Uint8Array.from(atob(video), (c) => c.charCodeAt(0))], 'quadrants.mp4', {
        type: 'video/mp4',
      }),
    );
    const p = emptyProject();
    p.clips = [
      { ...makeClip(asset), out: 0.5, rotation: 90, flip: true, fit: 'contain', volume: 0 },
      { ...makeClip(asset), out: 0.5, filter: 'mono', brightness: 50, volume: 0 },
      { ...makeClip(asset), out: 1, fadeIn: 0.5, fadeOut: 0.5, volume: 0.5 },
      { ...makeClip(asset), out: 1, muted: true },
      { ...makeClip(asset), out: 1, speed: 2 },
    ];
    const output = await renderProject(
      p,
      [asset],
      { format: 'webm', height: 360, fps: 24, quality: 'standard', includeAudio: true },
      new AbortController().signal,
    );
    const input = openMedia(output.file);
    const track = (await input.getPrimaryVideoTrack())!;
    const sink = new CanvasSink(track, { width: 640, height: 360, fit: 'contain', poolSize: 1 });
    const at = async (time: number, x: number, y: number) => {
      const frame = (await sink.getCanvas(time))!;
      return [
        ...(frame.canvas.getContext('2d') as CanvasRenderingContext2D).getImageData(x, y, 1, 1)
          .data,
      ].slice(0, 3);
    };
    const transform = [];
    for (const [x, y] of [
      [240, 50],
      [400, 50],
      [240, 300],
      [400, 300],
      [50, 100],
    ])
      transform.push(await at(0.25, x, y));
    const mono = await at(0.75, 40, 40);
    const fade = [];
    for (const time of [1, 1.25, 1.5, 1.75]) fade.push(await at(time, 40, 40));
    const energy = [0, 0, 0],
      counts = [0, 0, 0];
    const pitch: number[] = [];
    const audio = (await input.getPrimaryAudioTrack())!;
    for await (const sample of new AudioSampleSink(audio).samples()) {
      try {
        const data = new Float32Array(sample.numberOfFrames);
        sample.copyTo(data, { format: 'f32-planar', planeIndex: 0 });
        for (let i = 0; i < data.length; i++) {
          const time = sample.timestamp + i / sample.sampleRate;
          const window =
            time >= 1.05 && time < 1.15
              ? 0
              : time >= 1.45 && time < 1.55
                ? 1
                : time >= 2.2 && time < 2.8
                  ? 2
                  : -1;
          if (window >= 0) {
            energy[window] += data[i] ** 2;
            counts[window]++;
          }
          if (time >= 3.1 && time < 3.4) pitch.push(data[i]);
        }
      } finally {
        sample.close();
      }
    }
    let crossings = 0;
    for (let i = 1; i < pitch.length; i++) if (pitch[i - 1] < 0 && pitch[i] >= 0) crossings++;
    const rms = energy.map((value, i) => Math.sqrt(value / Math.max(1, counts[i])));
    input.dispose();
    await removeExportFile(output.storageKey);
    return {
      transform,
      mono,
      fade,
      rms,
      frequency: crossings / (pitch.length / 48000),
      frames: output.frames,
    };
  }, fixture('quadrants.mp4'));
  const [red, blue, green, yellow, black] = result.transform;
  expect(red[0]).toBeGreaterThan(200);
  expect(red[1]).toBeLessThan(40);
  expect(blue[2]).toBeGreaterThan(200);
  expect(blue[0]).toBeLessThan(40);
  expect(green[1]).toBeGreaterThan(200);
  expect(green[2]).toBeLessThan(40);
  expect(yellow[0]).toBeGreaterThan(200);
  expect(yellow[1]).toBeGreaterThan(200);
  expect(Math.max(...black)).toBeLessThan(12);
  expect(Math.max(...result.mono) - Math.min(...result.mono)).toBeLessThan(7);
  expect(result.mono[0]).toBeLessThan(80);
  expect(result.fade[0][0]).toBeLessThan(12);
  expect(result.fade[1][0]).toBeGreaterThan(85);
  expect(result.fade[1][0]).toBeLessThan(170);
  expect(result.fade[2][0]).toBeGreaterThan(220);
  expect(result.fade[3][0]).toBeGreaterThan(85);
  expect(result.fade[3][0]).toBeLessThan(170);
  expect(result.rms[1]).toBeGreaterThan(result.rms[0] * 3);
  expect(result.rms[2]).toBeLessThan(0.001);
  expect(result.frequency).toBeGreaterThan(855);
  expect(result.frequency).toBeLessThan(905);
  expect(result.frames).toBe(84);
});

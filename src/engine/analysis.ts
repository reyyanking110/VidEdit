import { CanvasSink } from 'mediabunny';
import { openMedia } from './media';
import { uid } from './model';
import type { MediaAsset, Project } from './types';

/** Histogram hard-cut detector. This is an explainable local heuristic, not an AI model. */
export async function detectScenes(
  asset: MediaAsset,
  signal: AbortSignal,
  onProgress: (progress: number) => void = () => {},
) {
  if (asset.kind !== 'video') throw new Error('Select a video clip to detect scene changes.');
  const input = openMedia(asset.file);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('No readable video track.');
    const sink = new CanvasSink(track, { width: 64, height: 36, fit: 'cover', poolSize: 2 });
    const end = Math.min(asset.duration, 120);
    const times = Array.from({ length: Math.ceil(end / 0.25) }, (_, i) =>
      Math.max(asset.videoStart, i * 0.25),
    );
    let previous: Float32Array | null = null;
    const cuts: number[] = [];
    let index = 0;
    for await (const frame of sink.canvasesAtTimestamps(times)) {
      if (signal.aborted) throw new DOMException('Analysis cancelled.', 'AbortError');
      if (!frame) {
        index++;
        continue;
      }
      const context = frame.canvas.getContext('2d') as
        | CanvasRenderingContext2D
        | OffscreenCanvasRenderingContext2D;
      const pixels = context.getImageData(0, 0, 64, 36).data;
      const histogram = new Float32Array(48);
      for (let pixel = 0; pixel < pixels.length; pixel += 4) {
        for (let channel = 0; channel < 3; channel++)
          histogram[channel * 16 + (pixels[pixel + channel] >> 4)] += 1 / (64 * 36 * 3);
      }
      if (previous) {
        let difference = 0;
        for (let bin = 0; bin < 48; bin++) difference += Math.abs(histogram[bin] - previous[bin]);
        const time = times[index];
        if (difference > 0.55 && time - (cuts.at(-1) ?? 0) >= 0.5 && time < end - 0.15)
          cuts.push(time);
      }
      previous = histogram;
      index++;
      onProgress(index / times.length);
      if (index % 8 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return { cuts, analyzedDuration: end, truncated: asset.duration > end, interval: 0.25 };
  } finally {
    input.dispose();
  }
}
export function applySceneCuts(project: Project, clipId: string, sourceCuts: number[]): Project {
  const clip = project.clips.find((c) => c.id === clipId);
  if (!clip) return project;
  const cuts = [...new Set(sourceCuts)]
    .filter(
      (time) =>
        Number.isFinite(time) &&
        time - clip.in >= 0.1 * clip.speed &&
        clip.out - time >= 0.1 * clip.speed,
    )
    .sort((a, b) => a - b);
  if (!cuts.length) return project;
  const boundaries = [clip.in, ...cuts, clip.out];
  return {
    ...project,
    clips: project.clips.flatMap((c) =>
      c.id !== clipId
        ? [c]
        : boundaries.slice(0, -1).map((start, index) => ({
            ...clip,
            id: index === 0 ? clip.id : uid(),
            in: start,
            out: boundaries[index + 1],
            fadeIn: index === 0 ? clip.fadeIn : 0,
            fadeOut: index === boundaries.length - 2 ? clip.fadeOut : 0,
          })),
    ),
  };
}

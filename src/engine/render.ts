import {
  AudioSample,
  AudioSampleSource,
  BufferTarget,
  VideoSampleSink,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  StreamTarget,
  WebMOutputFormat,
  canEncodeAudio,
  canEncodeVideo,
  type Input,
  type Target,
  type VideoSample,
} from 'mediabunny';
import { AudioMixer } from './audio';
import { compositeFrame, loadRenderFont } from './compositor';
import { duration, outputDimensions, segments, validateProject } from './model';
import { detectCapabilities, openMedia } from './media';
import type {
  ExportProgress,
  ExportResult,
  ExportSettings,
  MediaAsset,
  Project,
  Segment,
} from './types';

export function exportBitrate(settings: ExportSettings) {
  return Math.round(
    (settings.height / 720) ** 2 * (settings.quality === 'high' ? 6_000_000 : 3_000_000),
  );
}
export function estimateExportBytes(project: Project, settings: ExportSettings) {
  return Math.ceil(
    ((duration(project) * (exportBitrate(settings) + (settings.includeAudio ? 128_000 : 0))) / 8) *
      1.12,
  );
}
const throwIfAborted = (signal: AbortSignal) => {
  if (signal.aborted) throw new DOMException('Export cancelled.', 'AbortError');
};
export async function removeExportFile(key?: string) {
  if (!key || !/^videdit-render-\d+-[a-z0-9-]+$/.test(key)) return;
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(key);
  } catch {
    /* Already removed or storage unavailable. */
  }
}
export async function cleanOldExports() {
  if (!navigator.storage?.getDirectory) return;
  try {
    const root = await navigator.storage.getDirectory();
    const iterable = root as FileSystemDirectoryHandle & { keys(): AsyncIterableIterator<string> };
    for await (const key of iterable.keys()) {
      const match = key.match(/^videdit-render-(\d+)-[a-z0-9-]+$/);
      if (match && Date.now() - Number(match[1]) > 24 * 3600_000) await root.removeEntry(key);
    }
  } catch {
    /* Optional storage housekeeping. */
  }
}

/** Deterministic local renderer. All decoder, canvas, encoder and muxer work can run in a module worker. */
export async function renderProject(
  project: Project,
  assets: MediaAsset[],
  settings: ExportSettings,
  signal: AbortSignal,
  onProgress: (value: ExportProgress) => void = () => {},
  onStorage: (key: string) => void = () => {},
): Promise<ExportResult> {
  const startedAt = performance.now();
  const timings = { elapsed: 0, decode: 0, composite: 0, videoEncode: 0, audio: 0, finalize: 0 };
  validateProject(project, assets);
  const missing = assets.find(
    (asset) =>
      !asset.file?.size &&
      (project.clips.some((c) => c.assetId === asset.id) || project.music?.assetId === asset.id),
  );
  if (missing)
    throw new Error(`Relink the missing source file “${missing.name}” before exporting.`);
  if (
    ![360, 480, 720, 1080].includes(settings.height) ||
    ![24, 30].includes(settings.fps) ||
    !['mp4', 'webm'].includes(settings.format) ||
    !['standard', 'high'].includes(settings.quality)
  )
    throw new Error('Invalid export settings.');
  throwIfAborted(signal);
  const total = duration(project);
  const { width, height } = outputDimensions(project, Math.round((settings.height * 16) / 9));
  const totalFrames = Math.ceil(total * settings.fps - 0.000001);
  const progress = (phase: ExportProgress['phase'], frame: number) =>
    onProgress({ phase, progress: frame / totalFrames, frame, totalFrames });
  progress('preparing', 0);
  const caps = await detectCapabilities();
  if (!caps.webCodecs)
    throw new Error(
      'Local export needs WebCodecs. Use a current version of Chrome or Edge over HTTPS.',
    );
  const videoCodec =
    settings.format === 'mp4'
      ? 'avc'
      : caps.lowMemory && caps.vp8
        ? 'vp8'
        : caps.vp9
          ? 'vp9'
          : 'vp8';
  const audioCodec = settings.format === 'mp4' ? 'aac' : 'opus';
  if (!(await canEncodeVideo(videoCodec, { width, height, frameRate: settings.fps })))
    throw new Error(
      `This device cannot encode ${settings.format.toUpperCase()} at this resolution. Try WebM or a smaller resolution.`,
    );
  const includeAudio =
    settings.includeAudio &&
    (!!project.music?.volume ||
      project.clips.some(
        (c) => !c.muted && c.volume && assets.find((a) => a.id === c.assetId)?.hasAudio,
      ));
  if (
    includeAudio &&
    audioCodec === 'aac' &&
    !(await canEncodeAudio('aac', { sampleRate: 48000, numberOfChannels: 2 }))
  ) {
    // AAC-only, lazy-loaded local WASM fallback; no FFmpeg filesystem or remote processing.
    const { registerAacEncoder } = await import('@mediabunny/aac-encoder');
    registerAacEncoder();
  }
  if (
    includeAudio &&
    !(await canEncodeAudio(audioCodec, { sampleRate: 48000, numberOfChannels: 2 }))
  ) {
    throw new Error(
      `This browser cannot encode ${audioCodec.toUpperCase()} audio. Choose WebM, or explicitly turn audio off.`,
    );
  }
  await loadRenderFont();
  throwIfAborted(signal);
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true })!;
  const list = segments(project);
  const mixer = includeAudio ? new AudioMixer(project, assets, signal) : null;
  let storageKey: string | undefined;
  let fileHandle: FileSystemFileHandle | undefined;
  let target: Target;
  let output: Output | undefined;
  let videoInput: Input | null = null;
  let iterator: AsyncGenerator<VideoSample | null, void, unknown> | null = null;
  let bitmap: ImageBitmap | null = null;
  let active: Segment | null = null;
  let success = false;
  try {
    if (caps.opfs) {
      try {
        const estimate = await navigator.storage.estimate();
        if (
          estimate.quota &&
          estimate.quota - (estimate.usage ?? 0) < estimateExportBytes(project, settings) * 1.5
        )
          throw new Error(
            'Not enough local disk space for this export. Free device storage or lower the quality.',
          );
        const root = await navigator.storage.getDirectory();
        storageKey = `videdit-render-${Date.now()}-${crypto.randomUUID()}`;
        onStorage(storageKey);
        fileHandle = await root.getFileHandle(storageKey, { create: true });
        const writable = await fileHandle.createWritable();
        target = new StreamTarget(writable as unknown as WritableStream, {
          chunked: true,
          chunkSize: 1024 * 1024,
        });
      } catch (error) {
        await removeExportFile(storageKey);
        storageKey = undefined;
        fileHandle = undefined;
        if (error instanceof Error && /Not enough local disk/.test(error.message)) throw error;
        if (estimateExportBytes(project, settings) > (caps.lowMemory ? 48 : 128) * 1024 ** 2)
          throw new Error(
            'Local disk streaming is unavailable. Use a shorter timeline or lower resolution to stay within the safe memory limit.',
          );
        target = new BufferTarget();
      }
    } else {
      if (estimateExportBytes(project, settings) > (caps.lowMemory ? 48 : 128) * 1024 ** 2)
        throw new Error(
          'This browser has no local disk streaming. Use a shorter timeline or lower resolution.',
        );
      target = new BufferTarget();
    }
    output = new Output({
      format:
        settings.format === 'mp4'
          ? new Mp4OutputFormat({ fastStart: 'fragmented' })
          : new WebMOutputFormat(),
      target,
    });
    const videoSource = new CanvasSource(canvas, {
      codec: videoCodec,
      bitrate: exportBitrate(settings),
      keyFrameInterval: 2,
      latencyMode: 'quality',
    });
    output.addVideoTrack(videoSource, { frameRate: settings.fps });
    const audioSource = includeAudio
      ? new AudioSampleSource({ codec: audioCodec, bitrate: 128_000 })
      : null;
    if (audioSource) output.addAudioTrack(audioSource);
    output.setMetadataTags({
      title: project.name,
      comment: 'AI Video Studio · local browser render',
    });
    await output.start();
    let audioFrame = 0;
    const totalAudioFrames = Math.round(total * 48000);
    const releaseVideo = async () => {
      if (iterator) {
        await iterator.return();
        iterator = null;
      }
      videoInput?.dispose();
      videoInput = null;
      bitmap?.close();
      bitmap = null;
    };
    for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
      throwIfAborted(signal);
      const time = frameIndex / settings.fps;
      const seg =
        list.find((s) => time < s.end - 0.0000001 && time >= s.start - 0.0000001) ??
        list[list.length - 1];
      const asset = assets.find((a) => a.id === seg.clip.assetId)!;
      if (seg.clip.id !== active?.clip.id) {
        await releaseVideo();
        active = seg;
        if (asset.kind === 'image') bitmap = await createImageBitmap(asset.file);
        else {
          videoInput = openMedia(asset.file);
          const track = await videoInput.getPrimaryVideoTrack();
          if (!track) throw new Error(`The video track in “${asset.name}” is missing.`);
          const sink = new VideoSampleSink(track);
          function* timestamps() {
            for (
              let i = frameIndex;
              i < totalFrames && i / settings.fps < seg.end - 0.0000001;
              i++
            ) {
              yield Math.max(
                asset.videoStart,
                Math.min(
                  seg.clip.out - 0.000001,
                  seg.clip.in + (i / settings.fps - seg.start) * seg.clip.speed,
                ),
              );
            }
          }
          iterator = sink.samplesAtTimestamps(timestamps());
        }
      }
      let step = performance.now();
      let source: CanvasImageSource | VideoSample | null = bitmap;
      let decodedSample: VideoSample | null = null;
      let sw = bitmap?.width ?? 0,
        sh = bitmap?.height ?? 0;
      if (iterator) {
        const next = await iterator.next();
        if (next.done || !next.value)
          throw new Error(
            `Could not decode a frame of “${asset.name}” at ${time.toFixed(2)} seconds.`,
          );
        decodedSample = next.value;
        source = decodedSample;
        sw = decodedSample.displayWidth;
        sh = decodedSample.displayHeight;
      }
      timings.decode += performance.now() - step;
      step = performance.now();
      try {
        compositeFrame(context, source, sw, sh, project, seg.clip, time, time - seg.start);
      } finally {
        decodedSample?.close();
      }
      timings.composite += performance.now() - step;
      step = performance.now();
      await videoSource.add(time, Math.min(1 / settings.fps, total - time));
      timings.videoEncode += performance.now() - step;
      step = performance.now();
      if (audioSource && mixer) {
        const until = Math.min(
          totalAudioFrames,
          Math.round(Math.min(total, time + 1 / settings.fps) * 48000),
        );
        while (audioFrame < until) {
          throwIfAborted(signal);
          const count = Math.min(4096, until - audioFrame);
          const data = await mixer.render(audioFrame, count);
          const sample = new AudioSample({
            data,
            format: 'f32-planar',
            numberOfChannels: 2,
            sampleRate: 48000,
            timestamp: audioFrame / 48000,
          });
          try {
            await audioSource.add(sample);
          } finally {
            sample.close();
          }
          audioFrame += count;
        }
      }
      timings.audio += performance.now() - step;
      if (frameIndex % 4 === 0 || frameIndex === totalFrames - 1) {
        progress('rendering', frameIndex + 1);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    videoSource.close();
    audioSource?.close();
    throwIfAborted(signal);
    progress('finalizing', totalFrames);
    const finalizingAt = performance.now();
    await output.finalize();
    timings.finalize = performance.now() - finalizingAt;
    throwIfAborted(signal);
    const name = `${
      project.name
        .replace(/[^a-zA-Z0-9 _-]/g, '')
        .trim()
        .slice(0, 80) || 'My video'
    }.${settings.format}`;
    const type = settings.format === 'mp4' ? 'video/mp4' : 'video/webm';
    const data = fileHandle ? await fileHandle.getFile() : (target as BufferTarget).buffer!;
    const file = new File([data], name, { type });
    if (file.size < 100)
      throw new Error('The encoder produced an empty video. Try a different format.');
    success = true;
    timings.elapsed = performance.now() - startedAt;
    return {
      file,
      width,
      height,
      duration: total,
      frames: totalFrames,
      storageKey,
      streamed: !!storageKey,
      timings,
    };
  } finally {
    if (!success && output && output.state !== 'finalized') await output.cancel().catch(() => {});
    if (iterator) await iterator.return().catch(() => {});
    videoInput?.dispose();
    bitmap?.close();
    await mixer?.close();
    canvas.width = 1;
    canvas.height = 1;
    if (!success) await removeExportFile(storageKey);
  }
}

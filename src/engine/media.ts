import {
  ALL_FORMATS,
  AudioSampleSink,
  BlobSource,
  CanvasSink,
  Input,
  canEncodeAudio,
  canEncodeVideo,
} from 'mediabunny';
import { uid } from './model';
import type { Capabilities, MediaAsset } from './types';

export const openMedia = (file: Blob) =>
  new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(file, { maxCacheSize: 2 * 1024 * 1024 }),
  });
export async function probeMedia(file: File, id: string = uid()): Promise<MediaAsset> {
  if (!file.size) throw new Error(`“${file.name}” is empty.`);
  if (file.size > 4 * 1024 ** 3) throw new Error('Use individual source files under 4 GB.');
  if (file.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(file.name)) {
    if (file.size > 24 * 1024 ** 2) throw new Error('Use images smaller than 24 MB.');
    const signature = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const jpeg = signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff;
    const png = signature[0] === 0x89 && String.fromCharCode(...signature.slice(1, 4)) === 'PNG';
    const webp =
      String.fromCharCode(...signature.slice(0, 4)) === 'RIFF' &&
      String.fromCharCode(...signature.slice(8, 12)) === 'WEBP';
    if (!jpeg && !png && !webp)
      throw new Error('Only JPEG, PNG and WebP still images are supported.');
    const bitmap = await createImageBitmap(file);
    try {
      if (bitmap.width * bitmap.height > 32_000_000)
        throw new Error('Resize images to less than 32 megapixels first.');
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 180;
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0, 320, 180);
      return {
        id,
        name: file.name,
        kind: 'image',
        file,
        duration: 4,
        width: bitmap.width,
        height: bitmap.height,
        hasAudio: false,
        audioDecodable: true,
        videoStart: 0,
        thumbnail: canvas.toDataURL('image/jpeg', 0.75),
      };
    } finally {
      bitmap.close();
    }
  }
  const input = openMedia(file);
  try {
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    if (!video && !audio) throw new Error('No supported media track found.');
    if (video && !(await video.canDecode()))
      throw new Error('This browser cannot decode this video codec. Try H.264 MP4 or VP9 WebM.');
    const mediaDuration = video ? await video.computeDuration() : await input.computeDuration();
    if (!Number.isFinite(mediaDuration) || mediaDuration <= 0 || mediaDuration > 24 * 3600)
      throw new Error('Could not read a valid media duration.');
    const width = video ? await video.getDisplayWidth() : 0;
    const height = video ? await video.getDisplayHeight() : 0;
    if (width * height > 3840 * 2160)
      throw new Error('Use footage at 4K resolution or below to protect device memory.');
    const videoStart = video ? await video.getFirstTimestamp() : 0;
    let thumbnail = '';
    if (video) {
      const sink = new CanvasSink(video, { width: 320, height: 180, fit: 'cover', poolSize: 1 });
      const frame = await sink.getCanvas(Math.max(videoStart, 0));
      if (frame && frame.canvas instanceof HTMLCanvasElement)
        thumbnail = frame.canvas.toDataURL('image/jpeg', 0.75);
    }
    const audioDecodable = audio
      ? (await audio.getNumberOfChannels()) <= 2 && (await audio.canDecode())
      : true;
    if (!video && !audioDecodable)
      throw new Error(
        'This audio format is unsupported here. Use mono or stereo WAV, AAC or Opus.',
      );
    let waveform: number[] | undefined;
    const waveformDuration = Math.min(30, mediaDuration);
    if (audio && audioDecodable) {
      try {
        waveform = Array(120).fill(0);
        for await (const sample of new AudioSampleSink(audio).samples(0, waveformDuration)) {
          try {
            const values = new Float32Array(sample.numberOfFrames);
            sample.copyTo(values, { planeIndex: 0, format: 'f32-planar' });
            for (let index = 0; index < values.length; index += 16) {
              const bin = Math.floor(
                ((sample.timestamp + index / sample.sampleRate) / waveformDuration) * 120,
              );
              if (bin >= 0 && bin < 120)
                waveform[bin] = Math.max(waveform[bin], Math.abs(values[index]));
            }
          } finally {
            sample.close();
          }
        }
      } catch {
        waveform =
          undefined; /* Waveform is optional; never replace a real export with this preview. */
      }
    }
    return {
      id,
      name: file.name,
      kind: video ? 'video' : 'audio',
      file,
      duration: mediaDuration,
      width,
      height,
      hasAudio: !!audio,
      audioDecodable,
      videoStart,
      thumbnail,
      waveform,
      waveformDuration,
    };
  } catch (error) {
    throw new Error(
      `Could not import “${file.name}”. ${error instanceof Error ? error.message : 'Unsupported or damaged file.'}`,
    );
  } finally {
    input.dispose();
  }
}

let capabilityPromise: Promise<Capabilities> | undefined;
export function detectCapabilities(): Promise<Capabilities> {
  return (capabilityPromise ??= (async () => {
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
    const webCodecs =
      typeof VideoEncoder !== 'undefined' &&
      typeof VideoDecoder !== 'undefined' &&
      typeof OffscreenCanvas !== 'undefined';
    const safe = async (fn: () => Promise<boolean>) => {
      try {
        return await fn();
      } catch {
        return false;
      }
    };
    const [avc, vp9, vp8, aac, opus] = webCodecs
      ? await Promise.all([
          safe(() => canEncodeVideo('avc', { width: 1280, height: 720 })),
          safe(() => canEncodeVideo('vp9', { width: 1280, height: 720 })),
          safe(() => canEncodeVideo('vp8', { width: 1280, height: 720 })),
          safe(() => canEncodeAudio('aac', { sampleRate: 48000, numberOfChannels: 2 })),
          safe(() => canEncodeAudio('opus', { sampleRate: 48000, numberOfChannels: 2 })),
        ])
      : [false, false, false, false, false];
    return {
      webCodecs,
      mp4: avc,
      webm: vp9 || vp8,
      vp9,
      vp8,
      aac,
      opus,
      opfs: !!navigator.storage?.getDirectory,
      memory,
      lowMemory: memory <= 4,
    };
  })());
}

export const readableSize = (size: number) =>
  size >= 1024 ** 3
    ? `${(size / 1024 ** 3).toFixed(1)} GB`
    : size >= 1024 ** 2
      ? `${(size / 1024 ** 2).toFixed(1)} MB`
      : `${Math.ceil(size / 1024)} KB`;
export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong. Please try again.';

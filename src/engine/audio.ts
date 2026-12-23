import { AudioSampleSink, type AudioSample, type Input } from 'mediabunny';
import { clamp, segments } from './model';
import { fadeGain } from './compositor';
import { openMedia } from './media';
import type { MediaAsset, Project } from './types';

interface PCM {
  planes: Float32Array[];
  time: number;
  rate: number;
  frames: number;
  end: number;
}
/** A forward-only decoder. At most one copied PCM sample is retained, never a whole soundtrack. */
class AudioCursor {
  private current: PCM | null = null;
  private finished = false;
  private constructor(
    private input: Input,
    private iterator: AsyncGenerator<AudioSample, void, unknown>,
  ) {}
  static async create(asset: MediaAsset, start: number) {
    const input = openMedia(asset.file);
    try {
      const track = await input.getPrimaryAudioTrack();
      if (track && (await track.getNumberOfChannels()) > 2)
        throw new Error(
          'This build supports mono/stereo audio. Convert surround audio to stereo, or mute that source.',
        );
      if (!track || !(await track.canDecode()))
        throw new Error(
          `Cannot decode the audio in “${asset.name}”. Mute it or choose another file.`,
        );
      return new AudioCursor(input, new AudioSampleSink(track).samples(Math.max(0, start - 0.1)));
    } catch (error) {
      input.dispose();
      throw error;
    }
  }
  async mix(
    left: Float32Array,
    right: Float32Array,
    first: number,
    last: number,
    timeAt: (index: number) => number,
    gainAt: (index: number) => number,
    signal: AbortSignal,
  ) {
    for (let i = first; i < last; i++) {
      if (signal.aborted) throw new DOMException('Export cancelled.', 'AbortError');
      const time = timeAt(i);
      while (!this.finished && (!this.current || time >= this.current.end - 0.000001)) {
        const next = await this.iterator.next();
        if (next.done) {
          this.finished = true;
          this.current = null;
          break;
        }
        const sample = next.value;
        try {
          const planes = Array.from(
            { length: Math.min(2, sample.numberOfChannels) },
            (_, channel) => {
              const data = new Float32Array(sample.numberOfFrames);
              sample.copyTo(data, { planeIndex: channel, format: 'f32-planar' });
              return data;
            },
          );
          this.current = {
            planes,
            time: sample.timestamp,
            rate: sample.sampleRate,
            frames: sample.numberOfFrames,
            end: sample.timestamp + sample.duration,
          };
        } finally {
          sample.close();
        }
      }
      const pcm = this.current;
      if (!pcm || time < pcm.time) continue;
      const position = (time - pcm.time) * pcm.rate;
      const index = Math.floor(position);
      if (index < 0 || index >= pcm.frames) continue;
      const fraction = position - index;
      const gain = gainAt(i);
      const read = (channel: number) => {
        const data = pcm.planes[Math.min(channel, pcm.planes.length - 1)];
        return (
          (data[index] * (1 - fraction) + data[Math.min(index + 1, pcm.frames - 1)] * fraction) *
          gain
        );
      };
      left[i] += read(0);
      right[i] += read(1);
    }
  }
  async close() {
    try {
      await this.iterator.return();
    } finally {
      this.input.dispose();
      this.current = null;
    }
  }
}

/** Stereo chunk mixer, shared by every export; non-unit speed deliberately changes pitch. */
export class AudioMixer {
  private cursors = new Map<string, AudioCursor>();
  constructor(
    private project: Project,
    private assets: MediaAsset[],
    private signal: AbortSignal,
  ) {}
  private async cursor(id: string, assetId: string, start: number) {
    if (!this.cursors.has(id)) {
      const asset = this.assets.find((a) => a.id === assetId);
      if (!asset) throw new Error('A soundtrack source is missing.');
      this.cursors.set(id, await AudioCursor.create(asset, start));
    }
    return this.cursors.get(id)!;
  }
  async render(startFrame: number, count: number, sampleRate = 48000) {
    const left = new Float32Array(count),
      right = new Float32Array(count);
    const start = startFrame / sampleRate,
      end = (startFrame + count) / sampleRate;
    const active = new Set<string>();
    for (const seg of segments(this.project)) {
      const { clip } = seg;
      const asset = this.assets.find((a) => a.id === clip.assetId)!;
      if (seg.start >= end || seg.end <= start || clip.muted || !clip.volume || !asset.hasAudio)
        continue;
      active.add(clip.id);
      const cursor = await this.cursor(clip.id, asset.id, clip.in);
      const first = clamp(Math.ceil((seg.start - start) * sampleRate - 0.0001), 0, count);
      const last = clamp(Math.ceil((seg.end - start) * sampleRate - 0.0001), 0, count);
      await cursor.mix(
        left,
        right,
        first,
        last,
        (i) => clip.in + (start + i / sampleRate - seg.start) * clip.speed,
        (i) =>
          clip.volume *
          fadeGain(
            start + i / sampleRate - seg.start,
            seg.end - seg.start,
            clip.fadeIn,
            clip.fadeOut,
          ),
        this.signal,
      );
    }
    const m = this.project.music;
    if (m && m.start < end && m.start + m.out - m.in > start && m.volume) {
      active.add(m.id);
      const cursor = await this.cursor(m.id, m.assetId, m.in);
      const first = clamp(Math.ceil((m.start - start) * sampleRate - 0.0001), 0, count);
      const last = clamp(
        Math.ceil((m.start + m.out - m.in - start) * sampleRate - 0.0001),
        0,
        count,
      );
      await cursor.mix(
        left,
        right,
        first,
        last,
        (i) => m.in + start + i / sampleRate - m.start,
        (i) =>
          m.volume * fadeGain(start + i / sampleRate - m.start, m.out - m.in, m.fadeIn, m.fadeOut),
        this.signal,
      );
    }
    for (const [id, cursor] of this.cursors) {
      if (!active.has(id)) {
        await cursor.close();
        this.cursors.delete(id);
      }
    }
    const data = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      data[i] = clamp(left[i], -1, 1);
      data[count + i] = clamp(right[i], -1, 1);
    }
    return data;
  }
  async close() {
    await Promise.allSettled([...this.cursors.values()].map((c) => c.close()));
    this.cursors.clear();
  }
}

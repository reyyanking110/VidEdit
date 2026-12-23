import { clamp, duration, segmentAt } from './model';
import { compositeFrame, fadeGain } from './compositor';
import type { MediaAsset, Project, Segment } from './types';

function waitFor(element: HTMLMediaElement, name: string, timeout = 12000) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('The browser could not load this media. Try a smaller H.264 MP4.'));
    }, timeout);
    const cleanup = () => {
      clearTimeout(timer);
      element.removeEventListener(name, success);
      element.removeEventListener('error', fail);
    };
    const success = () => {
      cleanup();
      resolve();
    };
    const fail = () => {
      cleanup();
      reject(new Error('This media could not be played by the browser.'));
    };
    element.addEventListener(name, success, { once: true });
    element.addEventListener('error', fail, { once: true });
  });
}
export class PreviewController {
  private video = document.createElement('video');
  private audio = document.createElement('audio');
  private urls = new Map<string, string>();
  private project: Project;
  private assets: MediaAsset[] = [];
  private image: ImageBitmap | null = null;
  private loadedId = '';
  private musicId = '';
  private time = 0;
  private playing = false;
  private muted = false;
  private raf = 0;
  private serial = 0;
  private disposed = false;
  private busy = false;
  private pending: number | null = null;
  private imageAnchor = 0;
  private projectAnchor = 0;
  private lastNotify = 0;
  private presentedCallback: number | null = null;
  constructor(
    private canvas: HTMLCanvasElement,
    project: Project,
    private onTime: (time: number) => void,
    private onPlaying: (playing: boolean) => void,
    private onError: (message: string) => void,
  ) {
    this.project = project;
    this.video.playsInline = true;
    this.video.preload = 'auto';
    this.audio.preload = 'auto';
  }
  update(project: Project, assets: MediaAsset[]) {
    this.pause();
    this.project = project;
    for (const asset of assets) {
      const previous = this.assets.find((a) => a.id === asset.id);
      if (previous && previous.file !== asset.file) {
        const oldUrl = this.urls.get(asset.id);
        if (oldUrl) URL.revokeObjectURL(oldUrl);
        this.urls.delete(asset.id);
        if (this.loadedId === asset.id) this.loadedId = '';
        if (this.musicId === asset.id) this.musicId = '';
      }
    }
    this.assets = assets;
    const ids = new Set(assets.map((a) => a.id));
    for (const [id, url] of this.urls)
      if (!ids.has(id)) {
        URL.revokeObjectURL(url);
        this.urls.delete(id);
      }
    this.seek(clamp(this.time, 0, duration(project)));
  }
  setMuted(muted: boolean) {
    this.muted = muted;
    this.video.muted = muted;
    this.audio.muted = muted;
  }
  private url(asset: MediaAsset) {
    if (!this.urls.has(asset.id)) this.urls.set(asset.id, URL.createObjectURL(asset.file));
    return this.urls.get(asset.id)!;
  }
  private cancelPresentedRedraw() {
    if (this.presentedCallback !== null) {
      this.video.cancelVideoFrameCallback(this.presentedCallback);
      this.presentedCallback = null;
    }
  }
  private redrawWhenPresented() {
    this.cancelPresentedRedraw();
    if (typeof this.video.requestVideoFrameCallback !== 'function') return;
    // loadeddata/seeked can precede the first drawable GPU frame. A paused canvas
    // has no playback loop to repair that early black/stale draw on its own.
    this.presentedCallback = this.video.requestVideoFrameCallback(() => {
      this.presentedCallback = null;
      const segment = segmentAt(this.project, this.time);
      if (!this.disposed && !this.playing && !this.busy && segment?.clip.assetId === this.loadedId)
        this.draw(segment);
    });
  }
  private async prepare(segment: Segment, time: number) {
    const asset = this.assets.find((a) => a.id === segment.clip.assetId);
    if (!asset?.file.size)
      throw new Error('This project has missing media. Relink it from the media library.');
    if (asset.id !== this.loadedId) {
      this.cancelPresentedRedraw();
      this.video.pause();
      this.image?.close();
      this.image = null;
      this.loadedId = '';
      if (asset.kind === 'image') this.image = await createImageBitmap(asset.file);
      else {
        const ready = waitFor(this.video, 'loadeddata');
        this.redrawWhenPresented();
        this.video.src = this.url(asset);
        this.video.load();
        await ready;
      }
      this.loadedId = asset.id;
    }
    if (asset.kind !== 'image') {
      const target = clamp(
        segment.clip.in + (time - segment.start) * segment.clip.speed,
        0,
        Math.max(0, asset.duration - 0.001),
      );
      if (Math.abs(this.video.currentTime - target) > 0.012) {
        const sought = waitFor(this.video, 'seeked');
        this.redrawWhenPresented();
        this.video.currentTime = target;
        await sought;
      }
      this.video.playbackRate = segment.clip.speed;
      this.video.preservesPitch = false;
    }
  }
  private draw(segment: Segment | undefined) {
    const context = this.canvas.getContext('2d', { alpha: false })!;
    const image = this.image;
    const source = image ?? (this.video.readyState >= 2 ? this.video : null);
    compositeFrame(
      context,
      source,
      image?.width ?? this.video.videoWidth,
      image?.height ?? this.video.videoHeight,
      this.project,
      segment?.clip ?? null,
      Math.min(this.time, Math.max(0, duration(this.project) - 0.0001)),
      segment ? this.time - segment.start : 0,
    );
  }
  seek(time: number) {
    this.pause();
    this.time = clamp(time, 0, duration(this.project));
    this.onTime(this.time);
    this.pending = this.time;
    void this.flushSeek();
  }
  private async flushSeek() {
    if (this.busy || this.disposed) return;
    this.busy = true;
    try {
      while (this.pending !== null && !this.disposed) {
        const target = this.pending;
        this.pending = null;
        const segment = segmentAt(this.project, target);
        if (segment) await this.prepare(segment, target);
        if (this.pending === null) this.draw(segment);
      }
    } catch (error) {
      if (!this.disposed)
        this.onError(error instanceof Error ? error.message : 'Preview could not load.');
    } finally {
      this.busy = false;
    }
  }
  async play() {
    if (this.playing || !this.project.clips.length || this.disposed) return;
    if (this.busy) {
      const serial = this.serial;
      while (this.busy && !this.disposed && this.serial === serial)
        await new Promise((resolve) => setTimeout(resolve, 25));
      if (this.disposed || this.serial !== serial) return;
    }
    if (this.time >= duration(this.project) - 0.02) this.time = 0;
    const serial = ++this.serial;
    const segment = segmentAt(this.project, this.time);
    if (!segment) return;
    try {
      await this.prepare(segment, this.time);
      if (serial !== this.serial || this.disposed) return;
      this.playing = true;
      this.onPlaying(true);
      this.projectAnchor = this.time;
      this.imageAnchor = performance.now();
      this.applyVolume(segment);
      if (!this.image) await this.video.play();
      await this.syncMusic(true);
      if (serial !== this.serial) return;
      this.tick();
    } catch (error) {
      this.pause();
      this.onError(error instanceof Error ? error.message : 'Tap play again to enable audio.');
    }
  }
  private applyVolume(segment: Segment) {
    const clip = segment.clip;
    this.video.muted = this.muted || clip.muted;
    this.video.volume = clamp(
      clip.volume *
        fadeGain(this.time - segment.start, segment.end - segment.start, clip.fadeIn, clip.fadeOut),
      0,
      1,
    );
  }
  private async syncMusic(force = false) {
    const music = this.project.music;
    if (!music || this.time < music.start || this.time >= music.start + music.out - music.in) {
      this.audio.pause();
      return;
    }
    const asset = this.assets.find((a) => a.id === music.assetId);
    if (!asset?.file.size) return;
    if (music.assetId !== this.musicId) {
      this.audio.src = this.url(asset);
      this.musicId = music.assetId;
      force = true;
    }
    const target = music.in + this.time - music.start;
    if (force || Math.abs(this.audio.currentTime - target) > 0.2) this.audio.currentTime = target;
    this.audio.muted = this.muted;
    this.audio.volume = clamp(
      music.volume *
        fadeGain(this.time - music.start, music.out - music.in, music.fadeIn, music.fadeOut),
      0,
      1,
    );
    if (this.audio.paused && this.playing) await this.audio.play();
  }
  private tick = () => {
    if (!this.playing || this.disposed) return;
    const current = segmentAt(this.project, this.time);
    if (!current) {
      this.pause();
      return;
    }
    this.time = this.image
      ? this.projectAnchor + (performance.now() - this.imageAnchor) / 1000
      : current.start + (this.video.currentTime - current.clip.in) / current.clip.speed;
    if (this.time >= current.end - 0.012 || (!this.image && this.video.ended)) {
      const nextTime = current.end;
      this.pause();
      this.time = nextTime;
      this.onTime(nextTime);
      if (nextTime < duration(this.project) - 0.001) void this.play();
      else {
        this.time = duration(this.project);
        this.draw(current);
      }
      return;
    }
    this.applyVolume(current);
    void this.syncMusic().catch(() => {});
    this.draw(current);
    if (performance.now() - this.lastNotify >= 60) {
      this.lastNotify = performance.now();
      this.onTime(this.time);
    }
    this.raf = requestAnimationFrame(this.tick);
  };
  pause() {
    ++this.serial;
    this.playing = false;
    this.video.pause();
    this.audio.pause();
    cancelAnimationFrame(this.raf);
    this.onPlaying(false);
  }
  dispose() {
    this.disposed = true;
    this.cancelPresentedRedraw();
    this.pause();
    this.video.removeAttribute('src');
    this.video.load();
    this.audio.removeAttribute('src');
    this.audio.load();
    this.image?.close();
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
  }
}

export type AssetKind = 'video' | 'audio' | 'image';
export interface MediaAsset {
  id: string;
  name: string;
  kind: AssetKind;
  file: File;
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  audioDecodable: boolean;
  videoStart: number;
  thumbnail: string;
  waveform?: number[];
  waveformDuration?: number;
}
export type Filter = 'original' | 'cinematic' | 'warm' | 'cool' | 'mono' | 'vintage';
export interface Clip {
  id: string;
  assetId: string;
  name: string;
  in: number;
  out: number;
  speed: number;
  volume: number;
  muted: boolean;
  filter: Filter;
  brightness: number;
  contrast: number;
  saturation: number;
  rotation: 0 | 90 | 180 | 270;
  flip: boolean;
  fit: 'cover' | 'contain';
  fadeIn: number;
  fadeOut: number;
}
export interface TextOverlay {
  id: string;
  text: string;
  start: number;
  end: number;
  x: number;
  y: number;
  size: number;
  color: string;
  style: 'title' | 'caption' | 'label';
}
export interface AudioLayer {
  id: string;
  assetId: string;
  name: string;
  start: number;
  in: number;
  out: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
}
export interface Project {
  version: 1;
  id: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  clips: Clip[];
  texts: TextOverlay[];
  music: AudioLayer | null;
}
export interface Segment {
  clip: Clip;
  start: number;
  end: number;
  index: number;
}
export type ExportFormat = 'mp4' | 'webm';
export interface ExportSettings {
  format: ExportFormat;
  height: 360 | 480 | 720 | 1080;
  fps: 24 | 30;
  quality: 'standard' | 'high';
  includeAudio: boolean;
}
export interface ExportProgress {
  phase: 'preparing' | 'rendering' | 'finalizing';
  progress: number;
  frame: number;
  totalFrames: number;
}
export interface ExportResult {
  file: File;
  width: number;
  height: number;
  duration: number;
  frames: number;
  storageKey?: string;
  streamed: boolean;
  timings: {
    elapsed: number;
    decode: number;
    composite: number;
    videoEncode: number;
    audio: number;
    finalize: number;
  };
}
export interface Capabilities {
  webCodecs: boolean;
  mp4: boolean;
  webm: boolean;
  vp9: boolean;
  vp8: boolean;
  aac: boolean;
  opus: boolean;
  opfs: boolean;
  memory: number;
  lowMemory: boolean;
}

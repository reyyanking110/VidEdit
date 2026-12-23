export type User = { id: string; email: string };
export type Provider = { available: boolean; reason: string; model: string; license: string };
export type Operation = {
  id: string;
  label: string;
  description: string;
  side_effects: string[];
  available: boolean;
  reason: string;
};
export type Capabilities = {
  worker_online: boolean;
  providers: Record<string, Provider>;
  operations: Operation[];
  runtime: string;
  storage: string;
  limits: { max_clips: number; max_file_bytes: number; part_bytes: number; retention_days: number };
  privacy: string;
};
export type Profile = {
  operations: Record<string, boolean>;
  mode: 'individual' | 'combined';
  aspect: 'original' | '16:9' | '9:16' | '1:1';
  resolution: 720 | 1080 | 2160;
  language: string | null;
  music_asset_id: string | null;
  music_volume: number;
  strength: 'gentle' | 'balanced';
  cuts: { asset_id: string; start: number; end: number }[];
  asset_ids: string[];
};
export type MediaInfo = {
  width: number;
  height: number;
  duration: number;
  fps: number;
  rotation: number;
  has_audio: boolean;
  video_codec: string;
  audio_codec: string | null;
};
export type Asset = {
  id: string;
  name: string;
  kind: 'video' | 'music';
  size: number;
  state: string;
  position: number;
  metadata: Partial<MediaInfo>;
  has_proxy: boolean;
  has_thumbnail: boolean;
  expires_at: string;
  error: string | null;
};
export type Diagnosis = {
  issue: string;
  start: number;
  end: number;
  confidence: number;
  confidence_kind: string;
  evidence: Record<string, unknown>;
  recommended_operation: string;
  solution: string;
  side_effects: string[];
  source: string;
};
export type Semantic = {
  status: string;
  reason?: string;
  summary?: string;
  observations?: {
    start: number;
    end: number;
    description: string;
    subjects: string[];
    activities: string[];
    important: boolean;
    confidence: number;
  }[];
};
export type Analysis = {
  id: string;
  status: string;
  coverage: {
    sample_count: number;
    interval_seconds: number;
    duration_seconds: number;
    note: string;
  };
  diagnoses: Diagnosis[];
  recommendations: string[];
  scene_changes: number[];
  understanding: Semantic;
  subjects: {
    status: string;
    observations: { timestamp: number; kind: string; confidence: number }[];
    limitations: string;
  };
  speech: { status: string; reason?: string; language?: string };
  providers: Record<string, Provider>;
};
export type Job = {
  id: string;
  kind: string;
  state: string;
  progress: number;
  phase: string;
  attempts: number;
  cancel_requested: boolean;
  error: string | null;
  created_at: string;
  steps: { key: string; state: string; progress: number }[];
  selected_operations: string[];
};
export type Output = {
  id: string;
  asset_id: string | null;
  job_id: string;
  name: string;
  size: number;
  has_preview: boolean;
  kind: string;
  expires_at: string;
  verification: {
    status: string;
    checks?: string[];
    note?: string;
    actual?: Partial<MediaInfo>;
    comparison?: {
      before: Record<string, number | unknown>;
      after: Record<string, number | unknown>;
      note: string;
    };
  };
};
export type ProjectSummary = {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  expires_at: string;
};
export type Project = ProjectSummary & {
  assets: Asset[];
  analyses: Record<string, Analysis>;
  jobs: Job[];
  outputs: Output[];
  profile: Profile;
};
export type Plan = {
  selected_operations: string[];
  assets: {
    asset_id: string;
    name: string;
    expected_duration: number;
    warnings: string[];
    keep_ranges: [number, number][];
  }[];
  export_note: string;
  duration_seconds: number;
};
export function bytes(value: number) {
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return value < 1024 ** 3
    ? `${(value / 1024 ** 2).toFixed(1)} MB`
    : `${(value / 1024 ** 3).toFixed(1)} GB`;
}
export function timestamp(value = 0) {
  const seconds = Math.max(0, Math.floor(value));
  return `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
}
export function isActive(job: Job) {
  return job.state === 'queued' || job.state === 'running';
}

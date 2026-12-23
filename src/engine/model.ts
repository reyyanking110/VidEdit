import type { Clip, MediaAsset, Project, Segment, TextOverlay } from './types';

export const uid = () => crypto.randomUUID();
export const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));
export const clipDuration = (clip: Clip) => (clip.out - clip.in) / clip.speed;
export const duration = (project: Pick<Project, 'clips'>) =>
  project.clips.reduce((sum, clip) => sum + clipDuration(clip), 0);
export const segments = (project: Pick<Project, 'clips'>): Segment[] => {
  let time = 0;
  return project.clips.map((clip, index) => {
    const start = time;
    time += clipDuration(clip);
    return { clip, start, end: time, index };
  });
};
export function segmentAt(project: Pick<Project, 'clips'>, time: number): Segment | undefined {
  const list = segments(project);
  return (
    list.find((s) => time >= s.start && time < s.end) ??
    (time >= duration(project) ? list.at(-1) : undefined)
  );
}
export const emptyProject = (): Project => ({
  version: 1,
  id: uid(),
  name: 'Untitled story',
  width: 1920,
  height: 1080,
  fps: 24,
  clips: [],
  texts: [],
  music: null,
});
export const makeClip = (asset: MediaAsset): Clip => ({
  id: uid(),
  assetId: asset.id,
  name: asset.name.replace(/\.[^.]+$/, ''),
  in: 0,
  out: asset.kind === 'image' ? 4 : asset.duration,
  speed: 1,
  volume: 1,
  muted: false,
  filter: 'original',
  brightness: 100,
  contrast: 100,
  saturation: 100,
  rotation: 0,
  flip: false,
  fit: 'cover',
  fadeIn: 0,
  fadeOut: 0,
});
export function updateClip(project: Project, id: string, patch: Partial<Clip>): Project {
  return {
    ...project,
    clips: project.clips.map((clip) =>
      clip.id !== id ? clip : { ...clip, ...patch, id: clip.id, assetId: clip.assetId },
    ),
  };
}
export function trimClip(
  project: Project,
  id: string,
  from: number,
  to: number,
  sourceDuration: number,
): Project {
  const clip = project.clips.find((c) => c.id === id);
  if (!clip || !Number.isFinite(from) || !Number.isFinite(to)) return project;
  const min = 0.1 * clip.speed;
  const end = clamp(to, min, Math.max(min, sourceDuration));
  return updateClip(project, id, { in: clamp(from, 0, end - min), out: end });
}
export function splitClip(project: Project, id: string, timelineTime: number): Project {
  const segment = segments(project).find((s) => s.clip.id === id);
  if (!segment) return project;
  const local = timelineTime - segment.start;
  const clip = segment.clip;
  if (local < 0.1 || clipDuration(clip) - local < 0.1) return project;
  const cut = clip.in + local * clip.speed;
  const clips = [...project.clips];
  clips.splice(
    segment.index,
    1,
    { ...clip, out: cut, fadeOut: 0 },
    { ...clip, id: uid(), in: cut, fadeIn: 0 },
  );
  return { ...project, clips };
}
export function moveClip(project: Project, id: string, direction: -1 | 1): Project {
  const from = project.clips.findIndex((c) => c.id === id);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= project.clips.length) return project;
  const clips = [...project.clips];
  [clips[from], clips[to]] = [clips[to], clips[from]];
  return { ...project, clips };
}
export function duplicateClip(project: Project, id: string): Project {
  const index = project.clips.findIndex((c) => c.id === id);
  if (index < 0) return project;
  const clips = [...project.clips];
  clips.splice(index + 1, 0, { ...clips[index], id: uid() });
  return { ...project, clips };
}
export function removeClip(project: Project, id: string): Project {
  return { ...project, clips: project.clips.filter((c) => c.id !== id) };
}
export function addText(
  project: Project,
  time: number,
  style: TextOverlay['style'] = 'title',
): Project {
  const total = duration(project);
  const start = clamp(time, 0, Math.max(0, total - 0.2));
  return {
    ...project,
    texts: [
      ...project.texts,
      {
        id: uid(),
        text: style === 'caption' ? 'Your caption here' : 'Your story starts here',
        start,
        end: Math.min(total, start + 3),
        x: 0.5,
        y: style === 'caption' ? 0.85 : 0.5,
        size: style === 'caption' ? 0.045 : 0.085,
        color: '#ffffff',
        style,
      },
    ],
  };
}
export function outputDimensions(project: Project, longSide: number) {
  const scale = longSide / Math.max(project.width, project.height);
  // Settings refer to the landscape equivalent height, e.g. 720p => long side 1280.
  return {
    width: Math.max(2, Math.round((project.width * scale) / 2) * 2),
    height: Math.max(2, Math.round((project.height * scale) / 2) * 2),
  };
}
export function formatTime(seconds: number, withFrames = false, fps = 24) {
  const value = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const minutes = Math.floor(value / 60)
    .toString()
    .padStart(2, '0');
  const secs = Math.floor(value % 60)
    .toString()
    .padStart(2, '0');
  return withFrames
    ? `${minutes}:${secs}:${Math.floor((value % 1) * fps)
        .toString()
        .padStart(2, '0')}`
    : `${minutes}:${secs}`;
}

export function validateProject(project: Project, assets: MediaAsset[]): void {
  if (project.version !== 1 || !Array.isArray(project.clips))
    throw new Error('This project format is not supported.');
  if (!project.clips.length) throw new Error('Add at least one video or image to the timeline.');
  if (![24, 30].includes(project.fps)) throw new Error('Unsupported project frame rate.');
  if (project.clips.length > 300 || project.texts.length > 500)
    throw new Error('This project exceeds the local editing safety limit.');
  if (![project.width, project.height].every((n) => Number.isFinite(n) && n >= 2 && n <= 4096))
    throw new Error('Invalid project dimensions.');
  const ids = new Set<string>();
  for (const clip of project.clips) {
    const asset = assets.find((a) => a.id === clip.assetId);
    if (!asset) throw new Error(`Relink the missing media for “${clip.name}” before exporting.`);
    if (asset.kind === 'audio')
      throw new Error('Audio files belong on the soundtrack, not the video track.');
    if (ids.has(clip.id)) throw new Error('Duplicate clip identifier.');
    ids.add(clip.id);
    if (
      ![
        clip.in,
        clip.out,
        clip.speed,
        clip.volume,
        clip.brightness,
        clip.contrast,
        clip.saturation,
        clip.fadeIn,
        clip.fadeOut,
      ].every(Number.isFinite) ||
      clip.in < 0 ||
      clipDuration(clip) < 0.099 ||
      clip.speed < 0.25 ||
      clip.speed > 4 ||
      clip.volume < 0 ||
      clip.volume > 1 ||
      clip.brightness < 0 ||
      clip.brightness > 200 ||
      clip.contrast < 0 ||
      clip.contrast > 200 ||
      clip.saturation < 0 ||
      clip.saturation > 200 ||
      clip.fadeIn < 0 ||
      clip.fadeOut < 0 ||
      ![0, 90, 180, 270].includes(clip.rotation) ||
      !['cover', 'contain'].includes(clip.fit) ||
      !['original', 'cinematic', 'warm', 'cool', 'mono', 'vintage'].includes(clip.filter) ||
      (asset.kind !== 'image' && clip.out > asset.duration + 0.05) ||
      clip.out > 24 * 3600
    ) {
      throw new Error(`“${clip.name}” has invalid edit settings.`);
    }
  }
  const total = duration(project);
  if (!Number.isFinite(total) || total > 3600)
    throw new Error('Keep local projects under one hour.');
  for (const text of project.texts) {
    if (
      typeof text.text !== 'string' ||
      text.text.length > 1000 ||
      ![text.start, text.end, text.x, text.y, text.size].every(Number.isFinite) ||
      text.start < 0 ||
      text.end <= text.start ||
      text.size < 0.01 ||
      text.size > 0.3 ||
      text.x < 0 ||
      text.x > 1 ||
      text.y < 0 ||
      text.y > 1 ||
      !/^#[0-9a-fA-F]{6}$/.test(text.color) ||
      !['title', 'caption', 'label'].includes(text.style)
    )
      throw new Error('Invalid text overlay.');
  }
  if (project.music) {
    const m = project.music;
    const asset = assets.find((a) => a.id === m.assetId);
    if (!asset || !asset.hasAudio) throw new Error('Relink the soundtrack before exporting.');
    if (
      ![m.start, m.in, m.out, m.volume, m.fadeIn, m.fadeOut].every(Number.isFinite) ||
      m.start < 0 ||
      m.in < 0 ||
      m.out <= m.in ||
      m.out > asset.duration + 0.05 ||
      m.volume < 0 ||
      m.volume > 1 ||
      m.fadeIn < 0 ||
      m.fadeOut < 0
    )
      throw new Error('Invalid soundtrack settings.');
  }
}

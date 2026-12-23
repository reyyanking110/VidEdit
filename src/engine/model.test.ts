import { describe, expect, it } from 'vitest';
import {
  addText,
  clipDuration,
  duplicateClip,
  duration,
  emptyProject,
  makeClip,
  moveClip,
  removeClip,
  segments,
  splitClip,
  trimClip,
  validateProject,
} from './model';
import type { MediaAsset } from './types';

const asset = {
  id: 'a',
  name: 'source.mp4',
  kind: 'video',
  duration: 10,
  hasAudio: true,
} as MediaAsset;
const project = () => ({ ...emptyProject(), clips: [makeClip(asset)] });
describe('invariant-safe timeline operations', () => {
  it('splits at source-accurate timestamps with changed playback speed', () => {
    const p = project();
    p.clips[0].in = 2;
    p.clips[0].out = 10;
    p.clips[0].speed = 2;
    const result = splitClip(p, p.clips[0].id, 1.5);
    expect(result.clips.map((c) => [c.in, c.out])).toEqual([
      [2, 5],
      [5, 10],
    ]);
    expect(duration(result)).toBe(4);
    expect(result.clips[0].id).not.toBe(result.clips[1].id);
    expect(p.clips).toHaveLength(1);
  });
  it('does not create zero-length fragments', () => {
    const p = project();
    expect(splitClip(p, p.clips[0].id, 0.02)).toBe(p);
  });
  it('clamps trims to the source and minimum playable duration', () => {
    const p = project();
    const result = trimClip(p, p.clips[0].id, -2, 80, 10);
    expect([result.clips[0].in, result.clips[0].out]).toEqual([0, 10]);
    expect(clipDuration(trimClip(p, p.clips[0].id, 8, 2, 10).clips[0])).toBeCloseTo(0.1);
    expect(trimClip(p, p.clips[0].id, NaN, 2, 10)).toBe(p);
  });
  it('duplicates, reorders and removes without mutating the source', () => {
    const p = project();
    const a = p.clips[0].id;
    const duplicated = duplicateClip(p, a);
    expect(duplicated.clips).toHaveLength(2);
    const b = duplicated.clips[1].id;
    expect(b).not.toBe(a);
    const moved = moveClip(duplicated, b, -1);
    expect(moved.clips.map((c) => c.id)).toEqual([b, a]);
    expect(removeClip(moved, a).clips.map((c) => c.id)).toEqual([b]);
    expect(p.clips).toHaveLength(1);
  });
  it('computes contiguous segments and bounded overlay duration', () => {
    const p = duplicateClip(project(), project().clips[0].id); // Unknown IDs are no-ops.
    expect(p.clips).toHaveLength(1);
    const q = duplicateClip(p, p.clips[0].id);
    expect(segments(q).map((s) => [s.start, s.end])).toEqual([
      [0, 10],
      [10, 20],
    ]);
    expect(addText(q, 19).texts[0].end).toBe(20);
  });
  it('rejects missing media, invalid effects and unsafe imports', () => {
    const p = project();
    expect(() => validateProject(p, [asset])).not.toThrow();
    expect(() => validateProject(p, [])).toThrow(/Relink/);
    p.clips[0].speed = 0;
    expect(() => validateProject(p, [asset])).toThrow(/invalid/);
    p.clips[0].speed = 1;
    p.clips[0].brightness = Infinity;
    expect(() => validateProject(p, [asset])).toThrow(/invalid/);
  });
});

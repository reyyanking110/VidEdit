import type { VideoSample } from 'mediabunny';
import fontUrl from '@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2?url';
import { clamp, clipDuration } from './model';
import type { Clip, Project } from './types';

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
let fontPromise: Promise<void> | undefined;
export function loadRenderFont() {
  return (fontPromise ??= (async () => {
    if (typeof FontFace === 'undefined' || !('fonts' in globalThis)) return;
    const font = new FontFace('Studio Sans', `url(${fontUrl})`, { weight: '100 1000' });
    await font.load();
    (globalThis as unknown as { fonts: FontFaceSet }).fonts.add(font);
  })());
}
export const FILTERS = [
  { id: 'original', name: 'Original', css: '' },
  { id: 'cinematic', name: 'Cinematic', css: 'contrast(1.14) saturate(0.78) sepia(0.12)' },
  { id: 'warm', name: 'Golden', css: 'sepia(0.28) saturate(1.2) brightness(1.04)' },
  { id: 'cool', name: 'Arctic', css: 'saturate(0.85) hue-rotate(14deg) contrast(1.05)' },
  { id: 'mono', name: 'Noir', css: 'grayscale(1) contrast(1.12)' },
  { id: 'vintage', name: 'Vintage', css: 'sepia(0.42) contrast(0.9) saturate(0.8)' },
] as const;
export function clipFilter(clip: Clip) {
  const parts: string[] = [FILTERS.find((f) => f.id === clip.filter)?.css || ''];
  if (clip.brightness !== 100) parts.push(`brightness(${clip.brightness / 100})`);
  if (clip.contrast !== 100) parts.push(`contrast(${clip.contrast / 100})`);
  if (clip.saturation !== 100) parts.push(`saturate(${clip.saturation / 100})`);
  return parts.filter(Boolean).join(' ') || 'none';
}
export function fadeGain(localTime: number, total: number, fadeIn: number, fadeOut: number) {
  return clamp(
    Math.min(fadeIn > 0 ? localTime / fadeIn : 1, fadeOut > 0 ? (total - localTime) / fadeOut : 1),
    0,
    1,
  );
}

function wrapText(ctx: Context, text: string, maxWidth: number) {
  const result: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      if (line && ctx.measureText(`${line} ${word}`).width > maxWidth) {
        result.push(line);
        line = word;
      } else line += (line ? ' ' : '') + word;
    }
    result.push(line);
  }
  return result.slice(0, 12);
}

export function compositeFrame(
  ctx: Context,
  source: CanvasImageSource | VideoSample | null,
  sourceWidth: number,
  sourceHeight: number,
  project: Project,
  clip: Clip | null,
  time: number,
  localTime: number,
) {
  const { width, height } = ctx.canvas;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  ctx.fillStyle = '#08090d';
  ctx.fillRect(0, 0, width, height);
  if (source && clip && sourceWidth > 0 && sourceHeight > 0) {
    ctx.save();
    ctx.filter = clipFilter(clip);
    ctx.globalAlpha = fadeGain(localTime, clipDuration(clip), clip.fadeIn, clip.fadeOut);
    const rotated = clip.rotation % 180 !== 0;
    const sw = rotated ? sourceHeight : sourceWidth;
    const sh = rotated ? sourceWidth : sourceHeight;
    const scale =
      clip.fit === 'cover' ? Math.max(width / sw, height / sh) : Math.min(width / sw, height / sh);
    ctx.translate(width / 2, height / 2);
    ctx.scale(clip.flip ? -1 : 1, 1);
    ctx.rotate((clip.rotation * Math.PI) / 180);
    if ('draw' in source && typeof source.draw === 'function')
      source.draw(
        ctx,
        (-sourceWidth * scale) / 2,
        (-sourceHeight * scale) / 2,
        sourceWidth * scale,
        sourceHeight * scale,
      );
    else
      ctx.drawImage(
        source as CanvasImageSource,
        (-sourceWidth * scale) / 2,
        (-sourceHeight * scale) / 2,
        sourceWidth * scale,
        sourceHeight * scale,
      );
    ctx.restore();
  }
  for (const text of project.texts) {
    if (time < text.start || time >= text.end || !text.text.trim()) continue;
    ctx.save();
    const size = text.size * height;
    ctx.font = `${text.style === 'caption' ? 600 : 700} ${size}px "Studio Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = wrapText(ctx, text.text, width * 0.88);
    const leading = size * 1.18;
    const x = text.x * width;
    const y = text.y * height - ((lines.length - 1) * leading) / 2;
    ctx.fillStyle = text.color;
    ctx.shadowColor = '#00000088';
    ctx.shadowBlur = size * 0.2;
    ctx.shadowOffsetY = size * 0.03;
    for (let i = 0; i < lines.length; i++) {
      if (text.style === 'caption' || text.style === 'label') {
        const textWidth = Math.min(ctx.measureText(lines[i]).width, width * 0.92);
        ctx.save();
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        ctx.fillStyle = '#09090ecc';
        ctx.fillRect(
          x - textWidth / 2 - size * 0.32,
          y + i * leading - leading * 0.49,
          textWidth + size * 0.64,
          leading * 0.98,
        );
        ctx.restore();
      }
      ctx.fillText(lines[i], x, y + i * leading, width * 0.92);
    }
    ctx.restore();
  }
  ctx.restore();
}

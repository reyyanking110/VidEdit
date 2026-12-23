import { clamp, uid } from './model';
import type { TextOverlay } from './types';

const stamp = (value: string) => {
  const match = value.trim().match(/^(\d{1,3}):(\d{2}):(\d{2})[,.](\d{3})$/);
  if (!match || +match[2] > 59 || +match[3] > 59)
    throw new Error(`Invalid caption timestamp: ${value}`);
  return +match[1] * 3600 + +match[2] * 60 + +match[3] + +match[4] / 1000;
};
export function parseSrt(source: string, totalDuration: number): TextOverlay[] {
  if (source.length > 1024 * 1024) throw new Error('Use an SRT file smaller than 1 MB.');
  const blocks = source
    .replace(/^\uFEFF/, '')
    .replace(/\r/g, '')
    .trim()
    .split(/\n\s*\n/);
  if (blocks.length > 500) throw new Error('Import at most 500 caption cues at a time.');
  const cues: TextOverlay[] = [];
  for (let index = 0; index < blocks.length; index++) {
    const lines = blocks[index].split('\n');
    if (/^\d+$/.test(lines[0]?.trim())) lines.shift();
    const times = lines.shift()?.split(/\s*-->\s*/);
    if (!times || times.length !== 2)
      throw new Error(`Caption ${index + 1} needs a valid SRT time range.`);
    const start = stamp(times[0]),
      rawEnd = stamp(times[1]);
    if (rawEnd <= start) throw new Error(`Caption ${index + 1} ends before it starts.`);
    const text = lines
      .join('\n')
      .replace(/<[^>]*>/g, '')
      .trim();
    if (!text || text.length > 1000) throw new Error(`Caption ${index + 1} is empty or too long.`);
    if (start >= totalDuration) continue;
    cues.push({
      id: uid(),
      text,
      start: clamp(start, 0, totalDuration),
      end: Math.min(rawEnd, totalDuration),
      x: 0.5,
      y: 0.85,
      size: 0.045,
      color: '#ffffff',
      style: 'caption',
    });
  }
  return cues;
}
const srtStamp = (time: number) => {
  const millis = Math.max(0, Math.round(time * 1000));
  return `${Math.floor(millis / 3600000)
    .toString()
    .padStart(2, '0')}:${Math.floor((millis / 60000) % 60)
    .toString()
    .padStart(2, '0')}:${Math.floor((millis / 1000) % 60)
    .toString()
    .padStart(2, '0')},${(millis % 1000).toString().padStart(3, '0')}`;
};
export function toSrt(texts: TextOverlay[]) {
  return texts
    .filter((t) => t.style === 'caption')
    .sort((a, b) => a.start - b.start)
    .map(
      (text, index) =>
        `${index + 1}\n${srtStamp(text.start)} --> ${srtStamp(text.end)}\n${text.text}\n`,
    )
    .join('\n');
}

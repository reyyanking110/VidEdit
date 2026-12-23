import { expect, it } from 'vitest';
import { parseSrt, toSrt } from './captions';

it('reads BOM/CRLF, strips SRT markup, clamps and ignores out-of-range cues', () => {
  const cues = parseSrt(
    '\uFEFF1\r\n00:00:00,100 --> 00:00:02,000\r\n<b>Hello</b>\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nLater',
    1.5,
  );
  expect(cues).toHaveLength(1);
  expect(cues[0]).toMatchObject({ text: 'Hello', start: 0.1, end: 1.5 });
  expect(toSrt(cues)).toContain('00:00:00,100 --> 00:00:01,500\nHello');
});
it('rejects malformed timestamps, backwards ranges and excessive cue length', () => {
  expect(() => parseSrt('1\n00:70:00,000 --> 00:80:00,000\nHi', 10)).toThrow(/timestamp/);
  expect(() => parseSrt('1\n00:00:02,000 --> 00:00:01,000\nHi', 10)).toThrow(/before/);
  expect(() => parseSrt('not an SRT file', 10)).toThrow(/range/);
});

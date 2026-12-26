import { unzlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { asJpeg, paper } from '../fixtures/scans.ts';
import { jpegCoarseness, jpxColours, usualCoarseness } from '../src/engine/jpeg.ts';
import type { Pixels } from '../src/engine/pdfium.ts';
import { evenly, inGreys, isPlain, LADDER } from '../src/export/shrink.ts';
import { codec } from './tools.ts';

const paint = (width: number, height: number, colour: (x: number, y: number) => number[]): Pixels => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...colour(x, y), 255], (y * width + x) * 4);
  return { width, height, data };
};
const grey = (light: number) => [light, light, light];
const letters = (x: number, y: number) => (y % 12 < 8 && (x * 7 + (y >> 3) * 5) % 11 < 4 ? 0 : 255);

describe('one scale of quality', () => {
  it('is the usual one', () => {
    for (const [, quality] of LADDER) expect(Math.abs(jpegCoarseness(asJpeg(paint(16, 16, () => grey(255)), quality * 100)) / usualCoarseness(quality) - 1)).toBeLessThan(0.01);
  });
  it('holds for a browser that counts in another way', async () => {
    // Safari's engine gives 0.6 what others give 0.85.
    const other = evenly({ jpeg: (pixels, quality) => codec.jpeg(pixels, Math.min(1, quality ** 0.5)) });
    for (const [, quality] of LADDER) expect(Math.abs(jpegCoarseness(await other.jpeg(paint(16, 16, () => grey(90)), quality)) / usualCoarseness(quality) - 1), String(quality)).toBeLessThan(0.05);
  });
  it('gets coarser from step to step, and never sharper', () => {
    for (const [i, [dots, quality]] of LADDER.entries()) {
      const [before] = [LADDER[i - 1]];
      expect(!before || (dots <= before[0] && quality <= before[1] && (dots < before[0] || quality < before[1]))).toBe(true);
    }
  });
});

describe('16 greys', () => {
  it('are for plain pages only', () => {
    expect(isPlain(paint(120, 90, (x, y) => grey(letters(x, y))))).toBe(true);
    // Black made of four inks has a faint tint.
    expect(isPlain(paint(120, 90, (x, y) => (letters(x, y) ? [255, 255, 255] : [34, 30, 31])))).toBe(true);
    expect(isPlain(paint(120, 90, (x, y) => (letters(x, y) ? [255, 255, 255] : [40, 51, 150])))).toBe(false);
    expect(isPlain(paint(120, 90, (x) => grey(x * 2)))).toBe(false);
    // A small dark picture on a page of print. Too few dots move to notice that, but it would turn into bands.
    expect(isPlain(paint(120, 100, (x, y) => grey(y < 12 ? 20 + x : letters(x, y))))).toBe(false);
    expect(isPlain(paint(120, 100, (x, y) => grey(x < 14 ? 20 + y : letters(x, y))))).toBe(false);
    expect(isPlain(paper(120, 90))).toBe(false);
  });
  it('are not for shades that lie between two of them', () => {
    const on = (light: number, share: number) => isPlain(paint(120, 100, (x, y) => (y < 100 * share ? grey(light) : grey(letters(x, y)))));
    // A page on pale grey, and a table with shaded rows.
    for (const light of [247, 246, 229, 230]) expect([on(light, 1), on(light, 0.05)], String(light)).toEqual([false, false]);
    for (const light of [255, 238, 240, 251]) expect([on(light, 1), on(light, 0.05)], String(light)).toEqual([true, true]);
    // Nobody sees a dark grey line move by a few steps, but a whole page of it changes.
    expect([on(43, 1), on(43, 0.05)]).toEqual([false, true]);
  });
  it('keep black black and white white, and leave nothing in the spare half byte', () => {
    const [width, height] = [7, 5];
    const levels = Array.from({ length: width * height }, (_, i) => Math.round((i * 255) / 34));
    const rows = unzlibSync(inGreys(paint(width, height, (x, y) => grey(levels[y * width + x]!))));
    expect(rows).toHaveLength(4 * height);
    const read = levels.map((_, i) => (rows[Math.floor(i / width) * 4 + ((i % width) >> 1)]! >> (i % width % 2 ? 0 : 4)) & 15);
    expect(read).toEqual(levels.map((light) => Math.round(light / 17)));
    expect([read[0], read.at(-1)]).toEqual([0, 15]);
    for (let y = 0; y < height; y++) expect(rows[y * 4 + 3]! & 15).toBe(0);
  });
});

it('counts the colours of a JPEG 2000', () => {
  const head = (colours: number) => new Uint8Array([0, 0, 0, 12, 0xff, 0x4f, 0xff, 0x51, 0, 47, ...new Array<number>(34).fill(1), 0, colours, 7, 1, 1]);
  expect([1, 2, 3, 4].map((n) => jpxColours(head(n)))).toEqual([1, 2, 3, 4]);
  expect(jpxColours(head(3).slice(0, 44))).toBe(0);
  expect(jpxColours(new Uint8Array(100))).toBe(0);
});

import jpeg from 'jpeg-js';
import { expect, it } from 'vitest';
import { safariJpeg } from '../fixtures/safari.ts';
import { fit, fitTables } from '../src/engine/huffman.ts';

const paint = (width: number, height: number, colour: (x: number, y: number) => number[]) => {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...colour(x, y), 255], (y * width + x) * 4);
  return { width, height, data };
};
const noise = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) & 255;
const pack = (picture: ReturnType<typeof paint>, quality: number) => new Uint8Array(jpeg.encode({ ...picture, data: picture.data as Buffer }, quality).data);
const pixels = (bytes: Uint8Array) => Buffer.from(jpeg.decode(bytes, { useTArray: true }).data);

it('packs a JPEG tighter and changes no pixel', () => {
  const any = noise(7);
  const pictures = {
    page: paint(301, 203, (x, y) => (Math.floor(x / 3) % 4 && Math.floor(y / 5) % 3 ? [250, 248, 240] : [20, 20, 40])),
    grain: paint(97, 64, () => [any(), any(), any()]),
    soft: paint(64, 65, (x, y) => [x * 3, y * 3, 128]),
    plain: paint(8, 8, () => [255, 255, 255]),
    dot: paint(1, 1, () => [10, 200, 30]),
  };
  for (const [name, picture] of Object.entries(pictures)) {
    for (const quality of [5, 25, 60, 85, 100]) {
      const before = pack(picture, quality);
      const after = fitTables(before);
      expect(after.length, `${name} ${quality}`).toBeLessThan(before.length);
      expect(pixels(after).equals(pixels(before)), `${name} ${quality}`).toBe(true);
      // Its tables are its own now, so there is nothing left to gain.
      expect(fitTables(after)).toBe(after);
    }
  }
});

it('packs what Safari writes, which starts afresh for every row of blocks', () => {
  const before = safariJpeg();
  const after = fitTables(before);
  expect(after.length).toBeLessThan(before.length * 0.75);
  expect(pixels(after).equals(pixels(before))).toBe(true);
  const markers = (bytes: Uint8Array) => [...bytes].flatMap((byte, i) => (byte === 0xff && bytes[i + 1]! >= 0xd0 && bytes[i + 1]! <= 0xd7 ? [bytes[i + 1]] : []));
  expect(markers(before)).toEqual([0xd0, 0xd1]);
  expect(markers(after)).toEqual([0xd0, 0xd1]);
  // A start that comes in the wrong order, or not at all, is not something to guess about.
  const broken = before.map((byte, i) => (before[i - 1] === 0xff && byte === 0xd1 ? 0xd3 : byte));
  expect(fitTables(broken)).toBe(broken);
});

it('never makes a code that is too long, or of ones only', () => {
  // Each comes up twice as often as the one before it, which asks for a code of 29 bits.
  const uneven = new Uint32Array(257);
  for (let i = 0; i < 29; i++) uneven[i * 7] = 2 ** i;
  for (const count of [uneven, new Uint32Array(257).fill(1, 0, 256), new Uint32Array(257).fill(5, 3, 4)]) {
    const { lengths, order } = fit(count);
    expect(lengths).toHaveLength(16);
    expect([...order].sort((a, b) => a - b)).toEqual([...count.keys()].filter((i) => count[i]));
    expect(lengths.reduce((sum, n) => sum + n, 0)).toBe(order.length);
    // What all codes take of the room there is. A code of ones only would use the last of it.
    expect(lengths.reduce((sum, n, i) => sum + n * 2 ** (15 - i), 0)).toBeLessThan(2 ** 16);
    // The more often it comes up, the shorter its code.
    const long = new Map(lengths.flatMap((n, i) => Array<number>(n).fill(i + 1)).map((length, nth) => [order[nth]!, length]));
    for (const a of order) for (const b of order) if (count[a]! > count[b]!) expect(long.get(a)!).toBeLessThanOrEqual(long.get(b)!);
  }
});

it('leaves alone what it does not know', () => {
  const good = pack(paint(64, 64, (x, y) => [x * 4, y * 4, 0]), 80);
  const cut = good.slice(0, good.length - 40);
  expect(fitTables(cut)).toBe(cut);
  const progressive = good.slice();
  progressive[good.findIndex((byte, i) => byte === 0xff && good[i + 1] === 0xc0) + 1] = 0xc2;
  expect(fitTables(progressive)).toBe(progressive);
  // The file says that the picture is half as high, so half of the data is left over.
  const half = good.slice();
  half[good.findIndex((byte, i) => byte === 0xff && good[i + 1] === 0xc0) + 6] = 32;
  expect(fitTables(half)).toBe(half);
  const more = new Uint8Array([...good, 1, 2, 3]);
  expect(pixels(fitTables(more)).equals(pixels(good))).toBe(true);
  expect(fitTables(new Uint8Array([1, 2, 3]))).toHaveLength(3);
});

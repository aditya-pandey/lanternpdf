import { describe, expect, it } from 'vitest';
import { rasterOf, scaleDown, type Raster } from '../src/engine/scale.ts';

/** The slow and obvious way: every new pixel is the mean of the area it covers. */
function bySums(from: Raster, width: number, height: number): number[] {
  const out: number[] = [];
  const [stepX, stepY] = [from.width / width, from.height / height];
  const order = from.channels === 1 ? [0, 0, 0] : from.rgb ? [0, 1, 2] : [2, 1, 0];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    for (const channel of order) {
      let sum = 0;
      for (let v = 0; v < from.height; v++) for (let u = 0; u < from.width; u++) {
        const across = Math.max(0, Math.min(u + 1, (x + 1) * stepX) - Math.max(u, x * stepX));
        const down = Math.max(0, Math.min(v + 1, (y + 1) * stepY) - Math.max(v, y * stepY));
        sum += across * down * from.data[v * from.stride + u * from.channels + channel]!;
      }
      out.push(sum / (stepX * stepY));
    }
  }
  return out;
}
const noise = (length: number) => Uint8Array.from({ length }, (_, i) => (i * 7919 + (i >> 3) * 104729) % 256);

describe('making a picture smaller', () => {
  it.each([
    [1, false, 31, 23, 40, 7, 5],
    [3, false, 31, 23, 96, 30, 22],
    [4, true, 30, 20, 120, 10, 10],
    [3, false, 17, 9, 51, 1, 1],
  ] as const)('averages %i channels exactly', (channels, rgb, width, height, stride, to, down) => {
    const from: Raster = { width, height, stride, channels, rgb, data: noise(stride * height) };
    const small = scaleDown(from, to, down);
    const colours = [...small.data].filter((_, i) => i % 4 < 3);
    bySums(from, to, down).forEach((wanted, i) => expect(Math.abs(colours[i]! - wanted)).toBeLessThan(0.51));
    expect([...small.data].filter((_, i) => i % 4 === 3).every((a) => a === 255)).toBe(true);
  });

  it('changes nothing at the same size but the order of the colours', () => {
    const from: Raster = { width: 2, height: 1, stride: 8, channels: 3, rgb: false, data: Uint8Array.from([1, 2, 3, 4, 5, 6, 99, 99]) };
    expect([...scaleDown(from, 2, 1).data]).toEqual([3, 2, 1, 255, 6, 5, 4, 255]);
  });

  it('keeps black black and white white', () => {
    for (const light of [0, 255]) {
      const flat = { width: 101, height: 67, data: new Uint8ClampedArray(101 * 67 * 4).fill(light) };
      expect(new Set([...scaleDown(rasterOf(flat), 37, 29).data].filter((_, i) => i % 4 < 3))).toEqual(new Set([light]));
    }
  });
});

import { beforeAll, describe, expect, it } from 'vitest';
import { paper, scans } from '../fixtures/scans.ts';
import type { Pdfium } from '../src/engine/pdfium.ts';
import { packed, widthsOf } from './shrink.shared.ts';
import { loadEngine } from './tools.ts';

let engine: Pdfium;
beforeAll(async () => void (engine = await loadEngine()));

describe('packing a file to a size', () => {
  it('fits, and says how coarse the picture is now', async () => {
    const { finished, bytes, fits, dots, softened, problems, steps } = await packed(engine, await scans([paper(1200, 1500)], [288, 360]), 150_000);
    expect(finished.length).toBeGreaterThan(300_000);
    expect([fits, softened, problems]).toEqual([true, 1, []]);
    expect(bytes.length).toBeLessThanOrEqual(150_000);
    expect(dots).toBeLessThan(300);
    const [width] = await widthsOf(bytes);
    expect(Math.abs((width! / 288) * 72 - dots!)).toBeLessThan(1);
    // Progress never runs backwards or past its end.
    for (const [i, [done, of]] of steps.entries()) expect(done <= of && done >= (steps[i - 1]?.[0] ?? 0)).toBe(true);
  });

  const LIMITS = [140_000, 70_000, 36_000, 22_000];
  const small = () => scans([paper(540, 720)], [130, 173]);
  it.each(LIMITS)('keeps the sharpest step that fits %i bytes', async (limit) => {
    const original = await small();
    const { bytes, fits } = await packed(engine, original, limit);
    if (!fits) return;
    // The very weight of a step still leads to that step, and one byte less does not.
    const again = await packed(engine, original, bytes.length);
    expect(again.bytes.length).toBe(bytes.length);
    const less = await packed(engine, original, bytes.length - 1);
    expect(less.fits ? less.bytes.length : 0).toBeLessThan(bytes.length);
  });
  it('gets smaller with the limit', async () => {
    const original = await small();
    const sizes: number[] = [];
    for (const limit of LIMITS) {
      const { bytes, fits } = await packed(engine, original, limit);
      if (fits) sizes.push(bytes.length);
    }
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    expect(new Set(sizes).size).toBeGreaterThan(2);
  });

});

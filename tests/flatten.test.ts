import { describe, expect, it } from 'vitest';
import type { Corners } from '../src/core/recipe.ts';
import { cropped, flatten, fromSquare, mostFor, pageSize, quartersOf, quarterTurns, shapeOf, turnCrop, usable, WHOLE } from '../src/engine/flatten.ts';
import type { Pixels, Size } from '../src/engine/pdfium.ts';

const photo = { width: 3024, height: 4032 };
const whole: Corners = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

/** Where a sheet of this shape lies in a photo, taken from above with a phone that is tilted by these angles. */
export function seen(wide: number, tilt: number, lean: number, spin: number, { width, height }: Size = photo, lens = 0.75): Corners {
  const f = lens * Math.max(width, height);
  const [ct, st, cl, sl, cs, ss] = [Math.cos(tilt), Math.sin(tilt), Math.cos(lean), Math.sin(lean), Math.cos(spin), Math.sin(spin)];
  return [[-wide, -1], [wide, -1], [wide, 1], [-wide, 1]].map(([x, y]) => {
    const [a, b] = [x! * cs - y! * ss, x! * ss + y! * cs];
    const [u, v, w] = [a * cl, b * ct + a * sl * st, b * st - a * sl * ct + 2.3];
    return { x: 0.5 + ((u / w) * f) / width, y: 0.5 + ((v / w) * f) / height };
  }) as Corners;
}

describe('the shape of a sheet', () => {
  it.each([
    ['straight from above', 0, 0, 0],
    ['tilted away', 0.45, 0, 0],
    ['leaning to a side', 0, 0.5, 0],
    ['tilted, leaning and turned', 0.4, 0.3, 0.3],
    ['turned a lot', 0.35, 0.1, 0.7],
  ])('comes out right %s', (_, tilt, lean, spin) => {
    for (const wide of [210 / 297, 8.5 / 11, 85.6 / 54, 0.4]) expect(shapeOf(seen(wide, tilt, lean, spin), photo) / wide).toBeCloseTo(1, 2);
  });

  it('is worked out from another lens when the photo shows it', () => {
    expect(shapeOf(seen(0.7, 0.5, 0.4, 0.2, photo, 1.6), photo) / 0.7).toBeCloseTo(1, 1);
  });

  it('snaps to A4 and Letter, upright and lying', () => {
    const size = (wide: number) => pageSize(seen(wide, 0.3, 0.1, 0), photo, 4000).points;
    expect(size(0.72)).toEqual({ width: 595.28, height: 841.89 });
    expect(size(1 / 0.7)).toEqual({ width: 841.89, height: 595.28 });
    expect(size(0.775)).toEqual({ width: 612, height: 792 });
    const receipt = size(0.3);
    expect(receipt.height).toBe(842);
    expect(receipt.width / 842).toBeCloseTo(0.3, 2);
  });

  it('has the dots the photo has, and never more than allowed', () => {
    expect(pageSize(whole, { width: 2100, height: 2970 }, 4000).pixels).toEqual({ width: 2100, height: 2970 });
    expect(pageSize(whole, { width: 2100, height: 2970 }, 1000).pixels).toEqual({ width: 707, height: 1000 });
  });
});

describe('corners that can be used', () => {
  const moved = (n: number, x: number, y: number) => whole.map((c, i) => (i === n ? { x, y } : c)) as Corners;
  it('go round once and hold something', () => {
    expect(usable(whole, photo)).toBe(true);
    expect(usable([whole[1], whole[2], whole[3], whole[0]], photo)).toBe(true);
    expect(usable([whole[1], whole[0], whole[3], whole[2]], photo)).toBe(false);
    expect(usable([whole[0], whole[2], whole[1], whole[3]], photo)).toBe(false);
    expect(usable(moved(0, 0.6, 0.6), photo)).toBe(false);
    expect(usable(moved(0, 0.5, 0.5), photo)).toBe(false);
    expect(usable(moved(0, 0.3, 0.3), photo)).toBe(true);
    const dot = { x: 0.5, y: 0.5 };
    expect(usable([dot, dot, dot, dot], photo)).toBe(false);
  });
});

describe('laying flat', () => {
  /** A photo of a sheet with a coloured dot in each corner, and a grid in between. */
  function shot(corners: Corners, { width, height }: Size): Pixels {
    const [a, b, c, d, e, f, g, h, i] = fromSquare(corners.map(({ x, y }) => ({ x: x * width, y: y * height })) as Parameters<typeof fromSquare>[0]);
    const inverse = [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d] as const;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const [px, py] = [x + 0.5, y + 0.5];
        const w = inverse[6] * px + inverse[7] * py + inverse[8];
        const [u, v] = [(inverse[0] * px + inverse[1] * py + inverse[2]) / w, (inverse[3] * px + inverse[4] * py + inverse[5]) / w];
        data.set([...colourAt(u, v), 255], (y * width + x) * 4);
      }
    return { width, height, data };
  }
  const colourAt = (u: number, v: number): [number, number, number] => {
    if (u < 0 || v < 0 || u > 1 || v > 1) return [60, 40, 20];
    if (u < 0.1 && v < 0.1) return [255, 0, 0];
    if (u > 0.9 && v < 0.1) return [0, 255, 0];
    if (u > 0.9 && v > 0.9) return [0, 0, 255];
    if (u < 0.1 && v > 0.9) return [255, 255, 0];
    return [80 + u * 160, 80 + v * 160, 200];
  };
  const small = { width: 480, height: 640 };
  const at = ({ data, width, height }: Pixels, u: number, v: number) => [...data.subarray(...((i) => [i, i + 3] as const)((Math.floor(v * height) * width + Math.floor(u * width)) * 4))];

  it('puts every part of a slanted sheet where it belongs', () => {
    const corners = seen(210 / 297, 0.45, 0.2, 0.15, small);
    const page = flatten(shot(corners, small), corners, { width: 210, height: 297 });
    for (const [u, v] of [[0.03, 0.03], [0.97, 0.03], [0.97, 0.97], [0.03, 0.97], [0.5, 0.5], [0.3, 0.7], [0.75, 0.2]] as const) {
      const want = colourAt(u, v);
      at(page, u, v).forEach((c, n) => expect(Math.abs(c - want[n]!), `${u} ${v}`).toBeLessThan(4));
    }
  });

  it('changes nothing when the whole photo is the page', () => {
    const from = shot(whole, small);
    expect(Buffer.compare(Buffer.from(flatten(from, whole, small).data), Buffer.from(from.data))).toBe(0);
  });

  it('is white where the sheet runs out of the photo, and copes with a photo of one dot', () => {
    const out: Corners = [{ x: -0.5, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: -0.5, y: 1 }];
    const page = flatten(shot(whole, small), out, { width: 300, height: 300 });
    expect(at(page, 0.1, 0.5)).toEqual([255, 255, 255]);
    expect(at(page, 0.96, 0.03)).toEqual([0, 255, 0]);
    const dot = { width: 1, height: 1, data: new Uint8ClampedArray([9, 8, 7, 255]) };
    expect([...flatten(dot, whole, { width: 2, height: 1 }).data]).toEqual([9, 8, 7, 255, 9, 8, 7, 255]);
  });

  it('turns the page when the corners are named from another one', () => {
    const page = flatten(shot(whole, small), [whole[3], whole[0], whole[1], whole[2]], { width: 640, height: 480 });
    expect(at(page, 0.02, 0.02)).toEqual([255, 255, 0]);
    expect(at(page, 0.98, 0.02)).toEqual([255, 0, 0]);
  });

  it('is quick', () => {
    const big = { width: 3000, height: 4000, data: new Uint8ClampedArray(48_000_000) };
    const start = performance.now();
    flatten(big, seen(0.7, 0.3, 0.1, 0), { width: 2480, height: 3508 });
    console.info(`flat in ${Math.round(performance.now() - start)} ms`);
  });
});

it('a whole photo keeps its own shape, however it is turned, and is not taken for a sheet of paper', () => {
  const whole: Corners = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  const turned: Corners = [whole[3], whole[0], whole[1], whole[2]];
  for (const photo of [{ width: 4032, height: 3024 }, { width: 3024, height: 4032 }, { width: 2480, height: 3500 }]) {
    const shape = photo.width / photo.height;
    for (const [corners, want] of [[whole, shape], [turned, 1 / shape]] as const) {
      const { points, pixels } = pageSize(corners, photo, 3508);
      expect(points.width / points.height).toBeCloseTo(want, 6);
      expect(pixels.width / pixels.height).toBeCloseTo(want, 2);
    }
  }
});

it('tells how far a page was turned from where its corners lie, also when they are slanted', () => {
  const paper: Corners = [{ x: 0.2, y: 0.1 }, { x: 0.8, y: 0.25 }, { x: 0.95, y: 0.9 }, { x: 0.1, y: 0.7 }];
  for (const corners of [WHOLE, paper]) for (const n of [0, 1, 2, 3]) expect(quartersOf(quarterTurns(corners, n))).toBe(n);
  expect(quarterTurns(WHOLE, 1)).toEqual([WHOLE[3], WHOLE[0], WHOLE[1], WHOLE[2]]);
  expect(quarterTurns(quarterTurns(paper, 3), 1)).toEqual(paper);
});

describe('the part that is kept', () => {
  const page: Pixels = { width: 8, height: 4, data: Uint8ClampedArray.from({ length: 128 }, (_, i) => i >> 2) };
  const dots = ({ data }: Pixels) => [...data].filter((_, i) => i % 4 === 0);
  it('holds exactly the dots inside the frame, on a page as tall as A4', () => {
    const { page: part, points } = cropped(page, { x: 0.25, y: 0.5, width: 0.5, height: 0.5 });
    expect([part.width, part.height, dots(part)]).toEqual([4, 2, [18, 19, 20, 21, 26, 27, 28, 29]]);
    expect(points).toEqual({ width: 842, height: 421 });
  });
  it('is never less than one dot, and never reaches over the edge', () => {
    expect(dots(cropped(page, { x: 1, y: 1, width: 0, height: 0 }).page)).toEqual([31]);
    expect(cropped(page, { x: 0.9, y: 0, width: 0.5, height: 1 }).page.width).toBe(1);
  });
  it('is as sharp as the photo is there, also when the picture is very long', () => {
    const [long, crop] = [{ width: 1000, height: 10000 }, { x: 0, y: 0.4, width: 1, height: 0.1 }];
    expect(pageSize(whole, long, mostFor(crop, whole, long, 3508, 16_000_000)).pixels).toEqual(long);
    // An even smaller part of a photo that fills the canvas gets no more dots than there are.
    expect(mostFor({ x: 0, y: 0, width: 0.1, height: 0.1 }, whole, photo, 3508, 16_000_000)).toBe(4032);
    // And no page is made larger than a canvas may be.
    const { width, height } = pageSize(whole, long, mostFor(crop, whole, long, 3508, 4_000_000)).pixels;
    expect(width * height).toBeLessThan(4_010_000);
    // The part itself stays within the size of a finished page.
    expect(mostFor({ x: 0, y: 0, width: 1, height: 0.9 }, whole, photo, 3508, 16_000_000) * 0.9).toBeCloseTo(3508);
  });
  it('turns with the page, and four turns bring it back', () => {
    const part = { x: 0, y: 0, width: 0.5, height: 0.25 };
    expect(turnCrop(part, 1)).toEqual({ x: 0.75, y: 0, width: 0.25, height: 0.5 });
    expect(turnCrop(part, 4)).toEqual(part);
  });
});

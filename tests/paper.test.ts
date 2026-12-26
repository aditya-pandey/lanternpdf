import { describe, expect, it } from 'vitest';
import { overlap, shoot, type Shot, type Wish } from '../fixtures/photos.ts';
import type { Corners } from '../src/core/recipe.ts';
import { usable } from '../src/engine/flatten.ts';
import { findPaper } from '../src/engine/paper.ts';
import type { Pixels } from '../src/engine/pdfium.ts';

const whole: Corners = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

describe('the photo studio', () => {
  it('takes the same picture again', () => {
    const [a, b, c] = [shoot(5, { long: 200 }), shoot(5, { long: 200 }), shoot(6, { long: 200 })];
    expect(Buffer.compare(Buffer.from(a.photo.data), Buffer.from(b.photo.data))).toBe(0);
    expect(a.corners).toEqual(b.corners);
    expect(Buffer.compare(Buffer.from(a.photo.data), Buffer.from(c.photo.data))).not.toBe(0);
  });

  it('measures how well two sheets lie on each other', () => {
    const half: Corners = [{ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 0.5, y: 1 }, { x: 0, y: 1 }];
    const beyond: Corners = [{ x: -1, y: 0 }, { x: 0.5, y: 0 }, { x: 0.5, y: 1 }, { x: -1, y: 1 }];
    expect(overlap(whole, whole)).toBeCloseTo(1);
    expect(overlap(whole, half)).toBeCloseTo(0.5);
    expect(overlap(half, beyond)).toBeCloseTo(1);
  });
});

/** How many sheets are found in these photos, and how many the finder is sure of. */
function look(wishes: Wish[], seeds: number[]) {
  const [found, missed]: [number[], string[]] = [[], []];
  let sure = 0;
  for (const wish of wishes) {
    for (const seed of seeds) {
      // Half of what the app sends, to keep the tests quick.
      const { photo, corners, about }: Shot = shoot(seed, { long: 500, ...wish });
      const paper = findPaper(photo);
      expect(usable(paper.corners, photo), about).toBe(true);
      const hit = corners ? overlap(corners, paper.corners) : 0;
      // The worst fault of all. It must not happen once.
      expect(paper.sure && hit < 0.9, `sure but wrong, ${hit.toFixed(2)}: ${about}`).toBe(false);
      if (hit < 0.9) missed.push(about);
      found.push(hit);
      sure += +paper.sure;
    }
  }
  found.sort((a, b) => a - b);
  return { middle: found[found.length >> 1]!, right: found.filter((hit) => hit > 0.95).length, nearly: found.filter((hit) => hit > 0.9).length, sure, missed: missed.join('; ') };
}

// Taking the photos takes longer than finding the paper in them. The time limit only ends a test that hangs.
describe('made-up photos', { timeout: 120_000 }, () => {
  it('show the sheet on tables of many kinds', () => {
    const grounds = ['dark wood', 'light wood', 'grey cloth', 'dark desk', 'patterned cloth', 'tiles', 'stone'] as const;
    const { middle, right, sure, missed } = look(grounds.map((ground) => ({ ground })), [12]);
    expect(right, missed).toBeGreaterThanOrEqual(5);
    expect(sure, missed).toBeGreaterThanOrEqual(5);
    // Only sides that are placed in the full photo come this close: from the small copy it is 0.978.
    expect(middle).toBeGreaterThan(0.985);
  });

  it('mostly show white paper on a white table', () => {
    const { nearly, sure, missed } = look([{ ground: 'white table' }], [11, 12, 13, 14]);
    expect(nearly, missed).toBeGreaterThanOrEqual(3);
    expect(sure, missed).toBeGreaterThanOrEqual(1);
  });

  it('show it with things around it, a mat under it, a finger on it, a shadow across it, and a corner outside', () => {
    const { nearly, missed } = look([{ clutter: true }, { mat: true }, { hand: true }, { edge: true }, { shadow: 'hard' }, { frame: 'cut' }], [11]);
    expect(nearly, missed).toBeGreaterThanOrEqual(4);
  });

  it('leave it unsure when another sheet or a frame inside the page may be meant', () => {
    look([{ second: true }, { sheet: 'certificate', frame: 'close' }, { sheet: 'form', frame: 'close' }], [11]);
  });

  it('show the sheet, not the frame that is printed on it', () => {
    // This seed gives a certificate.
    expect(look([{ ground: 'tiles' }], [20143]).right).toBe(1);
  });

  it('leave it unsure when a coloured header may be the table, or a printed frame the sheet', () => {
    const wishes: [number, Wish][] = [
      [3117, { sheet: 'report', ground: 'patterned cloth' }],
      [1239, { frame: 'cut' }],
      [50173, { sheet: 'report', ground: 'patterned cloth', frame: 'inside', shadow: 'hard' }],
      [50220, { sheet: 'certificate', ground: 'white table', frame: 'inside', shadow: 'soft' }],
      [50292, { sheet: 'certificate', ground: 'white table', frame: 'inside', shadow: 'soft' }],
      [60220, { sheet: 'certificate', ground: 'white table', frame: 'inside', shadow: 'soft' }],
    ];
    const wrong = wishes.filter(([seed, wish]) => {
      const { photo, corners } = shoot(seed, { long: 1000, ...wish });
      const paper = findPaper(photo);
      return paper.sure && overlap(corners!, paper.corners) < 0.95;
    });
    expect(wrong.map(([seed]) => seed)).toEqual([]);
  });

  it('leave it unsure when the sheet hardly stands out', () => {
    const { right, sure } = look([{ ground: 'white table' }], [10205]);
    expect([right, sure]).toEqual([1, 0]);
  });

  it('give the whole photo, not something made up, when the table is bare', () => {
    for (const ground of ['dark wood', 'light wood', 'tiles'] as const) {
      expect(findPaper(shoot(11, { long: 500, ground, sheet: null }).photo), ground).toEqual({ corners: whole, sure: false });
    }
  });

  it('leave it unsure when there is no paper', () => {
    look([{ view: 'landscape' }, { view: 'street' }, { view: 'room' }, ...(['patterned cloth', 'white table'] as const).map((ground) => ({ ground, sheet: null }))], [11]);
    look([{ clutter: true, sheet: null }], [11, 12]);
  });
});

type Colour = [number, number, number];
const [PAPER, TABLE]: Colour[] = [[240, 238, 230], [70, 50, 40]];

/** Sheets with hard edges on a plain table. */
function plain(sheets: { corners: Corners; colour?: Colour }[], width = 480, height = 640, table = TABLE!): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const on = sheets.findLast(({ corners }) =>
        corners.every((a, n) => {
          const b = corners[(n + 1) % 4]!;
          return (b.x - a.x) * width * (y + 0.5 - a.y * height) - (b.y - a.y) * height * (x + 0.5 - a.x * width) > 0;
        }),
      );
      data.set([...(on ? (on.colour ?? PAPER!) : table), 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}
const box = (left: number, top: number, right: number, bottom: number): Corners => [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];

describe('the corners', () => {
  const near = (found: Corners, want: Corners, { width, height }: Pixels) => found.forEach((c, n) => expect(Math.hypot((c.x - want[n]!.x) * width, (c.y - want[n]!.y) * height), `corner ${n}`).toBeLessThan(1));

  it('are right to the dot in the photo as it was given', () => {
    const want: Corners = [{ x: 0.22, y: 0.15 }, { x: 0.8, y: 0.2 }, { x: 0.87, y: 0.86 }, { x: 0.13, y: 0.8 }];
    const photo = plain([{ corners: want }], 750, 1000);
    const { corners, sure } = findPaper(photo);
    expect(sure).toBe(true);
    near(corners, want, photo);
  });

  it('begin at the top left of the photo, however the sheet lies', () => {
    for (const turn of [-40, 30]) {
      const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
      const want = [[-180, -120], [180, -120], [180, 120], [-180, 120]].map(([x, y]) => ({ x: 0.5 + (x! * cos - y! * sin) / 600, y: 0.5 + (x! * sin + y! * cos) / 600 })) as Corners;
      const photo = plain([{ corners: want }], 600, 600);
      near(findPaper(photo).corners, want, photo);
    }
  });

  it('can lie outside the photo, or on its edge', () => {
    const out: Corners = [{ x: 0.2, y: -0.04 }, { x: 0.8, y: 0.1 }, { x: 0.8, y: 0.8 }, { x: 0.2, y: 0.8 }];
    const photo = plain([{ corners: out }]);
    near(findPaper(photo).corners, out, photo);
    const { corners, sure } = findPaper(plain([{ corners: box(0.2, 0.1, 1.4, 0.8) }]));
    expect(overlap(corners, box(0.2, 0.1, 1, 0.8))).toBeGreaterThan(0.98);
    expect(sure).toBe(false);
  });

  it('are those of the photo when there is nothing to see', () => {
    for (const [width, height] of [[600, 800], [1, 1], [1000, 3], [40, 40]] as const) expect(findPaper(plain([], width, height))).toEqual({ corners: whole, sure: false });
  });
});

describe('being sure', () => {
  const sheet = box(0.2, 0.15, 0.8, 0.85);
  it.each<[string, boolean, Pixels]>([
    ['a sheet', true, plain([{ corners: sheet }])],
    ['the cover of a red book', false, plain([{ corners: sheet, colour: [235, 90, 70] }])],
    ['a dark phone', false, plain([{ corners: sheet, colour: [48, 50, 56] }], 480, 640, [14, 14, 16])],
    ['something small', false, plain([{ corners: box(0.4, 0.4, 0.6, 0.6) }])],
    ['a frame that is drawn on the page', false, plain([{ corners: sheet, colour: [40, 40, 40] }, { corners: box(0.205, 0.154, 0.795, 0.846) }], 480, 640, PAPER)],
    ['two sheets beside each other', false, plain([{ corners: box(0.05, 0.2, 0.46, 0.8) }, { corners: box(0.54, 0.2, 0.95, 0.8) }])],
  ])('of %s: %s', (_, want, photo) => {
    expect(findPaper(photo).sure).toBe(want);
  });
});

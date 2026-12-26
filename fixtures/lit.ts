/** Flat pages under bad light, together with the clean page they were made from. The same every time, at any size. */
import type { Pixels } from '../src/engine/pdfium.ts';

export type Colour = readonly [number, number, number];
/** Left, top, width and height, as shares of the width of the page. */
export type Place = readonly [number, number, number, number];

export interface Light {
  /** What is left of red, green and blue at the top left and at the bottom right, 1 is all. */
  from?: Colour;
  to?: Colour;
  /** Lies to the left of the line from one point to another, both as shares of width and height. `soft` is how wide its edge is, as a share of the width. */
  shadow?: { line: readonly [number, number, number, number]; left: Colour; soft: number };
  /** Print on the other side that shines through this much, 0 to 1. */
  behind?: { page: Pixels; shines: number };
  /** Times that neighbouring dots run into each other. */
  blur?: number;
  /** How far the dots stray, in shades. */
  noise?: number;
  seed?: number;
}

export const WHITE: Colour = [255, 255, 255];
export const INK: Colour = [28, 28, 34];

/** Numbers from 0 to 1 that look random and are the same for the same seed. */
export function numbers(seed: number): () => number {
  let state = (seed * 2654435761) | 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

/** Letters as strokes on a grid four wide: capitals and stems begin at 0, small letters at 2, all stand on 6 and tails reach 8. */
const STROKES: Record<string, string> = {
  a: '02 32 43 46|44 14 05 16 36 45', b: '00 06 36 45 43 32 02', c: '42 12 03 05 16 46', d: '40 46 16 05 03 12 42', e: '04 44 43 32 12 03 05 16 46',
  f: '40 30 21 26|02 42', g: '42 12 03 05 16 46|42 47 38 08', h: '00 06|03 12 32 43 46', i: '22 26|20 20', j: '32 37 28 08|30 30', k: '00 06|42 04 46',
  l: '20 26', m: '02 06|03 12 23 26|23 32 43 46', n: '02 06|03 12 32 43 46', o: '12 32 43 45 36 16 05 03 12', p: '02 08|02 32 43 45 36 06',
  q: '42 48|42 12 03 05 16 46', r: '02 06|04 13 32 42', s: '42 12 03 14 34 45 36 06', t: '20 25 36 46|02 42', u: '02 05 16 36 45|42 46', v: '02 26 42',
  w: '02 16 23 36 42', x: '02 46|42 06', y: '02 26|42 26 18 08', z: '02 42 06 46',
  0: '10 30 41 45 36 16 05 01 10', 1: '11 20 26|16 36', 2: '01 10 30 41 42 06 46', 3: '00 40 22 32 43 45 36 06', 4: '30 04 44|30 36', 5: '40 00 02 32 43 45 36 06',
  6: '40 10 02 05 16 36 45 43 03', 7: '00 40 16', 8: '10 30 41 42 33 13 02 01 10|13 04 05 16 36 45 44 33', 9: '43 13 02 01 10 30 41 44 36 06', '.': '26 26', '-': '14 34',
};

/** An empty page. */
export function sheet(width: number, height: number, [r, g, b]: Colour = WHITE): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let at = 0; at < data.length; at += 4) {
    data[at] = r;
    data[at + 1] = g;
    data[at + 2] = b;
    data[at + 3] = 255;
  }
  return { width, height, data };
}

/** Colours a rectangle. `colour` gets the place inside it, 0 to 1, and what lies there. */
function fill({ width, height, data }: Pixels, [x, y, w, h]: Place, colour: (u: number, v: number, under: Colour) => Colour): void {
  const [left, top, right, bottom] = [x * width, y * width, (x + w) * width, (y + h) * width].map(Math.round) as [number, number, number, number];
  for (let row = Math.max(0, top); row < Math.min(height, bottom); row++)
    for (let column = Math.max(0, left); column < Math.min(width, right); column++) {
      const at = (row * width + column) * 4;
      data.set(colour((column + 0.5 - left) / (right - left), (row + 0.5 - top) / (bottom - top), [data[at]!, data[at + 1]!, data[at + 2]!]), at);
    }
}

export const bar = (page: Pixels, place: Place, colour: Colour) => fill(page, place, () => colour);
/** A marker lets what lies under it through. */
export const highlight = (page: Pixels, place: Place, colour: Colour) => fill(page, place, (_u, _v, under) => under.map((n, i) => (n * colour[i]!) / 255) as unknown as Colour);

/** A photo of hills under a sky, from nearly black to about `most`. Soft slopes, sharp ridges and fine grain, so there is something to lose. */
export function picture(page: Pixels, place: Place, most: number, seed = 1): void {
  const next = numbers(seed);
  const waves = Array.from({ length: 5 }, () => [next() * 6, 2 + next() * 9, 0.02 + next() * 0.05] as const);
  fill(page, place, (u, v) => {
    const ridge = waves.reduce((sum, [shift, times, tall]) => sum + Math.sin(u * times + shift) * tall, 0.45);
    const grain = Math.sin(u * 211 + Math.sin(v * 173) * 3) * Math.sin(v * 197 + u * 31) * 0.06;
    const sun = Math.max(0, 1 - Math.hypot(u - 0.72, (v - 0.18) * 0.8) * 5);
    const land = 0.12 + 0.5 * (v - ridge) + grain;
    const [r, g, b] = v < ridge ? [0.35 + 0.5 * v + sun, 0.3 + 0.35 * v + sun, 0.55 - 0.2 * v + sun * 0.6] : [land * 1.1, land * 1.25, land * 0.8];
    return [r! * most, g! * most, b! * most];
  });
}

/** A stroke with round ends. Dots that it covers by half are half as dark. Places are in dots. */
function stroke({ width, height, data }: Pixels, x0: number, y0: number, x1: number, y1: number, thick: number, ink: Colour): void {
  const reach = thick / 2 + 1;
  const [dx, dy] = [x1 - x0, y1 - y0];
  const long = dx * dx + dy * dy;
  for (let y = Math.max(0, Math.floor(Math.min(y0, y1) - reach)); y <= Math.min(height - 1, Math.max(y0, y1) + reach); y++)
    for (let x = Math.max(0, Math.floor(Math.min(x0, x1) - reach)); x <= Math.min(width - 1, Math.max(x0, x1) + reach); x++) {
      const [px, py] = [x + 0.5 - x0, y + 0.5 - y0];
      const along = long ? Math.min(1, Math.max(0, (px * dx + py * dy) / long)) : 0;
      const cover = Math.min(1, thick, thick / 2 + 0.5 - Math.hypot(px - along * dx, py - along * dy));
      if (cover <= 0) continue;
      const at = (y * width + x) * 4;
      // The darker of two strokes that meet stays, so a joint is not darker than a line.
      for (let n = 0; n < 3; n++) {
        const under = data[at + n]!;
        const mixed = under + (ink[n]! - under) * cover;
        data[at + n] = ink[n]! < under ? Math.min(under, mixed) : Math.max(under, mixed);
      }
    }
}

export const line = (page: Pixels, [x, y, w, h]: Place, thick: number, ink: Colour = INK) =>
  stroke(page, x * page.width, y * page.width, (x + w) * page.width, (y + h) * page.width, thick * page.width, ink);

/** Writes small letters and digits. `x`, `y` and `size`, the height of a stem, are shares of the width. Gives back where the line ends. */
export function write(page: Pixels, words: string, x: number, y: number, size: number, ink: Colour = INK, bold = 0.14): number {
  const unit = (size * page.width) / 6;
  let left = x * page.width;
  for (const letter of words) {
    for (const path of (STROKES[letter] ?? '').split('|').filter(Boolean)) {
      const spots = path.split(' ').map((spot) => [left + Number(spot[0]) * unit * 0.85, y * page.width + Number(spot[1]) * unit] as const);
      for (let i = 1; i < spots.length; i++) stroke(page, ...spots[i - 1]!, ...spots[i]!, bold * size * page.width, ink);
    }
    left += unit * 5;
  }
  return left / page.width;
}

/** A ring with a word in it. */
export function stamp(page: Pixels, x: number, y: number, size: number, ink: Colour): void {
  const spot = (i: number) => [x + Math.cos(i * 0.1309) * size, y + Math.sin(i * 0.1309) * size] as const;
  for (let i = 0; i < 48; i++) {
    const [[x0, y0], [x1, y1]] = [spot(i), spot(i + 1)];
    line(page, [x0, y0, x1 - x0, y1 - y0], size * 0.09, ink);
  }
  write(page, 'paid', x - size * 0.68, y - size * 0.25, size * 0.42, ink, 0.2);
}

const WORDS = 'the light on a table shows what lies on it and a page that was made in haste is read with care in 2026 by 14 people who sign box 37'.split(' ');

/** Lines of words from one side to the other. */
export function lines(page: Pixels, [x, y, w, h]: Place, size: number, { ink = INK, bold = 0.14, seed = 1 }: { ink?: Colour; bold?: number; seed?: number } = {}): void {
  const next = numbers(seed);
  for (let top = y; top + size * 1.4 < y + h; top += size * 2.1) {
    let left = x;
    for (;;) {
      const word = WORDS[Math.floor(next() * WORDS.length)]!;
      if (left + word.length * size * 0.84 > x + w) break;
      left = write(page, word, left, top, size, ink, bold) + size * 0.5;
    }
  }
}

/** An ordinary letter: a heading, small print over the whole page, and a table of thin lines. */
export function letter(width: number, height: number, { tint = WHITE, ink = INK, bold = 0.14, seed = 1 }: { tint?: Colour; ink?: Colour; bold?: number; seed?: number } = {}): Pixels {
  const page = sheet(width, height, tint);
  const tall = height / width;
  write(page, 'lantern pdf', 0.09, 0.08, 0.035, ink, 0.2);
  lines(page, [0.09, 0.17, 0.82, tall - 0.55], 0.0135, { ink, bold, seed });
  for (let i = 0; i < 6; i++) line(page, [0.09, tall - 0.34 + i * 0.045, 0.82, 0], 0.0012, ink);
  for (let i = 0; i < 5; i++) line(page, [0.09 + i * 0.205, tall - 0.34, 0, 0.225], 0.0012, ink);
  for (let i = 0; i < 20; i++) write(page, `${1234 + i * 37}.50`, 0.1 + (i % 4) * 0.205, tall - 0.324 + Math.floor(i / 4) * 0.045, 0.0135, ink, bold);
  return page;
}

/** How much light the shadow leaves at a place: all of it on one side of the line, `left` on the other. */
function shade({ line: [x0, y0, x1, y1], soft }: NonNullable<Light['shadow']>, width: number, height: number): (x: number, y: number) => number {
  const [ax, ay, dx, dy] = [x0 * width, y0 * height, (x1 - x0) * width, (y1 - y0) * height];
  const long = Math.hypot(dx, dy);
  const wide = Math.max(1, soft * width);
  return (x, y) => {
    const over = Math.min(1, Math.max(0, ((x - ax) * dy - (y - ay) * dx) / long / -wide + 0.5));
    return 1 - over * over * (3 - 2 * over);
  };
}

/** The page as a camera sees it under this light. The page itself stays as it is. */
export function under(page: Pixels, { from = [1, 1, 1], to = from, shadow, behind, blur = 1, noise = 2, seed = 1 }: Light): Pixels {
  const { width, height } = page;
  const seen = new Float32Array(width * height * 3);
  const dark = shadow && shade(shadow, width, height);
  for (let y = 0, at = 0, to3 = 0; y < height; y++)
    for (let x = 0; x < width; x++, at += 4, to3 += 3) {
      const far = (x / width + y / height) / 2;
      const lit = dark ? dark(x + 0.5, y + 0.5) : 1;
      const other = behind ? (y * width + (width - 1 - x)) * 4 : 0;
      for (let n = 0; n < 3; n++) {
        const through = behind ? 1 - behind.shines * (1 - behind.page.data[other + n]! / 255) : 1;
        const light = (from[n]! + (to[n]! - from[n]!) * far) * (shadow ? shadow.left[n]! + (1 - shadow.left[n]!) * lit : 1);
        seen[to3 + n] = page.data[at + n]! * light * through;
      }
    }
  for (let i = 0; i < blur; i++) soften(seen, width, height);
  const data = new Uint8ClampedArray(width * height * 4);
  const next = numbers(seed);
  for (let at = 0, to4 = 0; at < seen.length; at += 3, to4 += 4) {
    // Most of the noise of a camera is in how bright a dot is, less in its colour.
    const grey = (next() + next() + next() - 1.5) * 2 * noise;
    for (let n = 0; n < 3; n++) data[to4 + n] = seen[at + n]! + grey + (next() - 0.5) * noise;
    data[to4 + 3] = 255;
  }
  return { width, height, data };
}

/** Every dot takes a quarter from each of its two neighbours, first along the rows, then down the columns. */
function soften(seen: Float32Array, width: number, height: number): void {
  const wide = width * 3;
  const above = new Float32Array(wide);
  for (let y = 0; y < height; y++) {
    const start = y * wide;
    for (let n = 0; n < 3; n++) {
      let before = seen[start + n]!;
      for (let at = start + n; at < start + wide; at += 3) {
        const own = seen[at]!;
        seen[at] = (before + 2 * own + (at + 3 < start + wide ? seen[at + 3]! : own)) / 4;
        before = own;
      }
    }
  }
  for (let i = 0; i < wide; i++) above[i] = seen[i]!;
  for (let y = 0; y < height; y++)
    for (let i = 0, at = y * wide; i < wide; i++, at++) {
      const own = seen[at]!;
      seen[at] = (above[i]! + 2 * own + (y + 1 < height ? seen[at + wide]! : own)) / 4;
      above[i] = own;
    }
}

/** A photographed page with pieces cut out is not needed whole: a part of a page, for looking at it closely. */
export function part({ width, data }: Pixels, x: number, y: number, w: number, h: number): Pixels {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let row = 0; row < h; row++) out.set(data.subarray(((y + row) * width + x) * 4, ((y + row) * width + x + w) * 4), row * w * 4);
  return { width: w, height: h, data: out };
}

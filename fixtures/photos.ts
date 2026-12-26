/**
 * A photo studio for the tests: sheets of paper with known corners on all kinds of tables, and views without any paper.
 * Everything is drawn here, and the same seed always gives the same picture.
 */
import type { Corners } from '../src/core/recipe.ts';
import { fromSquare } from '../src/engine/flatten.ts';
import type { Pixels, Size } from '../src/engine/pdfium.ts';
import { scaleDown, rasterOf } from '../src/engine/scale.ts';

export type Sheet = 'letter' | 'form' | 'report' | 'picture' | 'certificate' | 'ruled' | 'note' | 'receipt' | 'card';
export type Ground = 'dark wood' | 'light wood' | 'grey cloth' | 'dark desk' | 'white table' | 'patterned cloth' | 'tiles' | 'stone';
export type View = 'landscape' | 'street' | 'room';

export interface Wish {
  /** The longer side of the photo. */
  long?: number;
  /** Null is a table with no paper on it. */
  sheet?: Sheet | null;
  /** A picture is laid out as the table, about as wide as two sheets. */
  ground?: Ground | Pixels;
  /** A view instead of a table. */
  view?: View;
  /** Books, a phone, pens and other sheets lie around. */
  clutter?: boolean;
  /** Another sheet peeps out from under this one. */
  second?: boolean;
  /** A mat or a board lies under the sheet and shows all around it. */
  mat?: boolean;
  /** A finger holds a corner down. */
  hand?: boolean;
  /** Where the table ends and the floor begins. */
  edge?: boolean;
  /** The shadow of somebody or something falls across. */
  shadow?: 'soft' | 'hard' | null;
  /** 'cut' runs a little out of the photo, 'close' is larger than the photo on every side. */
  frame?: 'inside' | 'cut' | 'close';
}

export interface Shot {
  photo: Pixels;
  /** Where the sheet lies. Corners can be outside the photo. */
  corners: Corners | null;
  /** What is to be seen, for messages. */
  about: string;
}

type Colour = [number, number, number];
type Spot = { x: number; y: number };
/** Gives the colour of a place into `out`. */
type Paint = (x: number, y: number, out: Colour) => void;
const put = (out: Colour, colour: Colour, tone = 1) => {
  out[0] = colour[0] * tone;
  out[1] = colour[1] * tone;
  out[2] = colour[2] * tone;
};

const SHEETS: Sheet[] = ['letter', 'form', 'report', 'picture', 'certificate', 'ruled', 'note', 'receipt', 'card'];
const GROUNDS: Ground[] = ['dark wood', 'light wood', 'grey cloth', 'dark desk', 'white table', 'patterned cloth', 'tiles', 'stone'];

function dice(seed: number) {
  let state = Math.imul(seed + 1, 0x9e3779b1) | 0;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const between = (a: number, b: number) => a + (b - a) * next();
  return { next, between, chance: (share: number) => next() < share, pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]! };
}
type Dice = ReturnType<typeof dice>;

const clamp = (x: number, low = 0, high = 1) => (x < low ? low : x > high ? high : x);
const smooth = (x: number) => {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
};

/** Clouds of noise between 0 and 1 that never repeat to the eye. */
function clouds({ next }: Dice) {
  const table = Float32Array.from({ length: 256 * 256 }, next);
  // Runs for every dot, so it makes no lists.
  const at = (x: number, y: number) => {
    const left = Math.floor(x);
    const top = Math.floor(y);
    const fx = smooth(x - left);
    const fy = smooth(y - top);
    const a = (top & 255) * 256;
    const b = ((top + 1) & 255) * 256;
    const l = left & 255;
    const r = (left + 1) & 255;
    return (table[a + l]! * (1 - fx) + table[a + r]! * fx) * (1 - fy) + (table[b + l]! * (1 - fx) + table[b + r]! * fx) * fy;
  };
  const deep = (x: number, y: number) => at(x, y) * 0.5 + at(x * 2.1 + 31, y * 2.1 + 17) * 0.3 + at(x * 4.3 + 7, y * 4.3 + 53) * 0.2;
  return { at, deep };
}
type Clouds = ReturnType<typeof clouds>;

// ---- The sheet, drawn at 200 dots per inch

/** Letters of 5 by 7 dots, one number for each row. */
const LETTERS = [
  [0, 0, 14, 1, 15, 17, 15], [0, 0, 14, 17, 31, 16, 14], [16, 16, 22, 25, 17, 17, 17], [4, 0, 12, 4, 4, 4, 14], [12, 4, 4, 4, 4, 4, 14],
  [0, 0, 22, 25, 17, 17, 17], [0, 0, 14, 17, 17, 17, 14], [0, 0, 22, 25, 16, 16, 16], [0, 0, 15, 16, 14, 1, 30], [8, 8, 28, 8, 8, 9, 6],
  [0, 0, 17, 17, 17, 19, 13], [1, 1, 13, 19, 17, 17, 15], [0, 0, 26, 21, 21, 21, 21], [0, 0, 17, 17, 17, 10, 4],
];
const DOTS_PER_MM = 200 / 25.4;
const INK: Colour = [38, 38, 44];
const GREY: Colour = [1, 1, 1];

function drawing(width: number, height: number, paper: Colour, { next, between, chance }: Dice) {
  const data = new Uint8ClampedArray(width * height * 4);
  const whole = new Uint32Array(data.buffer);
  const packed = ([r, g, b]: Colour) => (255 << 24) | (b << 16) | (g << 8) | r;
  whole.fill(packed(paper));
  const box = (x: number, y: number, w: number, h: number, colour: Colour) => {
    const [x0, x1, y0, y1] = [Math.max(0, x | 0), Math.min(width, (x + w) | 0), Math.max(0, y | 0), Math.min(height, (y + h) | 0)];
    for (let row = y0; row < y1 && x1 > x0; row++) whole.fill(packed(colour), row * width + x0, row * width + x1);
  };
  /** One line of words from `x` that ends before `x + w`. `dot` is the size of a letter's dots. */
  const words = (x: number, y: number, w: number, dot: number, colour: Colour) => {
    for (let at = x; at < x + w; at += dot * 4) {
      for (let left = 2 + Math.floor(next() * 8); left > 0 && at + dot * 5 < x + w; left--, at += dot * 6) {
        LETTERS[Math.floor(next() * LETTERS.length)]!.forEach((row, j) => {
          for (let i = 0; i < 5; i++) if ((row >> (4 - i)) & 1) box(at + i * dot, y + j * dot, dot, dot, colour);
        });
      }
    }
  };
  /** Paragraphs until `y + h`. */
  const text = (x: number, y: number, w: number, h: number, dot = 3, colour = INK) => {
    for (let line = y; line + dot * 8 < y + h; line += dot * 13) {
      if (chance(0.13)) words(x, line, w * between(0.2, 0.7), dot, colour), (line += dot * 9);
      else words(x, line, w, dot, colour);
    }
  };
  /** A photo with a few big shapes in it. */
  const picture = (x: number, y: number, w: number, h: number) => {
    const tone = (): Colour => [between(20, 230) | 0, between(20, 230) | 0, between(20, 230) | 0];
    const [top, bottom] = [tone(), tone()];
    for (let row = 0; row < h; row += 4) box(x, y + row, w, Math.min(4, h - row), top.map((c, n) => (c + ((bottom[n]! - c) * row) / h) | 0) as Colour);
    for (let n = 0; n < 5; n++) {
      const [cx, cy, r, colour] = [between(0.1, 0.9) * w, between(0.1, 0.9) * h, between(0.06, 0.22) * h, tone()];
      for (let row = -r; row < r; row += 2) {
        const half = Math.sqrt(r * r - row * row);
        const [from, to] = [clamp(cx - half, 0, w), clamp(cx + half, 0, w)];
        if (cy + row > 0 && cy + row < h - 2) box(x + from, y + cy + row, to - from, 2, colour);
      }
    }
  };
  const table = (x: number, y: number, w: number, columns: number, rows: number, tall: number, shade?: Colour) => {
    if (shade) box(x, y, w, tall, shade);
    for (let row = 0; row <= rows; row++) box(x, y + row * tall, w, 2, INK);
    for (let n = 0; n <= columns; n++) box(x + (w * n) / columns, y, 2, rows * tall + 2, INK);
    for (let row = 0; row < rows; row++)
      for (let n = 0; n < columns; n++) words(x + (w * n) / columns + 12, y + row * tall + tall * 0.3, (w / columns - 24) * between(0.3, 1), 3, shade && !row ? paper : INK);
  };
  return { width, height, data, box, words, text, picture, table };
}

interface Drawn {
  picture: Pixels;
  /** Its height in units of 297 mm, so that the table under a card is as large as the one under a letter. */
  tall: number;
  /** Radius of its corners, as a share of its height. */
  round: number;
}

function draw(kind: Sheet, by: Dice): Drawn {
  const { between, chance, pick } = by;
  const [wide, high] = kind === 'receipt' ? [between(58, 80), between(130, 230)] : kind === 'card' ? [85.6, 54] : kind === 'note' ? pick([[148, 210], [105, 148]]) : pick([[210, 297], [210, 297], [215.9, 279.4]]);
  // A card is small and is held closer, so it needs more dots.
  const zoom = kind === 'card' ? 2 : 1;
  const [w, h] = [Math.round(wide! * DOTS_PER_MM * zoom), Math.round(high! * DOTS_PER_MM * zoom)];
  const white = between(238, 253) | 0;
  const paper: Colour = chance(0.12) ? pick<Colour>([[250, 240, 200], [222, 218, 208], [205, 226, 240], [246, 214, 218]]) : [white, white - (between(0, 4) | 0), white - (between(0, 9) | 0)];
  const bright = pick<Colour>([[30, 80, 160], [160, 36, 40], [20, 120, 90], [230, 130, 20], [70, 40, 120], [40, 44, 52]]);
  const { data, box, words, text, picture, table } = drawing(w, h, paper, by);
  const m = Math.round(w * between(0.07, 0.13));
  const inner = w - 2 * m;
  if (kind === 'letter') {
    words(m, m, inner * 0.4, 5, INK);
    text(m, m * 1.8, inner * 0.35, h * 0.08);
    words(m, h * 0.2, inner * 0.6, 4, INK);
    text(m, h * 0.24, inner, h * between(0.35, 0.62));
    words(m, h - m, inner * 0.8, 2, [110, 110, 120]);
  } else if (kind === 'form') {
    words(m, m, inner * 0.6, 5, INK);
    table(m, h * 0.12, inner, pick([2, 3, 4, 5]), pick([12, 18, 24]), Math.round((h * between(0.6, 0.78)) / 24) + 16, chance(0.6) ? bright : undefined);
    text(m, h * 0.9, inner, h * 0.05);
  } else if (kind === 'report') {
    const bar = h * between(0.06, 0.2);
    // Half of these bars reach the edge of the sheet, the others leave a white rim.
    if (chance(0.5)) box(0, 0, w, bar, bright);
    else box(m * 0.6, m * 0.6, w - m * 1.2, bar, bright);
    words(m, bar * 0.6, inner * 0.6, 6, paper);
    const column = inner * 0.47;
    text(m, bar + m, column, h * 0.55);
    picture(w - m - column, bar + m, column, h * 0.22);
    text(w - m - column, bar + m + h * 0.25, column, h * 0.3);
    table(m, h * 0.78, inner, 4, 5, 52, bright);
  } else if (kind === 'picture') {
    if (chance(0.3)) picture(0, 0, w, h * 0.5);
    else picture(m, m, inner, h * between(0.4, 0.55));
    text(m, h * 0.62, inner, h * 0.28);
  } else if (kind === 'certificate') {
    // A frame of its own near the edge, which must not be taken for the sheet.
    for (const [gap, thick, colour] of [[0.045, 9, bright], [0.06, 2, INK]] as const) {
      const g = w * gap;
      for (const [x, y, a, b] of [[g, g, w - 2 * g, thick], [g, h - g - thick, w - 2 * g, thick], [g, g, thick, h - 2 * g], [w - g - thick, g, thick, h - 2 * g]] as const) box(x, y, a, b, colour);
    }
    words(w * 0.2, h * 0.2, w * 0.6, 9, bright);
    text(w * 0.2, h * 0.35, w * 0.6, h * 0.3, 4);
    box(w * 0.2, h * 0.82, w * 0.22, 3, INK);
    box(w * 0.58, h * 0.82, w * 0.22, 3, INK);
  } else if (kind === 'ruled') {
    for (let y = h * 0.09; y < h * 0.97; y += 63) box(0, y, w, 2, [150, 180, 215]);
    box(w * 0.14, 0, 2, h, [220, 110, 120]);
    for (let y = h * 0.09 + 22; y < h * between(0.4, 0.9); y += 63) words(w * 0.16, y, w * between(0.5, 0.78), 5, [40, 50, 130]);
  } else if (kind === 'note') {
    text(m, m, inner, h * between(0.2, 0.7), 4);
  } else if (kind === 'receipt') {
    words(w * 0.2, m, w * 0.6, 6, INK);
    text(w * 0.25, m + 70, w * 0.5, 130, 2);
    for (let y = m + 230; y < h * 0.75; y += 38) words(m, y, inner * between(0.3, 0.6), 3, INK), words(w - m - 90, y, 90, 3, INK);
    words(m, h * 0.79, inner, 5, INK);
    for (let x = m; x < w - m; x += between(4, 14)) box(x, h * 0.86, between(2, 7), h * 0.07, INK);
  } else {
    box(0, 0, w, h * 0.24, bright);
    words(m, h * 0.07, inner * 0.7, 8, paper);
    picture(m, h * 0.34, w * 0.25, h * 0.5);
    for (let n = 0; n < 5; n++) words(w * 0.42, h * (0.36 + n * 0.11), w * between(0.25, 0.5), 5, INK);
  }
  return { picture: { width: w, height: h, data }, tall: high! / 297, round: kind === 'card' ? 0.06 : 0 };
}

// ---- The table, in units of the height of an A4 sheet

function tableTop(kind: Ground, { between, chance, pick, next }: Dice, { at, deep }: Clouds): Paint {
  const wood = (colour: Colour, rough: number): Paint => {
    const [plank, gap] = [between(0.3, 0.8), chance(0.7) ? between(0.002, 0.006) : 0];
    const shift = next();
    return (x, y, out) => {
      const row = Math.floor(y / plank + shift);
      const inside = (y / plank + shift - row) * plank;
      const grain = at(x * 2.5 + row * 19, y * 70) * 0.6 + at(x * 7 + row * 5, y * 160) * 0.4 + at(x * 1.2, y * 9 + row * 3) * 0.8 - 0.9;
      put(out, colour, (1 + rough * grain) * (0.9 + 0.2 * at(row * 7.3, 3.3)) * (inside < gap ? 0.5 : 1));
    };
  };
  const plain = (colour: Colour, soft: number, fine: number): Paint => (x, y, out) => put(out, colour, 1 + soft * (deep(x * 2, y * 2) - 0.5) + fine * (at(x * 260, y * 260) - 0.5));
  if (kind === 'dark wood') return wood(pick<Colour>([[84, 54, 36], [104, 70, 48], [62, 44, 34], [120, 74, 44]]), between(0.4, 0.9));
  if (kind === 'light wood') return wood(pick<Colour>([[206, 172, 128], [188, 150, 108], [222, 196, 158], [176, 148, 120]]), between(0.12, 0.35));
  if (kind === 'dark desk') return plain(pick<Colour>([[36, 36, 40], [58, 60, 66], [30, 44, 58], [80, 30, 34]]), 0.2, 0.1);
  if (kind === 'white table') {
    const white = between(214, 246);
    return plain([white, white - between(0, 4), white - between(0, 12)], 0.02, 0.006);
  }
  if (kind === 'grey cloth') {
    const grey = between(80, 175);
    const colour: Colour = [grey, grey, grey * 1.03];
    const weave = between(0.15, 0.4);
    return (x, y, out) => put(out, colour, 1 + weave * (at(x * 300, y * 40) * 0.5 + at(x * 40, y * 300) * 0.5 - 0.5) + 0.3 * (deep(x * 1.5, y * 1.5) - 0.5));
  }
  if (kind === 'patterned cloth') {
    const [a, b] = [pick<Colour>([[240, 236, 226], [228, 214, 190], [60, 70, 110], [150, 40, 50]]), pick<Colour>([[180, 40, 50], [40, 90, 150], [90, 130, 70], [220, 170, 60]])];
    const [step, style] = [between(0.035, 0.16), pick(['checks', 'stripes', 'dots', 'flowers'])];
    const share = (x: number, y: number) => {
      const [i, j] = [Math.floor(x / step), Math.floor(y / step)];
      if (style === 'checks') return ((i & 1) + (j & 1)) / 2;
      if (style === 'stripes') return j & 1;
      const [u, v] = [x / step - i - 0.5, y / step - j - 0.5];
      if (style === 'dots') return Math.hypot(u, v) < 0.28 ? 1 : 0;
      return Math.hypot(u, v) < 0.3 + 0.12 * Math.cos(5 * Math.atan2(v, u) + i + j * 2) ? 1 : at(x * 30, y * 30) > 0.8 ? 0.4 : 0;
    };
    return (x, y, out) => {
      const [mix, tone] = [share(x, y), 0.92 + 0.16 * at(x * 220, y * 220)];
      for (let n = 0; n < 3; n++) out[n] = (a[n]! + (b[n]! - a[n]!) * mix) * tone;
    };
  }
  if (kind === 'tiles') {
    const [base, line] = [pick<Colour>([[226, 224, 218], [170, 160, 150], [120, 140, 150], [200, 170, 140]]), pick<Colour>([[150, 145, 140], [90, 86, 84], [235, 232, 226]])];
    const [step, gap] = [between(0.35, 1.1), between(0.008, 0.02)];
    return (x, y, out) => {
      const [i, j] = [Math.floor(x / step), Math.floor(y / step)];
      if (x - i * step < gap || y - j * step < gap) put(out, line, 0.95 + 0.1 * at(x * 90, y * 90));
      else put(out, base, (0.95 + 0.1 * at(i * 3.7, j * 5.1)) * (0.94 + 0.12 * deep(x * 5, y * 5)));
    };
  }
  const stone = pick<Colour>([[214, 212, 208], [90, 92, 96], [150, 140, 128], [186, 188, 194]]);
  const veins = between(0.1, 0.45);
  return (x, y, out) => {
    const vein = 1 - Math.min(1, Math.abs(deep(x * 3, y * 3) - 0.5) * 14);
    put(out, stone, 1 - veins * vein + 0.25 * (at(x * 130, y * 130) - 0.5));
  };
}

/** Turned over again at each of its edges, so it has no end. */
function laidOut({ width, height, data }: Pixels): Paint {
  const dots = Math.max(width, height) / 2;
  const back = (at: number, size: number) => {
    const n = ((Math.floor(at) % (2 * size)) + 2 * size) % (2 * size);
    return n < size ? n : 2 * size - 1 - n;
  };
  return (x, y, out) => {
    const at = (back(y * dots + height / 2, height) * width + back(x * dots + width / 2, width)) * 4;
    put(out, [data[at]!, data[at + 1]!, data[at + 2]!]);
  };
}

/** Something flat that lies on the table: its middle, its turn, half its size. */
interface Thing {
  x: number;
  y: number;
  cos: number;
  sin: number;
  half: number;
  tall: number;
  /** Colour at a place in it, both from -1 to 1. */
  paint: Paint;
  /** How dark its shadow is. */
  shade: number;
}

function things(by: Dice, sheet: Drawn | null, wide: number, tall: number): Thing[] {
  const { between, chance, pick } = by;
  const list: Thing[] = [];
  const add = (half: number, high: number, shade: number, paint: Paint) => {
    const [away, turn] = [between(0, 2 * Math.PI), between(0, Math.PI)];
    // Around the sheet, some of it perhaps under the sheet.
    const [x, y] = [Math.cos(away) * (wide / 2 + between(0.2, 0.9) * half + 0.08), Math.sin(away) * (tall / 2 + between(0.2, 0.9) * high + 0.08)];
    list.push({ x, y, cos: Math.cos(turn), sin: Math.sin(turn), half, tall: high, shade, paint });
  };
  for (let n = 0; n < 4; n++) {
    const kind = pick(['book', 'phone', 'pen', 'keys', sheet ? 'paper' : 'book']);
    if (kind === 'book') {
      const cover = pick<Colour>([[150, 40, 44], [36, 70, 110], [50, 90, 60], [200, 150, 50], [40, 40, 44]]);
      add(between(0.2, 0.36), between(0.28, 0.48), 0.5, (x, y, out) => {
        const title = y > -0.6 && y < -0.35 && Math.abs(x) < 0.6;
        for (let c = 0; c < 3; c++) out[c] = title ? 210 : x < -0.88 ? cover[c]! * 0.7 : cover[c]!;
      });
    } else if (kind === 'phone') add(0.12, 0.25, 0.5, (x, y, out) => put(out, Math.abs(x) < 0.92 && Math.abs(y) < 0.95 ? [26, 30, 40] : [90, 90, 96]));
    else if (kind === 'pen') {
      const ink = pick<Colour>([[20, 30, 90], [180, 30, 30], [30, 30, 30], [220, 200, 60]]);
      add(0.014, 0.24, 0.4, (_x, _y, out) => put(out, ink));
    }
    else if (kind === 'keys') add(0.22, 0.5, 0.5, (x, y, out) => put(out, GREY, ((x + 1) * 3) % 1 > 0.15 && ((y + 1) * 7) % 1 > 0.15 ? 60 : 150));
    else add(wide / 2, tall / 2, 0.25, printed(sheet!));
  }
  if (chance(0.4)) add(0.13, 0.13, 0.5, (x, y, out) => put(out, GREY, Math.hypot(x, y) < 0.8 ? 70 : 215));
  return list;
}

/** Another sheet with the same words, the other way up. */
function printed({ picture: { width, height, data } }: Drawn): Paint {
  return (x, y, out) => {
    const at = (Math.min(height - 1, ((1 - y) / 2) * height) | 0) * width + Math.min(width - 1, ((1 - x) / 2) * width);
    for (let n = 0; n < 3; n++) out[n] = data[(at | 0) * 4 + n]!;
  };
}

// ---- Where the camera is

/** The four corners as a phone sees them, clockwise from the sheet's own top left. */
function placed({ between, chance, pick }: Dice, shape: number, { width, height }: Size, frame: 'inside' | 'cut' | 'close'): [Spot, Spot, Spot, Spot] {
  const slant = chance(0.75) ? between(0, 0.35) : between(0.35, 0.61);
  const way = between(0, 2 * Math.PI);
  const spin = (chance(0.7) ? between(-0.25, 0.25) : between(-0.8, 0.8)) + (chance(0.8) ? 0 : pick([0.5, 1, 1.5]) * Math.PI);
  const [ct, st, cl, sl, cs, ss] = [Math.cos(slant * Math.sin(way)), Math.sin(slant * Math.sin(way)), Math.cos(slant * Math.cos(way)), Math.sin(slant * Math.cos(way)), Math.cos(spin), Math.sin(spin)];
  const lens = 0.75 * Math.max(width, height);
  const seen = [[-shape, -1], [shape, -1], [shape, 1], [-shape, 1]].map(([x, y]) => {
    const size = Math.max(1, shape);
    const [a, b] = [(x! * cs - y! * ss) / size, (x! * ss + y! * cs) / size];
    const away = b * st - a * sl * ct + 2.3;
    return { x: ((a * cl) / away) * lens, y: ((b * ct + a * sl * st) / away) * lens };
  });
  const [xs, ys] = [seen.map((s) => s.x), seen.map((s) => s.y)];
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const fits = Math.min(width / (right - left), height / (bottom - top));
  const size = fits * (frame === 'close' ? between(1.5, 1.9) : chance(0.8) ? between(0.72, 0.96) : between(0.45, 0.72));
  const [roomX, roomY] = [width - (right - left) * size, height - (bottom - top) * size];
  let [x, y] = [between(0.1, 0.9) * roomX, between(0.1, 0.9) * roomY];
  if (frame === 'inside') [x, y] = [clamp(x, 6, Math.max(6, roomX - 6)), clamp(y, 6, Math.max(6, roomY - 6))];
  if (frame === 'cut') {
    // Over one side of the photo, by a few hundredths of it.
    const over = between(0.01, 0.07);
    if (chance(0.5)) x = chance(0.5) ? -over * width : roomX + over * width;
    else y = chance(0.5) ? -over * height : roomY + over * height;
  }
  return seen.map((s) => ({ x: (s.x - left) * size + x, y: (s.y - top) * size + y })) as [Spot, Spot, Spot, Spot];
}

/** Named as somebody looking at the photo would: the top is the side that runs most nearly from left to right. */
export function named(spots: [Spot, Spot, Spot, Spot]): [Spot, Spot, Spot, Spot] {
  let [best, first] = [-Infinity, 0];
  for (let n = 0; n < 4; n++) {
    const [a, b, c, d] = [0, 1, 2, 3].map((i) => spots[(n + i) % 4]!) as [Spot, Spot, Spot, Spot];
    const [x, y] = [b.x - a.x + c.x - d.x, b.y - a.y + c.y - d.y];
    const level = x / Math.hypot(x, y);
    if (level > best) [best, first] = [level, n];
  }
  return [0, 1, 2, 3].map((i) => spots[(first + i) % 4]!) as [Spot, Spot, Spot, Spot];
}

/** How well two sheets lie on each other, from 0 to 1. Only what the photo shows counts. */
export function overlap(one: Corners, other: Corners): number {
  const frame = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  /** What of `shape` lies inside `by`. Both go round to the right. */
  const cut = (shape: Spot[], by: Spot[]) =>
    by.reduce((left, a, n) => {
      const b = by[(n + 1) % by.length]!;
      const side = (p: Spot) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
      return left.flatMap((p, i) => {
        const before = left[(i + left.length - 1) % left.length]!;
        const [from, to] = [side(before), side(p)];
        const crossing = { x: before.x + ((p.x - before.x) * from) / (from - to), y: before.y + ((p.y - before.y) * from) / (from - to) };
        return from >= 0 !== to >= 0 ? (to >= 0 ? [crossing, p] : [crossing]) : to >= 0 ? [p] : [];
      });
    }, shape);
  const area = (shape: Spot[]) => shape.reduce((sum, p, n) => sum + p.x * shape[(n + 1) % shape.length]!.y - shape[(n + 1) % shape.length]!.x * p.y, 0) / 2;
  const [a, b] = [cut(one, frame), cut(other, frame)];
  const both = area(cut(a, b));
  return both / (area(a) + area(b) - both);
}

// ---- Light, lens and grain

function developed(raw: Float32Array, { width, height }: Size, by: Dice, shadow: 'soft' | 'hard' | null): Pixels {
  const { between, chance, pick, next } = by;
  const warm = pick<Colour>([[1, 1, 1], [1, 1, 1], [1, 0.93, 0.8], [1, 0.89, 0.7], [0.88, 0.95, 1]]);
  const [bright, fall, way, rim] = [between(0.72, 1), between(0, 0.38), between(0, 2 * Math.PI), between(0, 0.25)];
  const [dx, dy] = [Math.cos(way), Math.sin(way)];
  // The shadow has one straight or wavy side somewhere across the photo.
  const [turn, place, depth, wave] = [between(0, 2 * Math.PI), between(-0.3, 0.3), between(0.3, 0.6), chance(0.5) ? between(0.02, 0.08) : 0];
  const [sx, sy, soft] = [Math.cos(turn), Math.sin(turn), shadow === 'hard' ? 0.006 : between(0.08, 0.3)];
  for (let y = 0, at = 0; y < height; y++) {
    const v = (y - height / 2) / Math.max(width, height);
    for (let x = 0; x < width; x++, at += 3) {
      const u = (x - width / 2) / Math.max(width, height);
      let light = bright * (1 - fall * (u * dx + v * dy + 0.5)) * (1 - rim * (u * u + v * v) * 2);
      if (shadow) light *= 1 - depth * smooth((u * sx + v * sy - place + wave * Math.sin((u * sy - v * sx) * 14)) / soft + 0.5);
      for (let n = 0; n < 3; n++) raw[at + n]! *= light * warm[n]!;
    }
  }
  blur(raw, width, height, between(0.3, 1.3));
  // Phones store colour at half the size, and their noise comes in small patches.
  const grain = Float32Array.from({ length: 4096 }, () => (next() + next() + next() - 1.5) * 2);
  const amount = chance(0.75) ? between(0.5, 2.5) : between(2.5, 6);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    let roll = Math.floor(next() * 4096);
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 3;
      const to = (y * width + x) * 4;
      const pair = (Math.min(height - 1, y | 1) * width + Math.min(width - 1, x | 1)) * 3;
      const light = 0.3 * raw[at]! + 0.59 * raw[at + 1]! + 0.11 * raw[at + 2]!;
      const far = 0.3 * raw[pair]! + 0.59 * raw[pair + 1]! + 0.11 * raw[pair + 2]!;
      if (!(x & 63)) roll = Math.floor(next() * 4096);
      const noise = amount * (grain[(roll + x) & 4095]! * 0.7 + grain[(roll + x * 3 + 1) & 4095]! * 0.3);
      for (let n = 0; n < 3; n++) data[to + n] = light + (raw[pair + n]! - far) + noise;
      data[to + 3] = 255;
    }
  }
  return { width, height, data };
}

/** The softness of a lens, in both directions. */
function blur(raw: Float32Array, width: number, height: number, sigma: number): void {
  const reach = Math.ceil(sigma * 2.5);
  const weights = Float64Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma)));
  const sum = weights.reduce((a, b) => a + b);
  const line = new Float32Array(Math.max(width, height) + 2 * reach);
  const along = (start: number, step: number, count: number) => {
    for (let i = 0; i < count; i++) line[i + reach] = raw[start + i * step]!;
    line.fill(line[reach]!, 0, reach);
    line.fill(line[count + reach - 1]!, count + reach, count + 2 * reach);
    for (let i = 0; i < count; i++) {
      let total = 0;
      for (let k = 0; k <= 2 * reach; k++) total += line[i + k]! * weights[k]!;
      raw[start + i * step] = total / sum;
    }
  };
  for (let n = 0; n < 3; n++) {
    for (let y = 0; y < height; y++) along(y * width * 3 + n, 3, width);
    for (let x = 0; x < width; x++) along(x * 3 + n, width * 3, height);
  }
}

// ---- Views without a table. Places go from 0 to 1 across the width.

function outlook(kind: View, by: Dice, { at, deep }: Clouds, tall: number): Paint {
  const { between, pick, next } = by;
  const horizon = tall * between(0.35, 0.6);
  const sky = pick<[Colour, Colour]>([[[90, 140, 210], [205, 222, 240]], [[60, 60, 110], [250, 170, 110]], [[170, 176, 184], [225, 226, 228]]]);
  const heaven: Paint = (x, y, out) => {
    const [mix, cloud] = [clamp(y / horizon), smooth((deep(x * 3, y * 7) - 0.5) * 5) * 0.6];
    for (let n = 0; n < 3; n++) out[n] = (sky[0][n]! + (sky[1][n]! - sky[0][n]!) * mix) * (1 - cloud) + 245 * cloud;
  };
  if (kind === 'landscape') {
    const hills = [0, 1, 2].map((n) => ({ base: horizon + n * 0.09 * tall, rough: 0.16 - n * 0.03, shift: next() * 90, colour: [70 + 40 * (2 - n), 90 + 26 * (2 - n), 60 + 48 * (2 - n)] as Colour }));
    return (x, y, out) => {
      heaven(x, y, out);
      for (const { base, rough, shift, colour } of hills) {
        if (y < base - rough * (deep(x * 3 + shift, shift) * 1.6 - 0.4)) continue;
        const tone = 0.7 + 0.6 * deep(x * 26, y * 40 + shift);
        for (let n = 0; n < 3; n++) out[n] = colour[n]! * tone;
      }
    };
  }
  if (kind === 'street') {
    const houses = Array.from({ length: 7 }, (_, n) => ({ left: n / 7 - 0.03, right: (n + 1) / 7 + between(-0.02, 0.03), top: horizon * between(0.1, 0.8), colour: [between(90, 220), between(80, 190), between(70, 170)] as Colour, step: between(0.03, 0.06) }));
    return (x, y, out) => {
      heaven(x, y, out);
      if (y > horizon * 1.35) out[0] = out[1] = out[2] = 80 + 40 * deep(x * 30, y * 30) + (Math.abs(x - 0.5 - (y - horizon) * 0.1) < 0.006 ? 90 : 0);
      else
        for (const { left, right, top, colour, step } of houses) {
          if (x < left || x > right || y < top) continue;
          const [u, v] = [((x - left) / step) % 1, ((y - top) / step / 1.4) % 1];
          const pane = u > 0.3 && u < 0.75 && v > 0.3 && v < 0.8;
          for (let n = 0; n < 3; n++) out[n] = pane ? 50 + 30 * n + 60 * at(x / step, y / step) : colour[n]! * (0.9 + 0.2 * at(x * 60, y * 60));
        }
    };
  }
  const [wall, floor, sofa] = [pick<Colour>([[216, 208, 196], [150, 170, 176], [198, 180, 150]]), pick<Colour>([[120, 84, 56], [150, 146, 140]]), pick<Colour>([[70, 84, 110], [150, 70, 60], [90, 100, 80]])];
  return (x, y, out) => {
    const [ground, seat] = [y > tall * 0.72, y > tall * (0.52 + (Math.abs(x - 0.55) > 0.24 ? 0.06 : 0)) && y < tall * 0.82 && Math.abs(x - 0.55) < 0.33];
    const from = seat ? sofa : ground ? floor : wall;
    const tone = seat ? 0.8 + 0.4 * deep(x * 9, y * 9) : ground ? 0.8 + 0.4 * at(x * 4, y * 90) : 0.97 + 0.06 * deep(x * 4, y * 4);
    const skirting = !seat && !ground && y > tall * 0.7;
    for (let n = 0; n < 3; n++) out[n] = skirting ? 236 : from[n]! * tone;
  };
}

// ---- The photo

export function shoot(seed: number, wish: Wish = {}): Shot {
  const by = dice(seed);
  const { between, chance, pick } = by;
  const noise = clouds(by);
  const long = wish.long ?? 1000;
  const [width, height] = chance(0.75) ? [long * 0.75, long] : [long, long * 0.75];
  const size = { width: Math.round(width), height: Math.round(height) };
  const raw = new Float32Array(size.width * size.height * 3);
  const seen: Colour = [0, 0, 0];
  const shadow = wish.shadow === undefined ? (chance(0.7) ? null : pick(['soft', 'hard'] as const)) : wish.shadow;
  if (wish.view) {
    const paint = outlook(wish.view, by, noise, size.height / size.width);
    for (let y = 0, to = 0; y < size.height; y++)
      for (let x = 0; x < size.width; x++, to += 3) {
        paint(x / size.width, y / size.width, seen);
        raw.set(seen, to);
      }
    return { photo: developed(raw, size, by, null), corners: null, about: `${seed}: a ${wish.view}` };
  }

  const kind = wish.sheet === undefined ? pick(SHEETS) : wish.sheet;
  const groundKind = wish.ground ?? pick(GROUNDS);
  // Without a sheet, an empty place of its size still gives the table its slant.
  const sheet = draw(kind ?? 'letter', by);
  const shape = sheet.picture.width / sheet.picture.height;
  const spots = placed(by, shape, size, wish.frame ?? 'inside');
  const [tall, wide] = [sheet.tall, sheet.tall * shape];
  const ground = typeof groundKind === 'string' ? tableTop(groundKind, by, noise) : laidOut(groundKind);
  const floor = tableTop(pick(GROUNDS.filter((g) => g !== groundKind)), by, noise);
  const [turn, slope] = [chance(0.5) ? between(-0.2, 0.2) : between(-1.6, 1.6), between(-0.3, 0.3)];
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const edge = wish.edge ? tall * between(0.52, 0.62) : Infinity;
  const around = wish.clutter ? things(by, kind ? sheet : null, wide, tall) : [];
  if (wish.mat) {
    const [colour, askew, more] = [pick<Colour>([[40, 44, 50], [150, 120, 84], [60, 90, 80], [196, 196, 192], [120, 50, 44]]), chance(0.6) ? 0 : between(-0.1, 0.1), between(0.03, 0.14)];
    around.push({ x: 0, y: 0, cos: Math.cos(askew), sin: Math.sin(askew), half: wide / 2 + more, tall: tall / 2 + more, shade: 0.4, paint: (_x, _y, out) => put(out, colour) });
  }
  if (wish.second) {
    const [askew, x, y] = [between(-0.2, 0.2), between(-0.12, 0.12) * wide, between(-0.12, 0.12) * tall];
    around.push({ x, y, cos: Math.cos(askew), sin: Math.sin(askew), half: wide / 2, tall: tall / 2, shade: 0.2, paint: printed(sheet) });
  }

  // Seen this small the sheet has fewer dots, so it is made smaller first and no letter flickers.
  const apart = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y);
  const fit = (one: number, other: number, most: number) => Math.min(most, Math.max(8, Math.round(Math.max(one, other))));
  const page = scaleDown(rasterOf(sheet.picture), fit(apart(spots[0], spots[1]), apart(spots[3], spots[2]), sheet.picture.width), fit(apart(spots[1], spots[2]), apart(spots[0], spots[3]), sheet.picture.height));

  const [a, b, c, d, e, f, g, h, i] = fromSquare(spots);
  const back = [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d] as const;
  // Real sheets are never quite flat. Their corners stay where they are.
  const [bowX, bowY] = [between(-0.012, 0.012), between(-0.008, 0.008)];
  // White paper on a white table is told only by the rim of shadow, so some of it is always there.
  const [rim, wideRim] = [between(0.08, 0.3), between(0.004, 0.012)];
  const [fallX, fallY, dark] = [between(-0.03, 0.03), between(-0.03, 0.03), between(0.05, 0.4)];
  const blurred = between(0.008, 0.05);
  const creases = chance(0.3) ? pick([[1 / 3, 2 / 3], [0.5]]) : [];
  const bend = between(0.02, 0.08);
  const under = (px: number, py: number, half: number, high: number, reach: number) =>
    smooth((half - Math.abs(px)) / reach + 0.5) * smooth((high - Math.abs(py)) / reach + 0.5);

  const [skin, finger] = [pick<Colour>([[226, 178, 150], [190, 134, 100], [120, 80, 58], [240, 200, 178]]), (0.036 * Math.max(...spots.map((s) => apart(s, spots[0])))) / Math.max(tall, wide)];
  const held = spots[pick([0, 1, 2, 3])]!;
  const middle = { x: (spots[0].x + spots[2].x) / 2, y: (spots[0].y + spots[2].y) / 2 };
  const [hx, hy] = [(held.x - middle.x) / apart(held, middle), (held.y - middle.y) / apart(held, middle)];
  const tip = { x: held.x - hx * finger * between(1, 3), y: held.y - hy * finger * between(1, 3) };

  const [b0, b1, b2, b3, b4, b5, b6, b7, b8] = back;
  const rows = page.data;
  const roundedOff = (u: number, v: number) => Math.hypot(Math.max(0, sheet.round - Math.min(u, 1 - u) * shape), Math.max(0, sheet.round - Math.min(v, 1 - v))) >= sheet.round;
  for (let y = 0, to = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++, to += 3) {
      let red = 0;
      let green = 0;
      let blue = 0;
      let known = false;
      let tableRed = 0;
      let tableGreen = 0;
      let tableBlue = 0;
      let shade = 1;
      // Four looks for each dot make smooth edges. This runs so often that it makes no lists.
      for (let look = 0; look < 4; look++) {
        const px = x + 0.25 + (look & 1) * 0.5;
        const py = y + 0.25 + (look >> 1) * 0.5;
        const w = b6 * px + b7 * py + b8;
        let u = (b0 * px + b1 * py + b2) / w;
        let v = (b3 * px + b4 * py + b5) / w;
        if (u > -0.1 && u < 1.1 && v > -0.1 && v < 1.1) {
          const bent = u + bowX * 4 * v * (1 - v) * (1 - 2 * u);
          v += bowY * 4 * u * (1 - u) * (1 - 2 * v);
          u = bent;
        }
        if (kind && u >= 0 && v >= 0 && u < 1 && v < 1 && !(sheet.round && roundedOff(u, v))) {
          const at = (((v * page.height) | 0) * page.width + ((u * page.width) | 0)) * 4;
          let tone = 1;
          for (let n = 0; n < creases.length; n++) tone *= 1 + (n & 1 ? -bend : bend) * Math.exp(-Math.abs(v - creases[n]!) * 26) * (v > creases[n]! ? 1 : -1);
          red += rows[at]! * tone;
          green += rows[at + 1]! * tone;
          blue += rows[at + 2]! * tone;
          continue;
        }
        const tx = (u - 0.5) * wide;
        const ty = (v - 0.5) * tall;
        if (!known) {
          known = true;
          const below = ty + tx * slope > edge;
          (below ? floor : ground)(tx * cos - ty * sin, tx * sin + ty * cos, seen);
          const dim = below ? 0.55 : 1;
          tableRed = seen[0] * dim;
          tableGreen = seen[1] * dim;
          tableBlue = seen[2] * dim;
          if (kind) {
            const outside = Math.hypot(Math.max(0, Math.abs(tx) - wide / 2), Math.max(0, Math.abs(ty) - tall / 2));
            shade = (1 - rim * Math.exp(-outside / wideRim)) * (1 - dark * under(tx - fallX * tall, ty - fallY * tall, wide / 2, tall / 2, blurred * tall));
          }
        }
        seen[0] = tableRed;
        seen[1] = tableGreen;
        seen[2] = tableBlue;
        let light = shade;
        for (const thing of around) {
          const ox = tx - thing.x;
          const oy = ty - thing.y;
          const qx = ox * thing.cos + oy * thing.sin;
          const qy = oy * thing.cos - ox * thing.sin;
          if (Math.abs(qx) < thing.half && Math.abs(qy) < thing.tall) {
            thing.paint(qx / thing.half, qy / thing.tall, seen);
            light = shade;
          } else light *= 1 - thing.shade * under(qx - fallX * 0.6, qy - fallY * 0.6, thing.half, thing.tall, 0.03);
        }
        red += seen[0] * light;
        green += seen[1] * light;
        blue += seen[2] * light;
      }
      raw[to] = red / 4;
      raw[to + 1] = green / 4;
      raw[to + 2] = blue / 4;
      if (!wish.hand || !kind) continue;
      const along = Math.max(0, (x - tip.x) * hx + (y - tip.y) * hy);
      const off = Math.hypot(x - tip.x - along * hx, y - tip.y - along * hy) / finger;
      if (off > 1.25) continue;
      const cover = smooth((1.05 - off) * 8);
      const tone = 1.02 - 0.35 * off * off;
      for (let n = 0; n < 3; n++) raw[to + n] = raw[to + n]! * (1 - cover) * (off > 1 ? 0.8 : 1) + skin[n]! * tone * cover;
    }
  }
  const extras = (['clutter', 'second', 'mat', 'hand', 'edge'] as const).filter((k) => wish[k]);
  return {
    photo: developed(raw, size, by, shadow),
    corners: kind && (named(spots).map((s) => ({ x: s.x / size.width, y: s.y / size.height })) as Corners),
    about: `${seed}: ${kind ?? 'nothing'} on ${typeof groundKind === 'string' ? groundKind : 'a picture'}${extras.map((k) => `, ${k}`).join('')}${shadow ? `, ${shadow} shadow` : ''}${wish.frame && wish.frame !== 'inside' ? `, ${wish.frame}` : ''}`,
  };
}

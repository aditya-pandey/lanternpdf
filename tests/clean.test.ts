import { describe, expect, it } from 'vitest';
import * as lit from '../fixtures/lit.ts';
import { shoot } from '../fixtures/photos.ts';
import { bitsOf, clean } from '../src/engine/clean.ts';
import { flatten, pageSize } from '../src/engine/flatten.ts';
import type { Pixels } from '../src/engine/pdfium.ts';
import { rasterOf, scaleDown } from '../src/engine/scale.ts';

type Look = Parameters<typeof clean>[1];
const [W, H] = [800, 1131];
const LOOKS: Look[] = ['colour', 'grey', 'black'];
/** A warm lamp at the top left. */
const LAMP: lit.Light = { from: [0.95, 0.88, 0.74], to: [0.68, 0.6, 0.48], noise: 2 };
/** A phone held over the left of the page. */
const PHONE: lit.Light = { ...LAMP, shadow: { line: [0.35, 0, 0.45, 1], left: [0.5, 0.53, 0.58], soft: 0.008 } };

const copy = ({ width, height, data }: Pixels): Pixels => ({ width, height, data: data.slice() });
function cleaned(page: Pixels, look: Look): Pixels {
  const out = copy(page);
  clean(out, look);
  return out;
}
const greyAt = ({ data }: Pixels, dot: number) => data[dot * 4]! * 0.299 + data[dot * 4 + 1]! * 0.587 + data[dot * 4 + 2]! * 0.114;

/** The dots of a rectangle, given in shares of the width, for which something holds. */
function dots({ width, height }: Pixels, [x, y, w, h]: lit.Place, holds: (dot: number) => boolean = () => true): number[] {
  const found: number[] = [];
  for (let row = Math.round(y * width); row < Math.min(height, Math.round((y + h) * width)); row++)
    for (let column = Math.round(x * width); column < Math.min(width, Math.round((x + w) * width)); column++) if (holds(row * width + column)) found.push(row * width + column);
  return found;
}
const ALL: lit.Place = [0, 0, 1, 100];
function share(among: number[], holds: (dot: number) => boolean): number {
  let count = 0;
  for (const dot of among) if (holds(dot)) count++;
  return count / among.length;
}
function mean(values: number[]): number {
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}
function spread(values: number[]): number {
  const middle = mean(values);
  return Math.sqrt(mean(values.map((v) => (v - middle) ** 2)));
}
const colourOf = ({ data }: Pixels, among: number[]) => [0, 1, 2].map((n) => mean(among.map((dot) => data[dot * 4 + n]!)));

/** For each dot whether something holds for it or for a dot next to it, up to `reach` away. */
function near({ width, height }: Pixels, holds: (dot: number) => boolean, reach = 1): Uint8Array {
  const [here, wide] = [new Uint8Array(width * height), new Uint8Array(width * height)];
  for (let dot = 0; dot < here.length; dot++) {
    if (!holds(dot)) continue;
    const x = dot % width;
    here.fill(1, dot - Math.min(x, reach), dot + Math.min(width - 1 - x, reach) + 1);
  }
  for (let y = 0; y < height; y++)
    for (let by = Math.max(0, y - reach); by <= Math.min(height - 1, y + reach); by++) for (let x = 0; x < width; x++) wide[y * width + x]! |= here[by * width + x]!;
  return wide;
}
/** Dots of the clean page that are paper, a little away from any print. */
function paperOf(page: Pixels, where: lit.Place = ALL, paper = 250): number[] {
  const print = near(page, (dot) => greyAt(page, dot) < paper, 2);
  return dots(page, where, (dot) => !print[dot]);
}
/** Dots of one shade of grey, a little away from any other. */
function paperlike(page: Pixels, where: lit.Place, shade: number): number[] {
  const other = near(page, (dot) => page.data[dot * 4] !== shade, 2);
  return dots(page, where, (dot) => !other[dot]);
}
const white = (page: Pixels) => (dot: number) => page.data[dot * 4] === 255 && page.data[dot * 4 + 1] === 255 && page.data[dot * 4 + 2] === 255;
const black = (page: Pixels) => (dot: number) => page.data[dot * 4] === 0;

/** How much of the print is there, and how much of what is there is print. An edge may lie one dot further. */
function likeness(made: Pixels, original: Pixels, { where = ALL, dark = 128, printed: limit = 128 } = {}): { found: number; right: number } {
  const [ink, printed] = [(dot: number) => greyAt(original, dot) < dark, (dot: number) => greyAt(made, dot) < limit];
  // A hairline narrower than a dot is only grey in the original. It is print all the same.
  const [nearInk, nearPrinted] = [near(original, (dot) => greyAt(original, dot) < Math.max(dark, 225)), near(made, printed)];
  return { found: share(dots(original, where, ink), (dot) => nearPrinted[dot] === 1), right: share(dots(made, where, printed), (dot) => nearInk[dot] === 1) };
}

/** How much two pictures rise and fall together: 1 is the same but for light and contrast. */
function together(a: Pixels, b: Pixels, where: lit.Place): number {
  const at = dots(a, where);
  const [x, y] = [at.map((dot) => greyAt(a, dot)), at.map((dot) => greyAt(b, dot))];
  const [mx, my] = [mean(x), mean(y)];
  return mean(x.map((v, i) => (v - mx) * (y[i]! - my))) / (spread(x) * spread(y));
}
/** Means of squares, `across` to a row. Patches show in them, letters and grain do not. */
function squares(page: Pixels, [x, y, w, h]: lit.Place, across: number, of: (dot: number) => number): number[] {
  const size = w / across;
  const all: number[] = [];
  for (let top = y; top + size <= y + h + 1e-9; top += size) for (let i = 0; i < across; i++) all.push(mean(dots(page, [x + i * size, top, size, size]).map(of)));
  return all;
}

describe('the paper', () => {
  const page = lit.letter(W, H);
  const paper = paperOf(page);

  it('becomes white under a lamp, in every look', () => {
    const seen = lit.under(page, LAMP);
    for (const look of LOOKS) expect(share(paper, white(cleaned(seen, look))), look).toBeGreaterThan(0.99);
  });

  it('becomes white under a hard shadow too, without a seam where it ends', () => {
    for (const soft of [0.002, 0.008, 0.08]) {
      const seen = lit.under(page, { ...PHONE, shadow: { ...PHONE.shadow!, soft } });
      const beside = (dot: number) => Math.abs((dot % W) / W - (0.35 + 0.1 * (dot / W / H))) < 0.02 + soft;
      const [edge, letters] = [paper.filter(beside), dots(page, ALL, (dot) => beside(dot) && greyAt(page, dot) < 60)];
      for (const look of LOOKS) {
        const out = cleaned(seen, look);
        expect(share(paper, white(out)), `${look} ${soft}`).toBeGreaterThan(0.98);
        expect(share(edge, white(out)), `${look} ${soft} edge`).toBeGreaterThan(0.95);
        // Thin strokes are never quite dark in a photo.
        const print = likeness(out, page, { printed: look === 'black' ? 128 : 190 });
        expect(print.found, `${look} ${soft} letters`).toBeGreaterThan(0.99);
        expect(print.right, `${look} ${soft} letters`).toBeGreaterThan(0.99);
        expect(share(letters, (dot) => greyAt(out, dot) < 200), `${look} ${soft} letters at the edge`).toBeGreaterThan(0.99);
      }
    }
  });

  it('lets go of print that shines through from the other side', () => {
    const seen = lit.under(page, { ...LAMP, behind: { page: lit.letter(W, H, { seed: 5 }), shines: 0.1 } });
    expect(share(paper, white(cleaned(seen, 'colour')))).toBeGreaterThan(0.95);
    expect(share(paper, black(cleaned(seen, 'black')))).toBeLessThan(0.0005);
  });

  it.each([
    ['yellow', [255, 246, 190]],
    ['pink', [255, 214, 222]],
    ['blue', [206, 228, 250]],
    ['grey', [214, 212, 208]],
  ] as [string, lit.Colour][])('of a pale %s stays even', (_, tint) => {
    const [plain, tinted] = [lit.letter(W, H), lit.letter(W, H, { tint })];
    const clear = paperOf(plain);
    const seen = lit.under(tinted, PHONE);
    const out = cleaned(seen, 'colour');
    for (const n of [0, 1, 2]) {
      const shades = clear.map((dot) => out.data[dot * 4 + n]!).sort((a, b) => a - b);
      expect(shades[Math.floor(shades.length * 0.98)]! - shades[Math.floor(shades.length * 0.02)]!).toBeLessThan(6);
      expect(shades[shades.length >> 1]!).toBeGreaterThan(tint[n]! - 6);
    }
    expect(likeness(cleaned(seen, 'black'), plain).right).toBeGreaterThan(0.99);
  });
});

describe('ink', () => {
  const page = lit.letter(W, H);
  const [RED, BLUE, MARKER] = [[205, 40, 50], [30, 70, 170], [255, 238, 80]] as const;
  lit.stamp(page, 0.3, 1.0, 0.09, RED);
  lit.bar(page, [0.7, 0.06, 0.14, 0.05], BLUE);
  lit.highlight(page, [0.09, 0.4, 0.4, 0.028], MARKER);
  const is = (colour: lit.Colour) => dots(page, ALL, (dot) => colour.every((n, i) => page.data[dot * 4 + i] === n));

  it('keeps its colour', () => {
    for (const light of [LAMP, PHONE]) {
      const out = cleaned(lit.under(page, light), 'colour');
      for (const colour of [RED, BLUE, MARKER]) colourOf(out, is(colour)).forEach((n, i) => expect(Math.abs(n - colour[i]!), `${colour} ${i}`).toBeLessThan(28));
    }
  });

  it('gets a little darker, never paler', () => {
    const ink = is(lit.INK);
    const seen = lit.under(page, LAMP);
    const out = colourOf(cleaned(seen, 'colour'), ink);
    // Letters are blurred in the photo, so they are compared with the same blur under white light.
    const before = colourOf(lit.under(page, { noise: 0 }), ink);
    out.forEach((n, i) => {
      expect(n).toBeLessThan(before[i]!);
      expect(n).toBeGreaterThan(before[i]! - 40);
    });
  });

  it('of a stamp across print, and of a large heading, is whole in black and white', () => {
    for (const [colour, size] of [[RED, 0.12], [[90, 130, 220], 0.12], [BLUE, 0.1], [[240, 150, 40], 0.16]] as const) {
      const [stamped, headed] = [lit.letter(W, H), lit.sheet(W, H)];
      lit.stamp(stamped, 0.7, 0.6, size, colour);
      lit.lines(headed, [0.09, 0.75, 0.82, 0.5], 0.0135);
      lit.write(headed, 'sale 50', 0.08, 0.15, 0.08, colour, 0.2);
      for (const print of [stamped, headed]) {
        const out = cleaned(lit.under(print, LAMP), 'black');
        const inked = dots(print, ALL, (dot) => colour.every((n, i) => print.data[dot * 4 + i] === n));
        expect(share(inked, black(out)), `${print === stamped ? 'stamp' : 'heading'} ${colour}`).toBeGreaterThan(0.97);
      }
    }
  });

  it('of letters as large as a fist is whole too, also when it is pale', () => {
    for (const colour of [[240, 150, 40], [170, 170, 175]] as const)
      for (const [words, size] of [['sale 50', 0.12], ['sale', 0.2], ['50', 0.3]] as const) {
        const poster = lit.sheet(W, H);
        lit.lines(poster, [0.09, 0.75, 0.82, 0.5], 0.0135);
        lit.write(poster, words, 0.08, 0.15, size, colour, 0.18);
        const out = cleaned(lit.under(poster, LAMP), 'black');
        expect(share(dots(poster, ALL, (dot) => poster.data[dot * 4] === colour[0]), black(out)), `${colour} ${size}`).toBeGreaterThan(0.97);
      }
  });

  it('is whole close beside a dark bar, also in a photo that is a little blurred', () => {
    // A small report, upside down, with a row of its table right above a blue one.
    const { photo, corners } = shoot(21, { long: 3600, frame: 'inside', sheet: 'report', ground: 'white table', shadow: 'soft' });
    const laid = flatten(photo, corners!, pageSize(corners!, photo, 3508).pixels);
    const [bw, grey] = [cleaned(laid, 'black'), cleaned(laid, 'grey')];
    const row: lit.Place = [0.12, 0.245, 0.77, 0.033];
    expect(share(dots(grey, row, (dot) => grey.data[dot * 4]! < 150), black(bw))).toBeGreaterThan(0.99);
  });

  it('is never made up where a marker begins and ends', () => {
    for (const marker of [[255, 238, 80], [255, 150, 200], [255, 190, 90], [140, 200, 255]] as const) {
      const marked = lit.letter(W, H);
      lit.bar(marked, [0.05, 0.38, 0.9, 0.3], lit.WHITE);
      lit.lines(marked, [0.1, 0.4, 0.8, 0.25], 0.0135);
      lit.highlight(marked, [0.3, 0.425, 0.3, 0.028], marker);
      lit.highlight(marked, [0.2, 0.51, 0.45, 0.05], marker);
      const out = cleaned(lit.under(marked, LAMP), 'black');
      const nearInk = near(marked, (dot) => greyAt(marked, dot) < 140, 2);
      expect(dots(out, [0.05, 0.39, 0.9, 0.27], (dot) => black(out)(dot) && !nearInk[dot]).length, `${marker}`).toBe(0);
    }
  });

  it('has no colour left in grey', () => {
    const { data } = cleaned(lit.under(page, PHONE), 'grey');
    for (let at = 0; at < data.length; at += 4) if (data[at] !== data[at + 1] || data[at] !== data[at + 2]) throw new Error(`Colour at ${at / 4}`);
    // The marker stays a pale tone and does not cover the words.
    expect(mean(is(MARKER).map((dot) => data[dot * 4]!))).toBeGreaterThan(200);
  });

  it('of a pale pencil or a faded receipt stays readable', () => {
    for (const [ink, bold] of [[[182, 182, 186], 0.11], [[176, 170, 190], 0.16]] as const) {
      const faint = lit.letter(W, H, { ink, bold });
      const seen = lit.under(faint, { ...PHONE, noise: 1.5 });
      const print = likeness(cleaned(seen, 'black'), faint, { dark: 215 });
      // At this size the pale hairlines of the table are less than a dot wide, and may have gaps.
      expect(print.found).toBeGreaterThan(0.93);
      expect(print.right).toBeGreaterThan(0.97);
      const out = cleaned(seen, 'colour');
      const strokes = dots(faint, ALL, (dot) => faint.data[dot * 4]! === ink[0]);
      expect(mean(strokes.map((dot) => greyAt(out, dot)))).toBeLessThan(215);
    }
  });
});

describe('what is dark on the page', () => {
  const PHOTO: lit.Place = [0.5, 0.5, 0.4, 0.3];
  const BAR: lit.Place = [0, 0, 1, 0.05];
  const page = lit.letter(W, H);
  lit.bar(page, [0.48, 0.48, 0.44, 0.34], lit.WHITE);
  lit.picture(page, PHOTO, 150);
  lit.bar(page, BAR, [30, 50, 90]);
  lit.write(page, 'a white line on a dark bar 2026', 0.1, 0.015, 0.018, lit.WHITE);
  const inside: lit.Place = [0.51, 0.51, 0.38, 0.28];

  it('stays a photo, evenly and with all its tones', () => {
    const out = cleaned(lit.under(page, LAMP), 'colour');
    expect(together(out, page, inside)).toBeGreaterThan(0.98);
    const tones = (of: Pixels) => dots(of, inside).map((dot) => greyAt(of, dot));
    expect(spread(tones(out)) / spread(tones(page))).toBeGreaterThan(0.85);
    expect(spread(tones(out)) / spread(tones(page))).toBeLessThan(1.2);
    // No square of it is lifted more than its neighbours.
    const moved = squares(page, inside, 8, (dot) => greyAt(out, dot) - greyAt(page, dot));
    expect(Math.max(...moved) - Math.min(...moved)).toBeLessThan(25);
  });

  it('stays a dark bar with white words on it, in black and white too', () => {
    const [ground, words] = [dots(page, BAR, (dot) => page.data[dot * 4] === 30), dots(page, BAR, (dot) => page.data[dot * 4] === 255)];
    for (const light of [LAMP, PHONE]) {
      const seen = lit.under(page, light);
      const out = cleaned(seen, 'colour');
      colourOf(out, ground).forEach((n, i) => expect(Math.abs(n - [30, 50, 90][i]!)).toBeLessThan(28));
      const bw = cleaned(seen, 'black');
      expect(share(ground, black(bw))).toBeGreaterThan(0.97);
      expect(share(words, white(bw))).toBeGreaterThan(0.9);
    }
  });

  it('stays what it is when it fills the page', () => {
    const night = lit.sheet(W, H);
    lit.picture(night, [0, 0, 1, H / W], 230, 3);
    const seen = lit.under(night, { noise: 3 });
    const out = cleaned(seen, 'colour');
    expect(together(out, night, ALL)).toBeGreaterThan(0.95);
    const bw = cleaned(seen, 'black');
    expect(share(dots(bw, ALL), black(bw))).toBeGreaterThan(0.1);
    expect(share(dots(bw, ALL), black(bw))).toBeLessThan(0.95);
  });

  it('does not hide the shadow that falls on it and on the page', () => {
    const album = lit.sheet(W, H);
    const place: lit.Place = [0.05, 0.4, 0.9, 0.65];
    lit.picture(album, place, 230, 3);
    const bare = paperOf(album).filter((dot) => greyAt(album, dot) === 255 && ((dot / W) | 0) < 0.38 * W);
    for (const look of LOOKS) expect(share(bare, white(cleaned(lit.under(album, PHONE), look))), look).toBeGreaterThan(0.98);
  });

  it('has no white line in black and white where two dark parts meet', () => {
    const cover = lit.letter(W, H);
    lit.bar(cover, [0, 0, 1, 0.3], [70, 84, 110]);
    lit.bar(cover, [0, 0.3, 1, 0.3], [22, 24, 30]);
    lit.write(cover, 'on the road', 0.1, 0.05, 0.06, lit.WHITE);
    const out = cleaned(lit.under(cover, LAMP), 'black');
    expect(share(dots(cover, [0.02, 0.2, 0.96, 0.38]), black(out))).toBeGreaterThan(0.999);
  });

  it('keeps black words on a grey box, and white ones on a darker box', () => {
    for (const [ground, ink] of [[200, 20], [150, 20], [110, 250], [60, 250]] as const) {
      const box: lit.Place = [0.1, 0.3, 0.8, 0.2];
      const boxed = lit.sheet(W, H);
      lit.lines(boxed, [0.1, 0.6, 0.8, 0.6], 0.02);
      lit.bar(boxed, box, [ground, ground, ground]);
      lit.lines(boxed, [0.12, 0.32, 0.76, 0.16], 0.02, { ink: [ink, ink, ink] });
      const out = cleaned(lit.under(boxed, LAMP), 'black');
      const [words, rest] = [dots(boxed, box, (dot) => boxed.data[dot * 4] === ink), paperlike(boxed, box, ground)];
      expect(share(words, ink < 128 ? black(out) : white(out)), `words on ${ground}`).toBeGreaterThan(0.9);
      expect(share(rest, ink < 128 ? white(out) : black(out)), `box of ${ground}`).toBeGreaterThan(0.98);
    }
  });

  it('keeps the number in a shaded field of a form, however small the field', () => {
    const MM = 1 / 210;
    const fields = [[14, 6], [20, 6], [40, 8], [80, 10]] as const;
    for (const ground of [205, 170, 150]) {
      const form = lit.letter(W, H);
      lit.bar(form, [0.05, 0.5, 0.95, 0.36], lit.WHITE);
      const places = fields.map(([w, h], i): lit.Place => [0.4, 0.53 + i * 0.08, w * MM, h * MM]);
      for (const place of places) {
        lit.bar(form, place, [ground, ground, ground]);
        lit.write(form, '375', 0.41, place[1] + place[3] / 2 - 0.0068, 0.0135, [20, 20, 20]);
      }
      const empty: lit.Place = [0.1, 0.8, 50 * MM, 10 * MM];
      lit.bar(form, empty, [ground, ground, ground]);
      const out = cleaned(lit.under(form, LAMP), 'black');
      expect(share(paperlike(form, empty, ground), white(out)), `nothing in shade ${ground}`).toBeGreaterThan(0.95);
      places.forEach((place, i) => {
        const about = `${fields[i]} mm in shade ${ground}`;
        expect(share(paperlike(form, place, ground), white(out)), about).toBeGreaterThan(0.95);
        expect(share(dots(form, place, (dot) => form.data[dot * 4] === 20), black(out)), `number in ${about}`).toBeGreaterThan(0.9);
      });
    }
  });

  it('stays a plain band at the edge of the page, in every look', () => {
    // A letterhead or a footer in grey is no shadow: its edge is sharp and runs along the edge of the page.
    for (const [place, ground, ink] of [[[0, 1.25, 1, 1], 85, null], [[0, 0, 1, 0.06], 150, 20], [[0, 0, 0.08, 2], 190, null], [[0, 1.3, 1, 1], 128, 250]] as const) {
      const banded = lit.letter(W, H);
      lit.bar(banded, place, [ground, ground, ground + 6]);
      if (ink) lit.write(banded, 'call 555 0137', 0.1, place[1] + 0.02, 0.018, [ink, ink, ink]);
      const band = dots(banded, place, (dot) => banded.data[dot * 4 + 2] === ground + 6);
      const seen = lit.under(banded, LAMP);
      for (const look of ['colour', 'grey'] as const) {
        const out = cleaned(seen, look);
        expect(Math.abs(mean(band.map((dot) => greyAt(out, dot))) - ground), `${place} ${ground} ${look}`).toBeLessThan(25);
      }
    }
  });

  it('does not explode into noise on a page without paper', () => {
    const sky = lit.sheet(W, H, [14, 16, 26]);
    const board = lit.letter(W, H, { tint: [58, 74, 66], ink: [205, 208, 200] });
    for (const [dark, noise] of [[sky, 5], [board, 5]] as const) {
      const seen = lit.under(dark, { noise });
      const quiet = dots(dark, ALL, (dot) => dark.data[dot * 4] === dark.data[0]);
      const rough = (of: Pixels) => spread(quiet.map((dot) => greyAt(of, dot)));
      const out = cleaned(seen, 'colour');
      expect(rough(out) / rough(seen)).toBeLessThan(1.4);
      expect(mean(quiet.map((dot) => greyAt(out, dot)))).toBeLessThan(100);
      expect(share(quiet, white(cleaned(seen, 'black')))).toBeLessThan(0.02);
    }
    const chalk = cleaned(lit.under(board, { noise: 5 }), 'black');
    expect(share(dots(board, ALL, (dot) => board.data[dot * 4] === 205), white(chalk))).toBeGreaterThan(0.95);
  });
});

describe('black and white', () => {
  const page = lit.letter(W, H);

  it('knows no other shade, and has no specks', () => {
    const { data, width } = cleaned(lit.under(page, { ...PHONE, noise: 4 }), 'black');
    let specks = 0;
    for (let at = 0; at < data.length; at += 4) {
      if ((data[at] !== 0 && data[at] !== 255) || data[at] !== data[at + 1] || data[at] !== data[at + 2]) throw new Error(`Shade ${data[at]}`);
      if (data[at] === 0 && [-4, 4, -width * 4, width * 4, -width * 4 - 4, 4 - width * 4, width * 4 - 4, width * 4 + 4].every((step) => data[at + step] !== 0)) specks++;
    }
    expect(specks).toBe(0);
  });

  it('keeps thin strokes whole', () => {
    const lined = lit.sheet(W, H);
    for (let i = 0; i < 20; i++) lit.line(lined, [0.1, 0.1 + i * 0.06, 0.8, 0.01], 0.0011);
    const out = cleaned(lit.under(lined, PHONE), 'black');
    for (let i = 0; i < 20; i++)
      for (let x = Math.round(0.11 * W); x < 0.89 * W; x++) {
        const y = Math.round((0.1 + i * 0.06 + (x / W - 0.1) * 0.0125) * W);
        if (![-2, -1, 0, 1, 2].some((step) => out.data[((y + step) * W + x) * 4] === 0)) throw new Error(`Line ${i} is broken at ${x}`);
      }
  });

  it('is packed into one bit for each dot', () => {
    const { data } = lit.sheet(10, 2);
    for (const dot of [0, 2, 9, 11, 18]) data.fill(0, dot * 4, dot * 4 + 3);
    expect([...bitsOf({ width: 10, height: 2, data })]).toEqual([0b10100000, 0b01000000, 0b01000000, 0b10000000]);
    const [empty, dot] = [lit.sheet(8, 1), lit.sheet(1, 1, [0, 0, 0])];
    expect([...bitsOf(empty)]).toEqual([0]);
    expect([...bitsOf(dot)]).toEqual([128]);
  });
});

describe('any size', () => {
  it('looks alike small and large', () => {
    const [large, small] = [lit.letter(1750, 2475), { width: 700, height: 990 }];
    lit.picture(large, [0.5, 0.6, 0.4, 0.3], 150);
    lit.bar(large, [0, 0, 1, 0.05], [30, 50, 90]);
    const seen = lit.under(large, PHONE);
    const preview = scaleDown(rasterOf(seen), small.width, small.height);
    for (const look of LOOKS) {
      const [first, then] = [cleaned(preview, look), scaleDown(rasterOf(cleaned(seen, look)), small.width, small.height)];
      const all = dots(first, ALL);
      expect(mean(all.map((dot) => Math.abs(greyAt(first, dot) - greyAt(then, dot)))), look).toBeLessThan(look === 'black' ? 12 : 5);
      // Nor does a larger area come out in another tone.
      const apart = squares(first, [0, 0, 1, 990 / 700], 20, (dot) => greyAt(first, dot) - greyAt(then, dot));
      expect(Math.max(...apart.map(Math.abs)), look).toBeLessThan(look === 'black' ? 40 : 12);
    }
  });

  it('copes with the smallest and the narrowest pages', () => {
    for (const [width, height] of [[1, 1], [1, 60], [60, 1], [2, 3], [7, 5], [3, 900], [40, 40], [300, 3508]] as const) {
      const seen = lit.under(lit.sheet(width, height), { from: LAMP.from! });
      seen.data[3] = 77;
      for (const look of LOOKS) {
        const out = cleaned(seen, look);
        expect(share(dots(out, [0, 0, 1, height / width]), white(out)), `${width} ${height} ${look}`).toBeGreaterThan(0.95);
        expect(out.data[3]).toBe(77);
      }
    }
  });

  it('reads a long receipt', () => {
    const receipt = lit.sheet(300, 3508);
    lit.lines(receipt, [0.06, 0.1, 0.88, 11.4], 0.06, { ink: [120, 118, 130] });
    const print = likeness(cleaned(lit.under(receipt, { ...PHONE, noise: 1.5 }), 'black'), receipt, { dark: 190 });
    expect(print.found).toBeGreaterThan(0.98);
    expect(print.right).toBeGreaterThan(0.98);
  });
});

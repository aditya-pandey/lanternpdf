import { PDFName } from '@cantoo/pdf-lib';
import { zlibSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { guide } from '../fixtures/reading.ts';
import { faxed, faxPage } from '../src/engine/fax.ts';
import { bytesSource, type Pdfium, type Pixels } from '../src/engine/pdfium.ts';
import { inspect } from '../src/engine/scrub.ts';
import { untidy } from '../src/export/verify.ts';
import { packed, picturesOf } from './shrink.shared.ts';
import { exported, loadEngine } from './tools.ts';

interface Picture {
  bits: Uint8Array;
  width: number;
  height: number;
}

let engine: Pdfium;
let letters: Picture;
/** Letters, and a photo that has become specks. */
let mixed: Picture;
beforeAll(async () => {
  engine = await loadEngine();
  [mixed, letters] = [await printed(1), await printed(2)];
});

/** One bit for each dot, 1 is black, rows start on a whole byte. */
function drawn(width: number, height: number, isBlack: (x: number, y: number) => boolean): Picture {
  const row = Math.ceil(width / 8);
  const bits = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (isBlack(x, y)) bits[y * row + (x >> 3)]! |= 128 >> (x & 7);
  return { bits, width, height };
}

/** Numbers from 0 to 1 in no order, the same every time. */
function dice(seed: number): () => number {
  let state = seed;
  return () => (state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
}

/** The first dot that is not what it was, or null. */
function wrongDot({ bits, width, height }: Picture, seen: Pixels | null): string | null {
  if (seen?.width !== width || seen.height !== height) return 'another size';
  const dots = new Uint32Array(seen.data.buffer);
  const row = Math.ceil(width / 8);
  for (let y = 0, at = 0; y < height; y++) {
    for (let x = 0; x < width; x++, at++) if (dots[at] !== (bits[y * row + (x >> 3)]! & (128 >> (x & 7)) ? 0xff000000 : 0xffffffff)) return `${x}, ${y}`;
  }
  return null;
}

/** What PDFium reads out of each picture on a page, dot for dot. */
function pictureIn(file: Uint8Array, page = 0): Pixels | null {
  const pdf = engine.open(bytesSource(file));
  let found: Pixels | null = null;
  pdf.eachShown(page, ({ pixels, draw }) => (found = draw(pixels.width, pixels.height)));
  pdf.close();
  return found;
}

/** The page as the screen would show it, with exactly as many dots as its picture has. */
function pageOf(file: Uint8Array, { width, height }: Picture): Pixels {
  const pdf = engine.open(bytesSource(file));
  const seen = pdf.render(0, width, height);
  pdf.close();
  return seen;
}

const A4 = { width: 595.28, height: 841.89 };
/** At 300 dots per inch. */
const paged = (picture: Picture) => faxPage({ width: (picture.width * 72) / 300, height: (picture.height * 72) / 300 }, picture);
const wrongBack = (picture: Picture) => wrongDot(picture, pictureIn(paged(picture)));

/** A4 with real letters at 300 dots per inch, cut into black and white. Their edges are ragged, as they are after a photo. */
async function printed(page: number): Promise<Picture> {
  const pdf = engine.open(bytesSource(await guide()));
  const { width, height, data } = pdf.render(page, 2480, 3508);
  pdf.close();
  const roll = dice(3);
  return drawn(width, height, (x, y) => data[(y * width + x) * 4]! + (roll() - 0.5) * 80 < 128);
}

describe('packing black and white like a fax', () => {
  it('writes the bits that the standard asks for', () => {
    const hex = (picture: Picture) => Buffer.from(faxed(picture.bits, picture.width, picture.height)).toString('hex');
    // A white row under a white one is a single 1. The end is twice eleven zeros and a one, filled up to a whole byte.
    expect(hex(drawn(8, 1, () => false))).toBe('80080080');
    // 3 white, 2 black and 3 white: 001 1000 11, then the right edge lies where it was: 1.
    expect(hex(drawn(8, 1, (x) => x === 3 || x === 4))).toBe('31c0040040');
  });

  it('brings back every run from 0 to 2700 in both colours', () => {
    // Under a white row nothing is where it was, so both runs have to be spelt out. The last rows are there for the longest white and the shortest black.
    const runs = drawn(2710, 5407, (x, y) => (y < 5403 ? y % 2 === 1 && x >= y >> 1 && x < 2700 : y === 5404 ? x >= 2700 : y === 5405 && x >= 5));
    expect(wrongBack(runs)).toBeNull();
  });

  it('brings back runs of many times the longest code', () => {
    const ends = [2559, 2560, 2561, 2623, 2624, 5119, 5120, 5121, 7679, 7680, 7743, 7744, 9000];
    expect(wrongBack(drawn(9010, ends.length * 4, (x, y) => (y % 4 === 1 && x < ends[y >> 2]!) || (y % 4 === 3 && x >= ends[y >> 2]!)))).toBeNull();
  });

  it('brings back every width, whatever is in it', () => {
    for (let width = 1; width <= 40; width++) {
      const roll = dice(width);
      const kinds: ((x: number, y: number) => boolean)[] = [
        () => roll() < 0.5, () => roll() < 0.1, () => roll() < 0.9, (x, y) => (x + y) % 2 === 0, (x) => x % 2 === 0, () => false, () => true, (x, y) => x === width - 1 && y === 9,
      ];
      for (const [kind, isBlack] of kinds.entries()) {
        const picture = drawn(width, 23, isBlack);
        const file = paged(picture);
        expect([width, kind, wrongDot(picture, pictureIn(file)), wrongDot(picture, pageOf(file, picture))]).toEqual([width, kind, null, null]);
      }
    }
  });

  it('brings back large pages of specks, squares, slopes and rows that repeat', () => {
    const roll = dice(7);
    const kinds: ((x: number, y: number) => boolean)[] = [
      () => roll() < 0.5, () => roll() < 0.02, (x, y) => ((x >> 3) + (y >> 3)) % 2 === 0, (x, y) => (x + y * 3) % 50 < 9, (x, y) => (x - y * 2 + 9000) % 50 < 20, (x, y) => (x * (1 + (y >> 6))) % 97 < 30,
    ];
    for (const [kind, isBlack] of kinds.entries()) expect([kind, wrongBack(drawn(1003, 700, isBlack))]).toEqual([kind, null]);
  });

  it('pays no heed to the bits after the end of a row', () => {
    const picture = drawn(13, 5, (x, y) => (x * y) % 3 === 1);
    // Black that begins right behind the end does no harm. Black after a gap would.
    for (const extra of [7, 2, 5]) expect(faxed(picture.bits.map((byte, i) => (i % 2 ? byte | extra : byte)), 13, 5)).toEqual(faxed(picture.bits, 13, 5));
  });

  it('packs a page of letters far smaller than the usual way, and shows it dot for dot', () => {
    expect(faxed(letters.bits, letters.width, letters.height).length).toBeLessThan(zlibSync(letters.bits, { level: 9 }).length * 0.7);
    for (const picture of [letters, mixed]) {
      const file = faxPage(A4, picture);
      expect(wrongDot(picture, pictureIn(file))).toBeNull();
      // Not one dot wider, which would blur small print.
      expect(wrongDot(picture, pageOf(file, picture))).toBeNull();
    }
  });
});

/** Two such pages in one file. */
function two(...pictures: [Picture, Picture]): Uint8Array {
  const pdf = engine.create();
  for (const one of pictures) {
    const page = engine.open(bytesSource(faxPage(A4, one)));
    pdf.importPages(page, [0]);
    page.close();
  }
  const bytes = pdf.save();
  pdf.close();
  return bytes;
}

describe('a page of nothing but specks', () => {
  it('takes no more room than its plain dots, shows each of them, and passes the export check', async () => {
    const roll = dice(11);
    const specks = drawn(1240, 1754, () => roll() < 0.4);
    expect(faxed(specks.bits, specks.width, specks.height).length).toBeGreaterThan(specks.bits.length * 2);
    const file = faxPage(A4, specks);
    expect(file.length).toBeLessThan(specks.bits.length * 1.02 + 1000);
    expect(wrongDot(specks, pictureIn(file))).toBeNull();
    expect(wrongDot(specks, pageOf(file, specks))).toBeNull();
    const { bytes, problems, difference } = await exported(engine, two(letters, specks));
    expect([problems, difference]).toEqual([[], 0]);
    expect(wrongDot(specks, pictureIn(bytes, 1))).toBeNull();
  });
});

describe('a page made of such a picture', () => {
  const small = drawn(400, 300, (x, y) => (x * 7 + y * 3) % 310 < 80);

  it('holds the picture and nothing about where it came from', async () => {
    const file = faxPage(A4, small);
    const pdf = engine.open(bytesSource(file));
    expect([pdf.pageCount, pdf.inventory(0), pdf.text(0)]).toEqual([1, { objects: 1, images: 1, annotations: 0 }, '']);
    expect(pdf.size(0).width).toBeCloseTo(A4.width, 3);
    expect(pdf.size(0).height).toBeCloseTo(A4.height, 3);
    pdf.close();
    const structure = await inspect(file, true);
    expect(untidy(file, structure, true)).toEqual([]);
    expect([structure.info, structure.catalog]).toEqual([false, ['Type', 'Pages']]);
    // The same page is the same file, whenever it is made.
    expect(faxPage(A4, small)).toEqual(file);
  });

  it.each([false, true])('passes the export check and keeps every dot, with a black-out beside it: %s', async (blackOut) => {
    const { bytes, problems, difference } = await exported(engine, two(small, mixed), { blackOut });
    expect([problems, difference]).toEqual([[], 0]);
    expect(wrongDot(mixed, pictureIn(bytes, 1))).toBeNull();
    expect((await picturesOf(bytes)).filter(({ dict }) => dict.get(PDFName.of('Filter')) === PDFName.of('CCITTFaxDecode')).length).toBe(blackOut ? 1 : 2);
  });

  it('is left alone where there is room, and still passes for itself when it has to shrink', async () => {
    const original = faxPage(A4, mixed);
    const roomy = await packed(engine, original, original.length + 5000);
    expect([roomy.fits, roomy.softened, roomy.problems]).toEqual([true, 0, []]);
    expect(wrongDot(mixed, pictureIn(roomy.bytes))).toBeNull();
    const tight = await packed(engine, original, Math.round(original.length * 0.7));
    expect([tight.fits, tight.softened, tight.problems]).toEqual([true, 1, []]);
  });
});

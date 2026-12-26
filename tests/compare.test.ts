import { PDFDocument, PDFName, PDFNumber, PDFRawStream, StandardFonts, type PDFDict } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { asJpeg, jpegKeys, paper, scans } from '../fixtures/scans.ts';
import type { Pdfium, Pixels } from '../src/engine/pdfium.ts';
import { shrink } from '../src/export/shrink.ts';
import { compare, isAlike, worstTile } from '../src/export/compare.ts';
import { box, codec, loadEngine } from './tools.ts';
import type { Request } from '../src/export/compile.ts';

let engine: Pdfium;
let before: Uint8Array;
let after: Uint8Array;
const [WIDE, HIGH] = [900, 1125];
const request: Request = { scrub: true, pages: [{ source: 's', index: 0, turn: 0, marks: [box] }, { source: 's', index: 1, turn: 0, marks: [] }] };

/** A page with the box already painted, as the export leaves it. */
function painted(): Pixels {
  const pixels = paper(WIDE, HIGH);
  for (let y = Math.round(box.y * HIGH); y < (box.y + box.height) * HIGH; y++) {
    for (let x = Math.round(box.x * WIDE); x < (box.x + box.width) * WIDE; x++) pixels.data.set([0, 0, 0, 255], (y * WIDE + x) * 4);
  }
  return pixels;
}

beforeAll(async () => {
  engine = await loadEngine();
  const pdf = await PDFDocument.load(await scans([painted(), paper(WIDE, HIGH, 2)], [216, 270], 85), { updateMetadata: false });
  pdf.getPage(1).drawText('Words', { font: await pdf.embedFont(StandardFonts.Helvetica), x: 20, y: 20, size: 12 });
  before = await pdf.save({ updateFieldAppearances: false });
  const shrunk = await shrink(engine, before as Uint8Array<ArrayBuffer>, 160_000, codec);
  expect(shrunk.fits).toBe(true);
  after = shrunk.bytes;
}, 30_000);

const problems = async (bytes: Uint8Array, wanted = request) => (await compare(engine, before, bytes, wanted)).join(' ');
const tamper = async (change: (pdf: PDFDocument, picture: (page: number) => PDFRawStream, swap: (page: number, pixels: Pixels, quality?: number) => void) => unknown) => {
  const pdf = await PDFDocument.load(after, { updateMetadata: false });
  const xobjects = (page: number) => pdf.getPage(page).node.Resources()!.lookup(PDFName.of('XObject')) as PDFDict;
  const swap = (page: number, pixels: Pixels, quality = 60) => pdf.context.assign(xobjects(page).get(PDFName.of('Im')) as never, pdf.context.stream(asJpeg(pixels, quality), jpegKeys(pixels)));
  await change(pdf, (page) => xobjects(page).lookup(PDFName.of('Im')) as PDFRawStream, swap);
  return pdf.save({ updateFieldAppearances: false });
};

describe('the check after packing harder catches', () => {
  it('nothing in a good file', async () => expect(await problems(after)).toBe(''));

  it('a lost or added page', async () => {
    expect(await problems(await tamper((pdf) => pdf.removePage(1)))).toContain('Pages were lost.');
    expect(await problems(await tamper((pdf) => pdf.addPage([10, 10])))).toContain('Pages were lost.');
  });

  it('any change to text, drawings, pages and fonts', async () => {
    const changed = /^\d+ things changed that are not pictures\./;
    expect(await problems(await tamper((pdf) => pdf.getPage(1).node.set(PDFName.of('Rotate'), PDFNumber.of(90))))).toMatch(changed);
    expect(await problems(await tamper((pdf) => pdf.getPage(1).node.set(PDFName.of('Contents'), pdf.context.register(pdf.context.stream('q 216 0 0 270 0 0 cm /Im Do Q')))))).toMatch(/things changed that are not pictures/);
    expect(await problems(await tamper((pdf) => pdf.getPage(0).drawRectangle({ x: 1, y: 1, width: 1, height: 1 })))).toMatch(/things changed that are not pictures/);
  });

  it('a new key on a picture, a note and a title', async () => {
    expect(await problems(await tamper((_pdf, picture) => picture(1).dict.set(PDFName.of('Interpolate'), PDFName.of('true'))))).toContain('1 things changed');
    expect(await problems(await tamper((pdf) => pdf.setTitle('Report on somebody')))).toContain('title or author');
    expect(await problems(await tamper((pdf) => pdf.context.register(pdf.context.stream('left over'))))).toContain('unused objects');
  });

  type Change = (own: number[], x: number, y: number, dot: (x: number, y: number) => number[]) => number[];
  const off: Record<string, Change> = {
    'is too light': (own) => own.map((v) => v * 0.8 + 51),
    'is a little too dark': (own) => own.map((v) => v * 0.92),
    'has red and blue swapped': (own) => [...own].reverse(),
    'is mirrored': (_own, x, y, dot) => dot(WIDE - 1 - x, y),
    'has one stamp less': (own, x, y) => (Math.abs(Math.hypot(x - WIDE * 0.7, y - HIGH * 0.75) - WIDE * 0.12) < 9 ? [246, 242, 230] : own),
  };
  const fault = 'Page 2 has a picture that does not look like the original.';
  const withPicture = async (pixels: Pixels) => problems(await tamper((_pdf, _picture, swap) => swap(1, pixels)));
  it.each(Object.keys(off))('a picture that %s', async (name) => {
    const pixels = paper(WIDE, HIGH, 2);
    const old = pixels.data.slice();
    const dot = (x: number, y: number) => [...old.subarray((y * WIDE + x) * 4, (y * WIDE + x) * 4 + 3)];
    for (let y = 0; y < HIGH; y++) for (let x = 0; x < WIDE; x++) pixels.data.set(off[name]!(dot(x, y), x, y, dot), (y * WIDE + x) * 4);
    expect(await withPicture(pixels)).toContain(fault);
  });
  it('a large part of the page that is off a little less than a small one may be', async () => {
    const part = async (by: number[]) => {
      const pixels = paper(WIDE, HIGH, 2);
      for (let y = 600; y < 900; y++) for (let x = 100; x < 400; x++) for (const c of [0, 1, 2]) pixels.data[(y * WIDE + x) * 4 + c]! -= by[c]!;
      return withPicture(pixels);
    };
    expect(await part([10, 10, 10])).toBe('');
    expect(await part([14, 14, 14])).toBe('Page 2 does not look like the original.'); // light
    expect(await part([0, 0, 30])).toBe('');
    expect(await part([0, 0, 41])).toBe('Page 2 does not look like the original.'); // colour
  });
  it('a picture of something else, but not the same one written once more', async () => {
    expect(await withPicture(paper(WIDE, HIGH, 5))).toContain(fault);
    expect(await withPicture(paper(WIDE, HIGH, 2))).toBe('');
  });

  const plain = (colour: number[]): Pixels => ({ width: 40, height: 40, data: new Uint8ClampedArray(40 * 40 * 4).map((_, i) => [...colour, 255][i % 4]!) });

  it('each way in which a picture can be off, by itself', () => {
    const grey = plain([120, 120, 120]);
    /** One tile of another colour on a page that is right everywhere else. */
    const spot = (colour: number[]) => {
      const pixels = plain([120, 120, 120]);
      for (let y = 4; y < 8; y++) for (let x = 8; x < 12; x++) pixels.data.set(colour, (y * 40 + x) * 4);
      return pixels;
    };
    expect(isAlike(grey, plain([128, 128, 128]))).toBe(true);
    expect(isAlike(grey, spot([134, 134, 134]))).toBe(true);
    expect(isAlike(grey, spot([138, 138, 138]))).toBe(false); // too light in one place
    expect(isAlike(grey, spot([120, 120, 160]))).toBe(true);
    expect(isAlike(grey, spot([120, 120, 168]))).toBe(false); // too blue in one place
    expect(isAlike(grey, plain([133, 133, 133]))).toBe(false); // a little off everywhere
    // A line that moved by one small tile: the light in every large tile stays the same.
    const line = (at: number) => {
      const pixels = plain([255, 255, 255]);
      for (let y = 0; y < 40; y++) pixels.data.set([150, 150, 150], (y * 40 + at) * 4);
      return pixels;
    };
    expect(isAlike(line(9), line(9))).toBe(true);
    expect(isAlike(line(9), line(10))).toBe(false);
    expect(isAlike(grey, undefined)).toBe(false);
  });

  it('a page that looks different although each picture is right', () => {
    const same = worstTile(plain([200, 100, 50]), plain([200, 100, 50]));
    expect([same.light, same.colour]).toEqual([0, 0]);
    const blue = worstTile(plain([200, 100, 50]), plain([200, 100, 62]));
    expect([blue.light, blue.colour]).toEqual([expect.closeTo(1.37, 2), 12]);
    const corner = plain([200, 100, 50]);
    for (let y = 33; y < 40; y++) for (let x = 33; x < 40; x++) corner.data.set([0, 0, 0], (y * 40 + x) * 4);
    expect(worstTile(plain([200, 100, 50]), corner).colour).toBeGreaterThan(30);
    expect(worstTile(plain([200, 100, 50]), corner).light).toBeGreaterThan(15);
  });

  it('a picture that is too coarse to read', async () => {
    expect(await problems(await tamper((_pdf, _picture, swap) => swap(1, paper(150, 188, 2))))).toContain('Page 2 has a picture that is too coarse to read.');
  });

  it('a black-out that is no longer black', async () => {
    expect(await problems(await tamper((_pdf, _picture, swap) => swap(0, paper(600, 750))))).toContain('Page 1 has a black-out that is not solid.');
    const thin = painted();
    // Grey instead of black, and one bright line across the box.
    const grey = painted();
    for (let i = 0; i < grey.data.length; i += 4) if (!grey.data[i] && !grey.data[i + 1] && !grey.data[i + 2]) grey.data.set([44, 44, 44], i);
    expect(await problems(await tamper((_pdf, _picture, swap) => swap(0, grey)))).toContain('Page 1 has a black-out that is not solid.');
    for (let x = 200; x < 500; x++) for (let y = 200; y < 206; y++) thin.data.set([255, 255, 255], (y * WIDE + x) * 4);
    expect(await problems(await tamper((_pdf, _picture, swap) => swap(0, thin)))).toContain('Page 1 has a black-out that is not solid.');
  });

  it('a picture that went missing, or that no page shows by itself', async () => {
    // Drawn twice before and once after, with the same objects in the file.
    const twice = async (often: number) => {
      const pdf = await PDFDocument.load(after, { updateMetadata: false });
      pdf.getPage(1).node.set(PDFName.of('Contents'), pdf.context.register(pdf.context.stream('q 200 0 0 200 0 0 cm /Im Do Q '.repeat(often))));
      return pdf.save({ updateFieldAppearances: false });
    };
    expect(await compare(engine, await twice(2), await twice(1), request)).toContain('Page 2 lost a picture.');
    // One picture shows and the other is only used by a pattern, where nobody would see it change here.
    const pattern = async (seen: Pixels, hidden: Pixels) => {
      const pdf = await PDFDocument.load(after, { updateMetadata: false });
      const [Im, In] = [seen, hidden].map((pixels) => pdf.context.register(pdf.context.stream(asJpeg(pixels), jpegKeys(pixels))));
      const P = pdf.context.register(pdf.context.stream('q 90 0 0 90 0 0 cm /In Do Q', { Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, 90, 90], XStep: 90, YStep: 90, Resources: { XObject: { In } } } as never));
      const page = pdf.getPage(1).node;
      page.set(PDFName.of('Resources'), pdf.context.obj({ XObject: { Im }, Pattern: { P } }));
      page.set(PDFName.of('Contents'), pdf.context.register(pdf.context.stream('q 60 0 0 60 0 0 cm /Im Do Q')));
      return pdf.save({ updateFieldAppearances: false });
    };
    const [large, small, other] = [paper(90, 90), paper(80, 80), paper(90, 90, 7)];
    const hidden = '1 pictures changed that no page shows by themselves.';
    expect((await compare(engine, await pattern(large, other), await pattern(small, other), request)).join()).not.toContain(hidden);
    expect(await compare(engine, await pattern(large, other), await pattern(small, small), request)).toContain(hidden);
  });

  it('a small bright spot near the edge of a black-out, which the picture as a whole does not show', async () => {
    const spot = painted();
    for (let y = 114; y < 120; y++) for (let x = 206; x < 211; x++) spot.data.set([230, 230, 230], (y * WIDE + x) * 4);
    expect(await problems(await tamper((_pdf, _picture, swap) => swap(0, spot, 95)))).toBe('Page 1 has a black-out that is not solid.');
  });

  it('a box on a page that was turned, at the place where it lies now', async () => {
    const turned: Request = { ...request, pages: [{ ...request.pages[0]!, turn: 90 }, request.pages[1]!] };
    expect(await problems(after, turned)).toContain('Page 1 has a black-out that is not solid.');
  });
});

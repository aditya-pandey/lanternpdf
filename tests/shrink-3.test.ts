import { PDFDocument, PDFName, StandardFonts } from '@cantoo/pdf-lib';
import { unzlibSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { asJpeg, flat, jpegKeys, pagesWith, paper, scans } from '../fixtures/scans.ts';
import { changesBetween } from '../src/engine/changes.ts';
import { bytesSource, type Pdfium } from '../src/engine/pdfium.ts';
import { packed, picturesOf, widthsOf } from './shrink.shared.ts';
import type { Codec } from '../src/export/compile.ts';
import { box, codec, findSecret, loadEngine } from './tools.ts';

let engine: Pdfium;
beforeAll(async () => void (engine = await loadEngine()));

describe('packing a file to a size', () => {
  it('keeps one copy of a picture that many pages share, as sharp as its largest use needs', async () => {
    const pixels = paper(1200, 1200);
    const original = await pagesWith((pdf) => {
      const Im = pdf.context.register(pdf.context.stream(asJpeg(pixels), jpegKeys(pixels)));
      return [30, 288, 60].map((side) => ({ size: [300, 300], draw: `q ${side} 0 0 ${side} 0 0 cm /Im Do Q`, pictures: { Im } }));
    });
    const { bytes, fits, problems, dots } = await packed(engine, original, 200_000);
    expect([fits, problems]).toEqual([true, []]);
    const widths = await widthsOf(bytes);
    expect(widths).toHaveLength(1);
    expect(Math.abs((widths[0]! / 288) * 72 - dots!)).toBeLessThan(1);
  });

  it('never makes a picture larger or changes anything else', async () => {
    const original = await scans([paper(300, 300), paper(1200, 1200, 2)], [288, 288]);
    const { finished, bytes, problems } = await packed(engine, original, 150_000);
    expect(problems).toEqual([]);
    expect((await changesBetween(finished, bytes)).others).toBe(0);
    expect((await widthsOf(bytes))[0]).toBeLessThanOrEqual(300);
  });

  it('changes no more pictures than it has to', async () => {
    const original = await scans([paper(400, 500), paper(400, 500, 2), paper(400, 500, 3)], [96, 120]);
    const all = await packed(engine, original, 1);
    expect(all.softened).toBe(3);
    // A little less than what came in, so one of the three is enough.
    const { bytes, fits, softened, problems } = await packed(engine, original, all.finished.length - 5000);
    expect([fits, softened, problems]).toEqual([true, 1, []]);
    expect(bytes.length).toBeGreaterThan(all.finished.length * 0.6);
  });

  it('hands back the very same bytes when no picture can be packed any harder', async () => {
    const { finished, bytes, fits, softened, dots } = await packed(engine, await scans([paper(300, 400), paper(300, 400, 2)], [270, 360], 8), 5000);
    expect([fits, softened, dots]).toEqual([false, 0, null]);
    expect(bytes).toBe(finished);
  });

  it('packs a picture although writing the file again would be enough', async () => {
    // Writing alone saves some bytes. The file without a packed picture is not the one that was checked.
    const original = await scans([paper(400, 500), paper(400, 500, 2)], [96, 120]);
    const { finished } = await packed(engine, original, 1_000_000);
    for (const over of [1, 30]) {
      const { bytes, fits, softened, problems } = await packed(engine, original, finished.length - over);
      expect([fits, softened, problems]).toEqual([true, 1, []]);
      expect(bytes.length).toBeLessThan(finished.length - over);
    }
  });

  it('keeps a very narrow picture readable', async () => {
    // At 80 dots per inch 5 dots would be 1.3, and a single one is too few.
    for (const wide of [5, 9, 13]) {
      const strip = paper(wide, 1200);
      const original = await pagesWith((pdf) => [{ size: [300, 300], draw: `q ${wide * 0.24} 0 0 288 0 0 cm /Im Do Q`, pictures: { Im: pdf.context.register(pdf.context.stream(asJpeg(strip, 98), jpegKeys(strip))) } }]);
      const { softened, problems } = await packed(engine, original, 1);
      expect([softened, problems]).toEqual([1, []]);
    }
  });
});

describe('a page of plain print', () => {
  // Drawn at 300 dots per inch and kept without loss, as pages with black-outs are.
  const [width, height] = [900, 1200];
  const print = Uint8Array.from({ length: width * height }, (_, i) => {
    const [x, y] = [i % width, Math.floor(i / width)];
    const letter = (Math.floor(x / 24) * 73 + Math.floor(y / 40) * 151 + Math.floor(x / 24) ** 2 * 31) % 23;
    return x % 24 < 20 && y % 40 < 28 && (((Math.floor((x % 24) / 4) * 5 + Math.floor((y % 40) / 4) * 3) * (letter + 7)) >> 3) % 3 === 0 ? 0 : 255;
  });
  const original = () => pagesWith((pdf) => [{ size: [216, 288], draw: 'q 216 0 0 288 0 0 cm /Im Do Q', pictures: { Im: pdf.context.register(pdf.context.stream(flat(print), { ...jpegKeys({ width, height }), ColorSpace: 'DeviceGray', Filter: 'FlateDecode' })) } }]);

  it('is kept in 16 greys, and only at an even share of its dots', async () => {
    const seen = new Set<number>();
    let last = Infinity;
    for (const limit of [16_000, 12_000, 9_000, 7_000, 5_000]) {
      const { bytes, fits, dots, problems } = await packed(engine, await original(), limit);
      expect(problems).toEqual([]);
      if (!fits || !dots) continue;
      const [picture] = await picturesOf(bytes);
      expect([picture!.dict.get(PDFName.of('BitsPerComponent')), picture!.dict.get(PDFName.of('Filter'))].map(String)).toEqual(['4', '/FlateDecode']);
      expect([200, 150, 120, 100, 75]).toContain(dots);
      expect(dots).toBeLessThanOrEqual(last);
      last = dots;
      seen.add(dots);
    }
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe('a very large page of plain print', () => {
  // Writing large JPEGs takes long here, and print always weighs less in greys. So a large one is only a stand-in that weighs a lot.
  const heavy = asJpeg({ width: 600, height: 600, data: new Uint8ClampedArray(600 * 600 * 4).map((_, i) => (Math.imul(i >> 2, 2654435761) >>> 24) ^ (i % 4 === 3 ? 255 : 0)) }, 100);
  const quick: Codec = { jpeg: async (pixels, quality) => (pixels.width > 100 ? heavy.slice() : codec.jpeg(pixels, quality)) };
  it('is drawn again and not blown up, although it is only at hand with fewer dots', async () => {
    // More than fits in one canvas. Large letters with sharp edges, which are easy to pack as long as nothing is blurred.
    const [width, height] = [4800, 3400];
    const rows = new Uint8Array(width * height * 3).fill(255);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x += 8) if (y % 48 < 24 && ((x >> 3) * 7 + ((x >> 6) ^ Math.floor(y / 48)) * 13 + ((y >> 3) & 1) * 5) % 11 < 3) rows.fill(0, (y * width + x) * 3, (y * width + x + 8) * 3);
    const original = await pagesWith((pdf) => [{ size: [1152, 816], draw: 'q 1152 0 0 816 0 0 cm /Im Do Q', pictures: { Im: pdf.context.register(pdf.context.stream(flat(rows, 1), { ...jpegKeys({ width, height }), Filter: 'FlateDecode' })) } }]);
    const { finished, bytes, fits, softened, dots, problems } = await packed(engine, original, 700_000, {}, quick);
    expect(finished.length).toBeGreaterThan(700_000);
    expect([fits, softened, dots, problems]).toEqual([true, 1, null, []]);
    expect(await widthsOf(bytes)).toEqual([width]);
    const [picture] = await picturesOf(bytes);
    const greys = new Set(unzlibSync(picture!.contents).subarray(0, width / 2));
    expect(greys.size).toBeLessThanOrEqual(4); // only black and white next to each other
  });
});

describe('a picture that no canvas can hold', () => {
  const strip = async (high: number, share = 0) => {
    const [width, height] = [66_000, 4];
    const rows = Uint8Array.from({ length: width * height * 3 }, (_, i) => 120 + (Math.imul(i, 2654435761) >>> 28)); // fine grain
    const original = await pagesWith((pdf) => [{ size: [600, 300], draw: `q 600 0 0 ${high} 0 0 cm /Im Do Q`, pictures: { Im: pdf.context.register(pdf.context.stream(flat(rows), { ...jpegKeys({ width, height }), Filter: 'FlateDecode' })) } }]);
    const { bytes, softened, problems } = await packed(engine, original, Math.max(1, original.length * share));
    expect(problems).toEqual([]);
    return [softened, (await widthsOf(bytes))[0]];
  };
  it('is made to fit where enough dots are left', async () => {
    expect(await strip(1, 0.8)).toEqual([1, 30_000]);
    expect(await strip(1)).toEqual([1, 18_334]);
  });
  it('stays as it is where that would be too coarse to read', async () => expect(await strip(6)).toEqual([0, 66_000]));
});

describe('a scan stored in thin strips', () => {
  it('keeps every strip readable at the last step', async () => {
    // Real letters at 300 dots per inch. A quarter of 13 rows is 3.25, and rounded down that is only 69.
    const [width, rows, strips] = [2480, 13, 24];
    const print = await PDFDocument.create({ updateMetadata: false });
    const font = await print.embedFont(StandardFonts.Helvetica);
    const page = print.addPage([595.2, 74.88]);
    let seed = 5;
    const next = (below: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % below;
    for (let y = 5; y < 74; y += 13) page.drawText(Array.from({ length: 95 }, () => 'etaoin shrdlu cmfwyp vbgkjqxz 0123456789'[next(40)]).join(''), { font, x: 20, y, size: 11 });
    const drawn = engine.open(bytesSource(await print.save()));
    const { data } = drawn.render(0, width, rows * strips);
    drawn.close();
    const high = (rows / 300) * 72;
    const grey = (n: number) => Uint8Array.from({ length: width * rows }, (_, i) => data[(n * width * rows + i) * 4 + 1]!);
    const original = await pagesWith((pdf) => [{
      size: [595.2, 74.88],
      draw: Array.from({ length: strips }, (_, n) => `q 595.2 0 0 ${high} 0 ${74.88 - (n + 1) * high} cm /I${n} Do Q`).join(' '),
      pictures: Object.fromEntries(Array.from({ length: strips }, (_, n) => [`I${n}`, pdf.context.register(pdf.context.stream(flat(grey(n)), { ...jpegKeys({ width, height: rows }), ColorSpace: 'DeviceGray', Filter: 'FlateDecode' }))])),
    }]);
    const { bytes, softened, dots, problems } = await packed(engine, original, 1);
    expect([softened > 10, dots, problems]).toEqual([true, 75, []]);
    expect(await widthsOf(bytes)).toContain(width / 4);
  });
});

describe('a page of plain print on A6', () => {
  it('has an even share of its dots at the last steps too', async () => {
    // Drawn at 300 dots per inch it is 1240 dots wide, which counts as 299.96. A quarter of that is just under 75.
    const pdf = await PDFDocument.create({ updateMetadata: false });
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage([297.64, 419.53]);
    for (let y = 20; y < 400; y += 9) page.drawText('The tenant pays the rent on the first day of each month.', { font, x: 20, y, size: 8 });
    const { dots, problems } = await packed(engine, await pdf.save(), 1, { pages: [{ source: 's', index: 0, turn: 0, marks: [{ ...box, height: 0.04 }] }] });
    expect([dots, problems]).toEqual([75, []]);
  });
});

describe('packing a file with black-outs', () => {
  it('keeps the box black and brings nothing back', async () => {
    const pdf = await PDFDocument.create({ updateMetadata: false });
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage([288, 360]);
    page.drawText('HUSHWORD', { font, x: 30, y: 280, size: 30 });
    page.drawText('In the open', { font, x: 30, y: 60, size: 20 });
    for (const [turn, limit] of [[0, 14_000], [90, 14_000]] as const) {
      const { bytes, problems } = await packed(engine, await pdf.save(), limit, { pages: [{ source: 's', index: 0, turn, marks: [box] }] });
      expect(problems).toEqual([]);
      expect(await findSecret(engine, bytes, 'HUSHWORD')).toEqual([]);
    }
  });
});

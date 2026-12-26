/** The check is the last thing between a mistake and a saved file, so here the file is wrong on purpose. */
import { decodePDFRawStream, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFString, rgb, StandardFonts } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { halves, largeSheet, oneFont } from '../fixtures/telling.ts';
import { bytesSource, type PdfDocument, type Pdfium } from '../src/engine/pdfium.ts';
import { compile, type Placed, type Request } from '../src/export/compile.ts';
import { verify } from '../src/export/verify.ts';
import { box, loadEngine, lossless } from './tools.ts';

const [WIDTH, HEIGHT] = [300, 400];
const page = (index: number, marks = index ? [] : [box]): Placed => ({ source: 's', index, turn: 0, marks });
const request: Request = { scrub: true, pages: [page(0), page(1)] };
const open = (bytes: Uint8Array) => new Map([['s', engine.open(bytesSource(bytes))]]);
const said = async (bytes: Uint8Array, wanted = request, from = sources) => (await verify(engine, bytes, wanted, from)).problems.join(' ');

let engine: Pdfium;
let sources: Map<string, PdfDocument>;
let good: Uint8Array;
beforeAll(async () => {
  engine = await loadEngine();
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const words of ['Covered words', 'Words that stay']) {
    const one = pdf.addPage([WIDTH, HEIGHT]);
    one.drawText(words, { x: 40, y: 320, size: 18, font });
    one.drawText('This line stays on the page', { x: 40, y: 200, size: 12, font });
    one.drawRectangle({ x: 40, y: 60, width: 120, height: 60, color: rgb(0.86, 0.86, 0.86) });
  }
  sources = open(await pdf.save());
  good = await compile(engine, sources, request, lossless);
});

type Raw = { width: number; height: number; data: Uint8Array };
/** Changes the finished picture of page 1. It is grey, one byte for each pixel. */
async function repainted(change: (raw: Raw) => Raw): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(good, { updateMetadata: false });
  const list = pdf.getPage(0).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict);
  const [name, ref] = list.entries()[0]!;
  const image = pdf.context.lookup(ref) as PDFRawStream;
  const size = (key: string) => image.dict.lookup(PDFName.of(key), PDFNumber).asNumber();
  const { width, height, data } = change({ width: size('Width'), height: size('Height'), data: Uint8Array.from(decodePDFRawStream(image).decode()) });
  list.set(name, pdf.context.register(pdf.context.flateStream(data, { Type: 'XObject', Subtype: 'Image', Width: width, Height: height, ColorSpace: 'DeviceGray', BitsPerComponent: 8 })));
  pdf.context.delete(ref as never);
  return pdf.save({ updateFieldAppearances: false });
}
const eachPixel = (change: (light: number, x: number, y: number) => number) => ({ width, height, data }: Raw): Raw =>
  ({ width, height, data: data.map((light, i) => change(light, (i % width) / width, Math.floor(i / width) / height)) });
const inside = (x: number, y: number) => x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height;

describe('the check accepts', () => {
  it('a good file, also when its picture was packed again', async () => {
    expect(await said(good)).toBe('');
    expect(await said(await repainted((raw) => raw))).toBe('');
  });
});

/** How deep a pixel lies inside the box, in pixels. Below 0 is outside. */
const depth = ({ width, height }: Raw, i: number) => {
  const [x, y] = [i % width, Math.floor(i / width)];
  return Math.min(x - box.x * width, (box.x + box.width) * width - 1 - x, y - box.y * height, (box.y + box.height) * height - 1 - y);
};

describe('a black-out in a photo', () => {
  it('may have colour from beside it in its rim, as every JPEG has', async () => {
    const bytes = await repainted((raw) => ({ ...raw, data: raw.data.map((light, i) => { const deep = depth(raw, i); return deep >= 0 && deep < 15 ? (i * 7) % 28 : light; }) }));
    expect(await said(bytes)).not.toContain('not solid');
  });
  it.each([['one bright pixel', 1, 90], ['a bright patch', 12, 50]])('may not have %s in its rim', async (_, size, light) => {
    const bytes = await repainted((raw) => {
      const [left, top] = [Math.ceil(box.x * raw.width) + 5, Math.round(raw.height * 0.2)];
      // As wide as asked for, but never as deep as the core.
      for (let y = top; y < top + size; y++) for (let x = left; x < left + Math.min(size, 10); x++) raw.data[y * raw.width + x] = light;
      return raw;
    });
    expect(await said(bytes)).toContain('Page 1 has a black-out that is not solid.');
  });
  it('has to be black further in', async () => {
    const bytes = await repainted((raw) => ({ ...raw, data: raw.data.map((light, i) => (depth(raw, i) > 24 ? 10 : light)) }));
    expect(await said(bytes)).toContain('Page 1 has a black-out that is not solid.');
  });
  it('that is as low as one line may not shine through either', async () => {
    const low = { ...box, y: 0.12, height: 0.018 };
    const wanted: Request = { scrub: true, pages: [page(0, [low]), page(1)] };
    const kept = good;
    good = await compile(engine, sources, wanted, lossless);
    const bytes = await repainted(eachPixel((light, x, y) => (x > low.x && x < low.x + low.width && y > low.y && y < low.y + low.height ? 13 : light)));
    expect(await said(good, wanted)).toBe('');
    good = kept;
    expect(await said(bytes, wanted)).toContain('Page 1 has a black-out that is not solid.');
  });
});

describe('the check refuses', () => {
  it.each([0.05, 0.1, 0.15])('a box that lets %f of the light through', async (part) => {
    const bytes = await repainted(eachPixel((light, x, y) => (inside(x, y) ? Math.round(255 * part) : light)));
    expect(await said(bytes)).toContain('Page 1 has a black-out that is not solid.');
  });

  it('a box with one light spot', async () => {
    const bytes = await repainted((raw) => { raw.data[Math.round(raw.height * 0.2) * raw.width + Math.round(raw.width * 0.3)] = 60; return raw; });
    expect(await said(bytes)).toContain('Page 1 has a black-out that is not solid.');
  });

  it.each([[0.01, 0], [-0.01, 0], [0, 0.01], [0, -0.01]])('a box painted a little beside its place (%f, %f)', async (x, y) => {
    const moved = { ...box, x: box.x + x, y: box.y + y };
    const bytes = await compile(engine, sources, { scrub: true, pages: [page(0, [moved]), page(1)] }, lossless);
    expect(await said(bytes)).toContain('Page 1 has a black-out that is not solid.');
  });

  it('a picture that is too coarse', async () => {
    const bytes = await repainted(({ width, height, data }) => {
      const [w, h] = [Math.round(width / 3), Math.round(height / 3)];
      return { width: w, height: h, data: Uint8Array.from({ length: w * h }, (_, i) => data[Math.min(height - 1, Math.floor(i / w) * 3) * width + Math.min(width - 1, (i % w) * 3)]!) };
    });
    expect(await said(bytes)).toContain('Page 1 is a picture that is too coarse.');
  });

  it('a picture that lost its light shades', async () => {
    const bytes = await repainted(eachPixel((light) => (light > 210 ? 255 : light)));
    expect(await said(bytes)).toBe('Page 1 does not look like the original.');
  });

  it('pixels left behind the picture', async () => {
    const bytes = await repainted(({ width, height, data }) => ({ width, height, data: Uint8Array.from([...data, ...data.subarray(0, width * 40)]) }));
    expect(await said(bytes)).toContain('Page 1 still carries hidden parts.');
  });

  it('words outside the edges of a page that was kept', async () => {
    const pdf = await PDFDocument.load(good, { updateMetadata: false });
    pdf.getPage(1).drawText('Out of sight', { x: WIDTH + 40, y: 100, font: await pdf.embedFont(StandardFonts.Helvetica) });
    expect(await said(await pdf.save())).toContain('Page 2 holds something outside its edges.');
  });

  it('a font that still lists covered digits, in another file of the same export too', async () => {
    const from = open(oneFont('Account ', '7391', 'Account and more', 'by alphabet'));
    const careless = await compile(engine, from, { scrub: true, pages: [page(1)] }, lossless);
    expect(await said(careless, { scrub: true, pages: [page(1)] }, from)).toBe('');
    const elsewhere = [page(0, [{ id: 'm', x: 0, y: 0.1, width: 1, height: 0.2 }])];
    expect(await said(careless, { scrub: true, pages: [page(1)], elsewhere }, from)).toContain('A font still lists letters that were blacked out.');
  });

  it('content from under a box, however it is packed', async () => {
    const from = open(halves['packed another way']!('HUSHWORD'));
    const careless = await compile(engine, from, { scrub: true, pages: [page(1)] }, lossless);
    expect(await said(careless, { scrub: true, pages: [page(1)], elsewhere: [page(0)] }, from)).toContain('Something from under a black-out is still in the file.');
  });

  it('a large sheet that lost its scale', async () => {
    const from = open(largeSheet('HUSHWORD'));
    const wanted: Request = { scrub: true, pages: [page(0, []), page(1, [box])] };
    const bytes = await compile(engine, from, wanted, lossless);
    expect(await said(bytes, wanted, from)).toBe('');
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
    // Twice as large on paper, so twice as many pixels each way.
    const [picture] = pdf.getPage(1).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict).values();
    expect((pdf.context.lookup(picture) as PDFRawStream).dict.lookup(PDFName.of('Width'), PDFNumber).asNumber()).toBe(3333);
    pdf.getPage(1).node.delete(PDFName.of('UserUnit'));
    expect(await said(await pdf.save(), wanted, from)).toContain('Page 2 changed its scale.');
  });
});

it('a very small page is not refused because its picture sits half a pixel off', async () => {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  for (let i = 0; i < 2; i++) {
    const small = pdf.addPage([21, 23]);
    // At this size PDFium stretches the picture by one pixel, so its lines land a little beside themselves.
    for (let x = 1; x < 20; x += 2.16) small.drawRectangle({ x, y: 2, width: 0.72, height: 19, color: rgb(0, 0, 0) });
  }
  const from = open(await pdf.save());
  const wanted: Request = { scrub: true, pages: [page(0), page(1)] };
  expect(await said(await compile(engine, from, wanted, lossless), wanted, from)).toBe('');
});

describe('small print on real paper sizes', () => {
  // As Chrome, Word and the standard itself write A4, upright and across. On these a picture as large as the page comes out one pixel wider than it is, blurred.
  // The last two are phone scans, turned here. There it is the other two edges.
  it.each([
    [594.96, 841.92, 0, 10], [595.32, 841.92, 0, 10], [595.276, 841.89, 0, 10], [841.89, 595.276, 0, 10], [612, 792, 0, 10],
    [383.254, 866.222, 270, 7], [373.779, 417.935, 180, 7],
  ])('is not refused on %d x %d, turned by %d', async (width, height, turn, size) => {
    const pdf = await PDFDocument.create({ updateMetadata: false });
    const font = await pdf.embedFont(size < 10 ? StandardFonts.Helvetica : StandardFonts.TimesRoman);
    const full = pdf.addPage([width, height]);
    const words = 'The tenant pays the rent on the first working day of each month, in full and without being asked for it. ';
    for (let y = 30; y < height - 30; y += size * 1.2) full.drawText(words.repeat(3).slice(0, Math.floor((width - 60) / size / 0.46)), { x: 30, y, size, font });
    const from = open(await pdf.save());
    const wanted: Request = { scrub: true, pages: [{ ...page(0), turn }] };
    expect(await said(await compile(engine, from, wanted, lossless), wanted, from)).toBe('');
  });
});

it('a picture with margins is not taken for the picture of a whole page', async () => {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const sheet = pdf.addPage([595, 842]);
  const { context } = pdf;
  const Im = context.register(context.flateStream(new Uint8Array(500 * 700).fill(200), { Type: 'XObject', Subtype: 'Image', Width: 500, Height: 700, BitsPerComponent: 8, ColorSpace: 'DeviceGray' }));
  sheet.node.set(PDFName.of('Resources'), context.obj({ XObject: { Im } }));
  sheet.node.set(PDFName.of('Contents'), context.register(context.stream('q 515 0 0 721 40 60 cm /Im Do Q')));
  // A note that is taken out, so the page is no longer the same as before.
  const note = context.register(context.obj({ Type: 'Annot', Subtype: 'FileAttachment', Rect: [10, 10, 30, 30], FS: { Type: 'Filespec', F: PDFString.of('a.txt') } }));
  sheet.node.set(PDFName.of('Annots'), context.obj([note]));
  const from = open(await pdf.save());
  const wanted: Request = { scrub: true, pages: [{ source: 's', index: 0, turn: 0, marks: [] }] };
  expect(await said(await compile(engine, from, wanted, lossless), wanted, from)).toBe('');
});

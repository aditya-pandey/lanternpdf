import { PDFDocument, PDFName, PDFRawStream } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { attachmentIcon, besideTheLook, brokenJpeg, sharedFieldPage, shortList, splitFont, spread, stayPages, unfinished } from '../fixtures/tricky.ts';
import { noUsage, scanContent } from '../src/engine/content.ts';
import { bytesSource, type Pdfium } from '../src/engine/pdfium.ts';
import { compile, pixelSize } from '../src/export/compile.ts';
import { readsLike } from '../src/export/look.ts';
import { verify } from '../src/export/verify.ts';
import { box, codec, exported, findSecret, loadEngine } from './tools.ts';

let engine: Pdfium;
beforeAll(async () => void (engine = await loadEngine()));
const SECRET = 'HUSHWORD';

describe('legal but unusual pages stay pages', () => {
  it.each(Object.entries(stayPages))('%s', async (_, build) => {
    for (const scrub of [true, false]) {
      const { problems, pictures, text, difference } = await exported(engine, build(), { scrub });
      expect({ problems, pictures, difference }).toEqual({ problems: [], pictures: [], difference: 0 });
      expect(text).toContain('KEEP this page');
    }
  });
  it('a page with fields, taken twice', async () => {
    expect(await exported(engine, sharedFieldPage(), { indexes: [1, 1] })).toMatchObject({ problems: [], pictures: [], difference: 0 });
  });
  it('a font whose name and operator are in different streams', async () => {
    const { problems, text } = await exported(engine, await splitFont());
    expect(problems).toEqual([]);
    expect(text).toContain('the balance due on this invoice');
  });
});

it.each([unfinished, shortList])('a page nobody can read through keeps everything, or becomes a picture to scrub it: %o', async (build) => {
  expect(await exported(engine, build(), { scrub: false })).toMatchObject({ problems: [], pictures: [], difference: 0 });
  expect(await exported(engine, build(), { scrub: true })).toMatchObject({ problems: [], pictures: [1], text: '' });
});

describe('scrubbing removes', () => {
  it.each(Object.entries(besideTheLook))('%s', async (_, build) => {
    for (const blackOut of [true, false]) {
      const { bytes, problems, pictures, text } = await exported(engine, build(SECRET), { blackOut });
      expect({ problems, pictures }).toEqual({ problems: [], pictures: [] });
      expect(text).toContain('KEEP this page');
      expect(await findSecret(engine, bytes, SECRET)).toEqual([]);
    }
  });
  it('an attached file and its icon, without being refused', async () => {
    const { bytes, problems } = await exported(engine, await attachmentIcon(SECRET));
    expect(problems).toEqual([]);
    expect(await findSecret(engine, bytes, SECRET)).toEqual([]);
  });
  it('nothing from a damaged photo, which can still be exported as it is', async () => {
    const original = await brokenJpeg();
    await expect(exported(engine, original)).rejects.toThrow(/photo is damaged.*Untick/s);
    expect((await exported(engine, original, { scrub: false })).problems).toEqual([]);
  });
});

it('finds the end of a picture inside page content the way PDFium does', () => {
  const bytes = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
  const row = 'EI /Bad Do (';
  for (const [about, data] of [
    ['/W 12 /H 1 /CS /G /BPC 8', row],
    ['/W 4 /H 1 /CS /RGB /BPC 8', row],
    ['/W 3 /H 1 /CS /Own /BPC 8', row],
    ['/W 96 /H 1 /IM true', row],
    ['/W 1 /H 1 /L 12 /F /CCF', row],
    ['/W 1 /H 1 /F [/AHx]', '4 EI 0>'],
    ['/W 1 /H 1 /F /A85', '5 EI l~>'],
    ['/W 12 /H 1 /F /RL', `\x0b${row}\x80`],
    ['/W 1 /H 1 /F /DCT', `\xff\xd8\xff\xfe\x00\x0e${row}\xff\xd9`],
    ['/W 1 /H 1 /F /Fl', `\x78\x01\x01\x0c\x00\xf3\xff${row}\x00\x00\x00\x00`],
  ] as const) {
    for (const gap of ['\n', '']) {
      const usage = noUsage();
      scanContent(bytes(`BI ${about} ID ${data}${gap}EI /Good Do`), usage);
      expect([about, [...usage.XObject]]).toEqual([about, ['Good']]);
    }
  }
  for (const cut of ['BI /W 9 /H 9 /F /Fl ID xx EI /Bad Do', 'BI /W 9', '(never closed /Bad Do', '<41 /Bad Do']) expect(() => scanContent(bytes(cut), noUsage())).toThrow();
});

it('compares pages letter by letter, in order', () => {
  expect(readsLike('the balance due\non this invoice', 'the  balance due on this invoice')).toBe(true);
  for (const now of ['the balance due on this', 'uif cbmbodf evf', 'due the balance on this invoice']) expect(readsLike('the balance due on this invoice', now)).toBe(false);
});

it('keeps pictures of pages sharp: 300 dpi, text without loss, photos as JPEG, and a limit for huge sheets', async () => {
  const image = async (original: Uint8Array) => {
    const sources = new Map([['s', engine.open(bytesSource(original))]]);
    const pdf = await PDFDocument.load(await compile(engine, sources, { scrub: true, pages: [{ source: 's', index: 0, turn: 0, marks: [box] }] }, codec));
    const found = pdf.context.enumerateIndirectObjects().flatMap(([, o]) => (o instanceof PDFRawStream && o.dict.has(PDFName.of('Width')) ? [o.dict] : []))[0]!;
    return ['Width', 'Height', 'Filter', 'ColorSpace'].map((key) => String(found.get(PDFName.of(key))));
  };
  expect(await image(spread(SECRET, false))).toEqual(['1667', '2083', '/FlateDecode', '/DeviceGray']);
  let seed = 1;
  const noise = Uint8ClampedArray.from({ length: 250 * 250 * 4 }, (_, i) => (i % 4 === 3 ? 255 : (seed = (seed * 16807) % 2147483647) % 256));
  const photo = engine.create();
  photo.addImagePage({ width: 60, height: 60 }, { pixels: { width: 250, height: 250, data: noise } });
  expect(await image(photo.save())).toEqual(['250', '250', '/DCTDecode', '/DeviceRGB']);
  const a0 = pixelSize({ width: 2384, height: 3370 }, 36_000_000);
  expect(a0.width * a0.height).toBeLessThan(36_010_000);
});

import { PDFDocument, PDFName, PDFRawStream, PDFRef, StandardFonts } from '@cantoo/pdf-lib';
import { beforeAll, expect, it } from 'vitest';
import { asJpeg, flat, jpegKeys, paper } from '../fixtures/scans.ts';
import { changesBetween } from '../src/engine/changes.ts';

const N = PDFName.of;
let before: Uint8Array;
beforeAll(async () => {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const page = pdf.addPage([200, 200]);
  page.drawText('Rent', { font: await pdf.embedFont(StandardFonts.Helvetica) });
  page.drawImage(await pdf.embedJpg(asJpeg(paper(64, 64))));
  before = await pdf.save({ updateFieldAppearances: false });
});
async function changed(change: (pdf: PDFDocument, picture: [PDFRef, PDFRawStream], content: [PDFRef, PDFRawStream]) => void): Promise<number> {
  const pdf = await PDFDocument.load(before, { updateMetadata: false });
  const streams = pdf.context.enumerateIndirectObjects().filter((entry): entry is [PDFRef, PDFRawStream] => entry[1] instanceof PDFRawStream);
  const isPicture = ([, { dict }]: [PDFRef, PDFRawStream]) => dict.get(N('Subtype')) === N('Image');
  change(pdf, streams.find(isPicture)!, streams.find((s) => !isPicture(s) && !s[1].dict.has(N('Type')))!);
  return (await changesBetween(before, await pdf.save({ updateFieldAppearances: false }))).others;
}

it('sees nothing when only a picture was packed in another way', async () => {
  expect(await changed(() => {})).toBe(0);
  const small = paper(20, 20);
  expect(await changed((pdf, [ref]) => pdf.context.assign(ref, pdf.context.stream(asJpeg(small), jpegKeys(small))))).toBe(0);
});

it('sees every other change', async () => {
  // An object nobody leads to, one that is gone, other text, and another way to show the picture.
  expect(await changed((pdf) => void pdf.context.register(pdf.context.obj(['more'])))).toBe(1);
  expect(await changed((pdf, _, [ref]) => pdf.context.delete(ref))).toBe(1);
  expect(await changed((pdf, _, [ref, { dict, contents }]) => pdf.context.assign(ref, PDFRawStream.of(dict, contents.map((b, i) => (i === 40 ? b ^ 1 : b)))))).toBe(1);
  expect(await changed((_, [, { dict }]) => dict.set(N('Interpolate'), dict.context.obj(true)))).toBe(1);
  expect(await changed((pdf, [ref, { contents }]) => pdf.context.assign(ref, pdf.context.stream(contents)))).toBe(1);
  expect(await changed((pdf) => pdf.getPage(0).setSize(199, 200))).toBe(1);
});

it('sees when the same bytes are to be read in another way', async () => {
  expect(await changed((pdf, [, { dict }]) => dict.set(N('Decode'), pdf.context.obj([1, 0, 1, 0, 1, 0])))).toBe(1);
  expect(await changed((_, [, { dict }]) => dict.set(N('Width'), dict.context.obj(32)))).toBe(1);
});

it('sees what is put into a new picture besides its dots', async () => {
  const rows = new Uint8Array(20 * 10 * 3).fill(90);
  const keys = { Type: 'XObject', Subtype: 'Image', Width: 20, Height: 10, BitsPerComponent: 8, ColorSpace: 'DeviceRGB', Filter: 'FlateDecode' };
  const packed = (data: Uint8Array, more: object = {}) => changed((pdf, [ref]) => pdf.context.assign(ref, pdf.context.stream(data, { ...keys, ...more } as never)));
  expect(await packed(flat(rows))).toBe(0);
  expect(await packed(new Uint8Array([...flat(rows), ...Buffer.from('a secret')]))).toBe(1);
  expect(await packed(flat(new Uint8Array([...rows, 1, 2, 3])))).toBe(1);
  expect(await packed(flat(rows.slice(3)))).toBe(1);
  expect(await packed(flat(rows), { DecodeParms: { Secret: 'Words' } })).toBe(1);
  expect(await packed(flat(rows), { ColorSpace: 'DeviceCMYK' })).toBe(1);
  const small = paper(20, 10);
  const jpeg = { ...keys, Filter: 'DCTDecode' };
  expect(await packed(asJpeg(small), jpeg)).toBe(0);
  expect(await packed(new Uint8Array([...asJpeg(small), ...Buffer.from('a secret')]), jpeg)).toBe(1);
  expect(await packed(asJpeg(small), { ...jpeg, ColorSpace: 'DeviceCMYK' })).toBe(1);
});

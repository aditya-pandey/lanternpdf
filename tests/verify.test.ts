import { PDFDocument, PDFName, StandardFonts } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { hostile } from '../fixtures/hostile.ts';
import { onLayers } from '../fixtures/tricky.ts';
import { bytesSource, type PdfDocument, type Pdfium } from '../src/engine/pdfium.ts';
import { compile, type Placed, type Request } from '../src/export/compile.ts';
import { verify } from '../src/export/verify.ts';
import { box, codec, loadEngine } from './tools.ts';

let engine: Pdfium;
let source: PdfDocument;
let sources: Map<string, PdfDocument>;
let original: Uint8Array;
let good: Uint8Array;
const request: Request = {
  scrub: true,
  pages: [
    { source: 's', index: 0, turn: 0, marks: [box] },
    { source: 's', index: 1, turn: 0, marks: [] },
  ],
};

beforeAll(async () => {
  engine = await loadEngine();
  original = await hostile[0]!.build();
  source = engine.open(bytesSource(original));
  sources = new Map([['s', source]]);
  good = await compile(engine, sources, request, codec);
});

const problems = async (bytes: Uint8Array) => (await verify(engine, bytes, request, sources)).problems.join(' ');
const tamper = async (change: (pdf: PDFDocument) => unknown) => {
  const pdf = await PDFDocument.load(good, { updateMetadata: false });
  await change(pdf);
  return pdf.save({ updateFieldAppearances: false });
};

describe('the export check catches', () => {
  it('nothing in a good file', async () => expect(await problems(good)).toBe(''));

  it('a file that was never blacked out', async () => {
    const said = await problems(original);
    expect(said).toContain('Page 1 holds more than its picture');
    expect(said).toContain('Page 1 still has text');
    expect(said).toContain('Page 1 has a black-out that is not solid');
  });

  it('text slipped in behind the picture', async () => {
    const bytes = await tamper(async (pdf) => pdf.getPage(0).drawText('hidden', { font: await pdf.embedFont(StandardFonts.Helvetica), opacity: 0 }));
    expect(await problems(bytes)).toContain('Page 1 still has text');
  });

  it('a picture that is listed but never drawn', async () => {
    const bytes = await tamper((pdf) => {
      const extra = pdf.context.register(pdf.context.stream('x', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1] }));
      pdf.getPage(0).node.setXObject(PDFName.of('Spare'), extra);
    });
    expect(await problems(bytes)).toContain('Page 1 still carries hidden parts');
  });

  it('a note, a title, metadata and a left-over object', async () => {
    expect(await problems(await tamper((pdf) => pdf.getPage(0).node.addAnnot(pdf.context.register(pdf.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [0, 0, 1, 1] })))))).toContain('Page 1 still carries');
    expect(await problems(await tamper((pdf) => pdf.setTitle('Report on somebody')))).toContain('title or author');
    expect(await problems(await tamper((pdf) => pdf.getPage(1).node.set(PDFName.of('Metadata'), pdf.context.register(pdf.context.stream('x')))))).toContain('Metadata');
  });

  it('words tucked in around the picture', async () => {
    const bytes = await tamper((pdf) => pdf.getPage(0).node.set(PDFName.of('Contents'), pdf.context.register(pdf.context.stream('/Span << /ActualText (hidden) >> BDC q 400 0 0 500 0 0 cm /Im Do Q EMC'))));
    expect(await problems(bytes)).toContain('Page 1 still carries hidden parts.');
  });

  it('a layer that could be switched off, and keys of another app on a form', async () => {
    const add = (extra: object) => tamper((pdf) => pdf.getPage(1).node.setXObject(PDFName.of('Fm'), pdf.context.register(pdf.context.stream('', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1], ...extra }))));
    expect(await problems(await add({}))).toBe('Something is listed in the file but never shown.');
    expect(await problems(await add({ OC: { Type: 'OCG', Name: 'x', Usage: {} } }))).toContain('A layer in it could still be switched off.');
    expect(await problems(await add({ Mine: 1 }))).toContain('Hidden data is still there: Mine.');
  });

  it('a page with a hidden layer that was not made into a picture', async () => {
    const hidden = await onLayers['page content']!('HUSHWORD');
    const shown = Uint8Array.from(Buffer.from(Buffer.from(hidden).toString('latin1').replace('/OFF [', '/ON  ['), 'latin1'));
    const [asked, tricked] = [hidden, shown].map((file) => new Map([['s', engine.open(bytesSource(file))]])) as [typeof sources, typeof sources];
    const wanted = { scrub: true, pages: [{ source: 's', index: 1, turn: 0, marks: [] }] };
    const bytes = await compile(engine, tricked, wanted, codec);
    expect((await verify(engine, bytes, wanted, tricked)).problems).toEqual([]);
    expect((await verify(engine, bytes, wanted, asked)).problems.join(' ')).toMatch(/holds more than its picture.*hidden parts.*still has text/);
  });

  it('an update appended to the end', async () => {
    const extra = new TextEncoder().encode('\n%\nstartxref\n0\n%%EOF\n');
    expect(await problems(Uint8Array.from([...good, ...extra]))).toContain('earlier version');
  });

  it('a kept page that lost something', async () => {
    const bytes = await tamper((pdf) => pdf.getPage(1).node.set(PDFName.of('Contents'), pdf.context.register(pdf.context.stream(' '))));
    expect(await problems(bytes)).toContain('Page 2 does not look like the original');
  });

  it('pages missing or in the wrong order', async () => {
    expect(await problems(await tamper((pdf) => pdf.removePage(1)))).toContain('Expected 2 pages');
    const swapped: Request = { ...request, pages: [...request.pages].reverse() };
    expect(await problems(await compile(engine, sources, swapped, codec))).not.toBe('');
  });
});

it('interleaving two files keeps order and does not store shared fonts twice', async () => {
  const other = engine.open(bytesSource(await hostile[2]!.build()));
  const mixed = new Map([['s', source], ['o', other]]);
  const pages: Placed[] = [[1, 's'], [1, 'o'], [0, 's'], [0, 'o'], [1, 's']].map(([index, s]) => ({ source: s as string, index: index as number, turn: 0, marks: [] }));
  const out = await compile(engine, mixed, { scrub: true, pages }, codec);
  expect((await verify(engine, out, { scrub: true, pages }, mixed)).problems).toEqual([]);
  const file = engine.open(bytesSource(out));
  expect(pages.map((_, i) => file.text(i).split(/\s/)[0])).toEqual(['KEEP', 'KEEP', 'LIVETEXTSECRET', 'Page', 'KEEP']);
  file.close();
  other.close();
});

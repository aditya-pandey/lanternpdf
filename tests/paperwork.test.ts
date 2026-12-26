import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { paperwork } from '../fixtures/paperwork.ts';
import { FONT, KEEP, twoPages } from '../fixtures/tricky.ts';
import { factsOf } from '../src/engine/layers.ts';
import { bytesSource, type Pdfium } from '../src/engine/pdfium.ts';
import { exported, loadEngine } from './tools.ts';

let engine: Pdfium;
beforeAll(async () => void (engine = await loadEngine()));
const NOTHING = { signatures: false, bookmarks: false, attachments: false, adobeOnly: false, fields: [] as number[] };

describe('what a file holds that a new file cannot', () => {
  it.each(Object.keys(paperwork))('%s', async (name) => {
    const [bytes, holds] = paperwork[name]!;
    const file = engine.open(bytesSource(bytes));
    const { formFields, pictures, ...facts } = await factsOf(file);
    file.close();
    expect(facts).toEqual({ ...NOTHING, ...holds });
    expect({ formFields, pictures }).toEqual({ formFields: !!holds.fields, pictures: [] });
  });

  it('is found among more fields than a list can be handed over at once', async () => {
    const kids = Array.from({ length: 130_000 }, () => '14 0 R').join(' ');
    const file = engine.open(bytesSource(twoPages(KEEP, FONT, { 12: `<< /T (many) /Kids [${kids} 13 0 R] >>`, 13: '<< /T (a) /FT /Sig /V << /Type /Sig /Contents <30> >> >>', 14: '<< /T (b) /FT /Tx >>' }, { catalog: '/AcroForm << /Fields [12 0 R] >>', layers: '' })));
    expect((await factsOf(file)).signatures).toBe(true);
    file.close();
  });

  it('is known as well as it can be when a file is too large to read whole', () => {
    const known = (name: string) => {
      const file = engine.open(bytesSource(paperwork[name]![0]));
      const facts = file.facts();
      file.close();
      return facts;
    };
    expect(known('a signature').signatures).toBe(true);
    expect(known('an empty box for a signature').signatures).toBe(false);
    expect(known('a form only Adobe can show').adobeOnly).toBe(true);
    expect(known('a field')).toMatchObject({ formFields: true, adobeOnly: false });
  });
});

it.each(['a field', 'a signature', 'a signature inside a form', 'bookmarks', 'an attached file'])('it is really gone from the export: %s', async (name) => {
  const { bytes, problems, text } = await exported(engine, paperwork[name]![0], { scrub: false });
  expect(problems).toEqual([]);
  expect(text).toContain('KEEP this page');
  const { catalog, context } = await PDFDocument.load(bytes, { updateMetadata: false });
  for (const key of ['AcroForm', 'Outlines', 'Names', 'Perms']) expect(catalog.has(PDFName.of(key)), key).toBe(false);
  expect(context.enumerateIndirectObjects().some(([, o]) => /\/ByteRange|\/Widget/.test(o.toString()))).toBe(false);
});

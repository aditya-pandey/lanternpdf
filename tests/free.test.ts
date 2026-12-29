/** The free fonts as they come with the app: each is lent to a file and writes new letters into it. */
import { readFileSync } from 'node:fs';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { afterEach, expect, it, vi } from 'vitest';
import { edit, linesOf, type Given } from '../text/engine.js';
import { FREE } from '../src/ui/free.ts';
import { lender, standIns } from '../src/ui/lender.ts';

const NAMES: Record<string, [name: string, bold: string, italic: string, both: string]> = {
  Arimo: ['ArialMT', 'Arial-BoldMT', 'Arial-ItalicMT', 'Arial-BoldItalicMT'],
  Tinos: ['TimesNewRomanPSMT', 'TimesNewRomanPS-BoldMT', 'TimesNewRomanPS-ItalicMT', 'TimesNewRomanPS-BoldItalicMT'],
  Cousine: ['CourierNewPSMT', 'CourierNewPS-BoldMT', 'CourierNewPS-ItalicMT', 'CourierNewPS-BoldItalicMT'],
  Carlito: ['Calibri', 'Calibri-Bold', 'Calibri-Italic', 'Calibri-BoldItalic'],
  Caladea: ['Cambria', 'Cambria-Bold', 'Cambria-Italic', 'Cambria-BoldItalic'],
  Gelasio: ['Georgia', 'Georgia-Bold', 'Georgia-Italic', 'Georgia-BoldItalic'],
};
const STYLES = ['Regular', 'Bold', 'Italic', 'BoldItalic'];
/** A page with "Lamp oil" in a font that is only named, as many programs write it. */
async function page(name: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([400, 200]);
  const font = pdf.context.register(pdf.context.obj({ Type: 'Font', Subtype: 'TrueType', BaseFont: name, Encoding: 'WinAnsiEncoding', FirstChar: 32, LastChar: 126, Widths: Array.from({ length: 95 }, () => 500) }));
  sheet.node.set(PDFName.of('Resources'), pdf.context.obj({ Font: { F: font } }));
  sheet.node.set(PDFName.of('Contents'), pdf.context.register(pdf.context.stream('BT /F 12 Tf 20 150 Td (Lamp oil) Tj ET')));
  return pdf.save({ useObjectStreams: false });
}
/** Types into a file with what the lender finds, as the app does. */
async function type(name: string, text: string) {
  const bytes = await page(name);
  const [line] = linesOf(bytes, 0);
  let given: Given[] = [];
  const from = lender({}, async (fonts) => void (given = fonts));
  const change = { page: 0, at: line!.at, old: line!.text, text };
  let done = edit(bytes, [change], given);
  for (let round = 0; round < 2 && (await from.find(done.needs)); round++) done = edit(bytes, [change], given);
  return { told: done.told[0]!, fonts: [...new Set([...Buffer.from(done.bytes).toString('latin1').matchAll(/FontName ?\/[A-Z]{6}\+([\w-]+)/g)].map(([, one]) => one))], text: linesOf(done.bytes, 0)[0]!.text, note: from.close([])?.text };
}
afterEach(() => vi.unstubAllGlobals());
const near = () => vi.stubGlobal('fetch', async (url: string) => new Response(readFileSync(url.replace(/^\//, ''))));

it('are six families in four styles, each with the letters it says', () => {
  expect(FREE.map(({ family, style }) => `${family} ${style}`)).toEqual(Object.keys(NAMES).flatMap((family) => STYLES.map((style) => `${family} ${style}`)));
  for (const { spans, widths } of FREE) {
    expect(spans.length % 2).toBe(0);
    expect(spans.every((n, i) => !i || n >= spans[i - 1]!)).toBe(true);
    expect(Object.keys(widths)).toHaveLength(94);
    expect(Object.values(widths).every((w) => w > 0.1 && w < 1.5)).toBe(true);
  }
});

it('stand in by name and style, and write letters that the file cannot', async () => {
  near();
  for (const [family, names] of Object.entries(NAMES)) for (const [i, name] of names.entries()) {
    const { told, fonts, text, note } = await type(name, 'Lamp oil \u0159\u0151');
    expect({ name, told, text, fonts }).toEqual({ name, told: { ok: true, lacks: '', notes: ['close'] }, text: 'Lamp oil \u0159\u0151', fonts: [i ? `${family}-${STYLES[i]}` : expect.stringMatching(new RegExp(`^${family}(-Regular)?$`))] });
    expect(note).toContain(`Some letters come from ${family}, which looks like `);
  }
});

it('fill in for each other: every one can write the rupee sign', async () => {
  near();
  for (const [name] of Object.values(NAMES)) expect((await type(name, 'Lamp oil \u20b9 5')).told.ok).toBe(true);
  // The usual letters stay in the twin.
  const { fonts } = await type('Cambria', 'Lamp oil \u0159 \u20b9');
  expect(fonts.map((one) => one!.split('-')[0]).sort()).toEqual(['Caladea', 'Tinos']);
});

it('say when no font has a letter', async () => {
  near();
  expect((await type('Cambria', 'Lamp \u5de5')).told).toMatchObject({ ok: false, lacks: '\u5de5' });
});

it('are chosen by their letters where the name says nothing', () => {
  const like = (family: string) => FREE.find((one) => one.family === family && one.style === 'Regular')!.widths;
  const pick = (family: 'Helvetica' | 'Times', widths: Record<string, number>) => standIns({ name: 'Unknown', family, bold: false, italic: false, widths }, FREE)[0]!;
  for (const family of ['Arimo', 'Carlito']) expect(pick('Helvetica', like(family))).toMatchObject({ font: { family }, exact: false });
  for (const family of ['Tinos', 'Gelasio', 'Caladea']) expect(pick('Times', like(family))).toMatchObject({ font: { family }, exact: false });
});

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, PDFNumber } from '@cantoo/pdf-lib';
import { linesOf } from '../text/engine.js';
import { page, pdf } from '../fixtures/lines.ts';
import type { Change } from '../src/core/edits.ts';
import { Draft } from '../src/engine/draft.ts';
import { layerOf } from '../src/engine/lines.ts';
import { bytesSource, type PdfDocument, type Pdfium } from '../src/engine/pdfium.ts';
import { loadEngine } from './tools.ts';

let engine: Pdfium;
beforeAll(async () => void (engine = await loadEngine()));
const open = (bytes: Uint8Array): [PdfDocument, Draft] => {
  const file = engine.open(bytesSource(bytes));
  return [file, new Draft(engine, file, bytes)];
};
const line = (draft: Draft, index: number, text: string, changes: Change[] = [], nth = 0) => draft.shape(index, changes).lines.filter((l) => l.text === text)[nth]!;
const change = (draft: Draft, index: number, old: string, text: string, changes: Change[] = [], nth = 0): Change => ({ page: index, at: line(draft, index, old, changes, nth).at, old, text });
const textOf = (file: PdfDocument, index = 0) => layerOf(file.glyphs(index)).text;

describe('a file whose text is being changed', () => {
  const two = pdf([page(['Hello there', 'Same words', 'Same words']), page(['Another page'])]);

  it('shows the changed page alone, and the others as they are', () => {
    const [file, draft] = open(two);
    expect(draft.pageOf(0)).toEqual([file, 0]);
    const made = draft.shape(0, [change(draft, 0, 'Hello there', 'Hello, you')]);
    expect(made.told.map((t) => t.ok)).toEqual([true]);
    expect(made.lines.map((l) => l.text)).toEqual(['Hello, you', 'Same words', 'Same words']);
    const [shown, at] = draft.pageOf(0);
    expect(shown).not.toBe(file);
    expect(textOf(shown, at)).toContain('Hello, you');
    expect(draft.pageOf(1)).toEqual([file, 1]);
    // Without changes it is the page of the file again.
    draft.shape(0, []);
    expect(draft.pageOf(0)).toEqual([file, 0]);
    draft.close();
  });
  it('works in the measure of the page as it is shown, also where the points of a file are larger', async () => {
    const own = await PDFDocument.load(pdf([1, 2].map((n) => page([`Part ${n}`], { extra: 'q 0.8 g BT /F1 90 Tf 0.7071 0.7071 -0.7071 0.7071 150 200 Tm (DRAFT) Tj ET Q' }))));
    for (const one of own.getPages()) one.node.set(PDFName.of('UserUnit'), PDFNumber.of(2));
    const [file, draft] = open(await own.save());
    const [mark] = draft.watermarks();
    expect(mark!.bits[0]!.width).toBeCloseTo(file.size(0).width, 0);
    expect(draft.under(0, mark!.bits[0]!.x, mark!.bits[0]!.y, [])[0]!.text).toBe('DRAFT');
    expect(draft.clean(mark!.bits)).toEqual([0, 1]);
    draft.close();
  });
  it('makes the whole file, with the one line that was meant', () => {
    const [, draft] = open(two);
    const changes = [change(draft, 0, 'Same words', 'Other words', [], 1), change(draft, 1, 'Another page', 'The last page')];
    const bytes = draft.whole(changes);
    const out = engine.open(bytesSource(bytes));
    expect(textOf(out).split(/\s*\n/).filter(Boolean)).toEqual(['Hello there', 'Same words', 'Other words']);
    expect(textOf(out, 1)).toContain('The last page');
  });
  it('makes a change on a changed line, and says which ones no longer fit', () => {
    const [, draft] = open(two);
    const first = change(draft, 0, 'Hello there', 'Hi');
    const second = change(draft, 0, 'Hi', 'Hi again', [first]);
    expect(draft.shape(0, [first, second]).lines[0]!.text).toBe('Hi again');
    // A copy without it would look finished.
    expect(() => draft.whole([second])).toThrow(/page 1/);
  });
  it('says when nothing on a page can be changed, and why', () => {
    const [, draft] = open(pdf([{ content: '0 0 1 rg 50 50 200 200 re f' }]));
    expect(draft.shape(0, []).lines).toEqual([]);
  });
  it.each([{ turn: 90 }, { turn: 180 }, { turn: 270 }, { turn: 0, crop: [40, 300, 560, 760] as [number, number, number, number] }, { turn: 90, crop: [40, 300, 560, 760] as [number, number, number, number] }])('puts the cursor on the letters: %o', (how) => {
    const [file, draft] = open(pdf([page(['Quiet harbour'], how)]));
    const { frame: [a, b, c, d, e, f], edges, up } = draft.shape(0, []).lines[0]!;
    const { boxes, text } = layerOf(file.glyphs(0));
    const at = text.indexOf('h');
    const [x, y] = [edges[at]! + 1, up / 4];
    const [across, down] = [a * x + c * y + e, b * x + d * y + f];
    expect(across).toBeGreaterThan(boxes[at * 4]! - 1);
    expect(across).toBeLessThan(boxes[at * 4 + 2]! + 1);
    expect(down).toBeGreaterThan(boxes[at * 4 + 1]! - 1);
    expect(down).toBeLessThan(boxes[at * 4 + 3]! + 1);
  });
  it('puts a file in order that is written in an odd way', () => {
    // Its list of parts is not where the end says, as after a bad transfer.
    const cut = Uint8Array.from(Buffer.from(Buffer.from(two).toString('latin1').replace(/startxref\n\d+/, 'startxref\n9'), 'latin1'));
    expect(() => linesOf(cut, 0)).toThrow();
    const [, draft] = open(cut);
    expect(textOf(engine.open(bytesSource(draft.whole([change(draft, 0, 'Hello there', 'Repaired')]))))).toContain('Repaired');
  });
  it('leaves a protected file alone', async () => {
    const own = await PDFDocument.load(two);
    own.encrypt({ ownerPassword: 'owner', userPassword: '', permissions: { modifying: false } });
    const bytes = await own.save();
    expect(() => open(bytes)[1].shape(0, [])).toThrow(/protected/);
  });
});

describe('the check before a file goes out', () => {
  it('stops a file in which something else moved', () => {
    const [, draft] = open(pdf([page(['One', 'Two', 'Three'])]));
    const changes = [change(draft, 0, 'Two', 'Second')];
    const good = draft.whole(changes);
    const other = pdf([page(['One', 'Second', 'Thirty'])]);
    expect(() => draft.check(good, changes)).not.toThrow();
    expect(() => draft.check(other, changes)).toThrow(/page 1/);
    expect(() => draft.check(pdf([page(['One', 'Second', 'Three']), page([])]), changes)).toThrow();
  });
  // Not in the public project, because they hold parts of fonts.
  const samples = existsSync('fixtures/edits') ? readdirSync('fixtures/edits') : [];
  it.each(samples)('lets a real change through: %s', (name) => {
    const [, draft] = open(new Uint8Array(readFileSync(`fixtures/edits/${name}`)));
    const lines = draft.shape(0, []).lines.filter((l) => !l.stuck && /\w{4}/.test(l.text));
    for (const one of [lines[0]!, lines[lines.length >> 1]!, lines.at(-1)!]) {
      // Letters that the file has for certain.
      const text = one.text.split(' ').toReversed().join(' ');
      const bytes = draft.whole([{ page: 0, at: one.at, old: one.text, text }]);
      const { told } = draft.shape(0, [{ page: 0, at: one.at, old: one.text, text }]);
      expect(told[0]!.ok).toBe(true);
      // What goes out is what was on the screen.
      const [shown, at] = draft.pageOf(0);
      const [width, height] = [shown.size(at).width, shown.size(at).height].map(Math.ceil) as [number, number];
      expect(Buffer.compare(Buffer.from(engine.open(bytesSource(bytes)).render(0, width, height).data), Buffer.from(shown.render(at, width, height).data))).toBe(0);
    }
    draft.close();
  });
});

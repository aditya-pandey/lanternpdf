import { beforeAll, describe, expect, it } from 'vitest';
import { guide, turned, WAYS } from '../fixtures/reading.ts';
import { paperwork } from '../fixtures/paperwork.ts';
import { INKS, keepMarks, marksOf, mergeMarks, type Marked } from '../src/core/marker.ts';
import { signedIn } from '../src/engine/layers.ts';
import { layerOf } from '../src/engine/lines.ts';
import { bytesSource, type PdfDocument, type Pdfium } from '../src/engine/pdfium.ts';
import { rectsOf } from '../src/ui/reading.ts';
import { loadEngine } from './tools.ts';

let engine: Pdfium;
beforeAll(async () => {
  engine = await loadEngine();
});
const open = (bytes: Uint8Array) => engine.open(bytesSource(bytes));
const layer = (file: PdfDocument, index: number) => layerOf(file.glyphs(index));
const areasOf = (file: PdfDocument, index: number, words: string) => {
  const on = layer(file, index);
  const from = on.text.indexOf(words);
  expect(from).toBeGreaterThanOrEqual(0);
  return rectsOf(on, from, from + words.length).map((a) => [a.x, a.y, a.width, a.height] as [number, number, number, number]);
};

describe('marks in a PDF', () => {
  it.each(WAYS.map((way, index) => ({ ...way, index })))('lie on their words, which stay: turned $turn, cropped $crop', async ({ index }) => {
    const file = open(await turned());
    const [area] = areasOf(file, index, 'Quiet harbour');
    file.mark(index, [{ areas: [area!], ink: INKS.yellow, note: 'Fähre um 7 – ⛴' }]);
    const again = open(file.save());
    const { width, height } = again.size(index);
    const picture = again.render(index, width * 2, height * 2);
    let [inside, outside, dark] = [0, 0, 0];
    for (let y = 0; y < picture.height; y++)
      for (let x = 0; x < picture.width; x++) {
        const at = (y * picture.width + x) * 4;
        const [r, g, b] = [picture.data[at]!, picture.data[at + 1]!, picture.data[at + 2]!];
        const here = x >= area![0] * 2 - 3 && x <= (area![0] + area![2]) * 2 + 3 && y >= area![1] * 2 - 3 && y <= (area![1] + area![3]) * 2 + 3;
        const yellow = r > 200 && g > 160 && b < 120;
        if (yellow) here ? inside++ : outside++;
        if (here && r + g + b < 200) dark++;
      }
    expect(outside).toBe(0);
    expect(inside).toBeGreaterThan(area![2] * area![3] * 4 * 0.5);
    expect(dark).toBeGreaterThan(50);
    expect(layer(again, index).text).toBe(layer(file, index).text);
    expect(again.notes(index)).toEqual(['Fähre um 7 – ⛴']);
    file.close();
    again.close();
  });

  it('go into a locked file, which stays locked, and come off again', async () => {
    const file = engine.open(bytesSource(await guide(6, 'breeze')), 'breeze');
    const before = file.render(0, 200, 280).data;
    file.mark(0, [{ areas: [[50, 50, 100, 12]], ink: INKS.pink, note: 'a' }, { areas: [[50, 90, 100, 12]], ink: INKS.green, note: 'b' }]);
    const bytes = file.save();
    file.unmark(0, 2);
    expect(file.notes(0)).toEqual([]);
    expect(file.render(0, 200, 280).data).toEqual(before);
    expect(() => open(bytes)).toThrow('password');
    const again = engine.open(bytesSource(bytes), 'breeze');
    expect(again.notes(0)).toEqual(['a', 'b']);
    file.close();
    again.close();
  });

  it('are written all or not at all', async () => {
    const file = open(await guide());
    const good = { areas: [[50, 50, 100, 12]] as [number, number, number, number][], ink: INKS.blue, note: 'x' };
    expect(() => file.mark(0, [good, { ...good, areas: null as never }])).toThrow();
    expect(file.notes(0)).toEqual([]);
    file.close();
  });

  it('are known to break a signature, also one inside a form, and looking changes nothing', async () => {
    for (const [kind, signed] of [['a signature inside a form', true], ['a signature', true], ['an empty box for a signature', false]] as const) {
      const file = open(paperwork[kind]![0]);
      expect(await signedIn(file), kind).toBe(signed);
      file.close();
    }
  });

  it('leave the other pages alone', async () => {
    const file = open(await guide());
    file.mark(0, [{ areas: [[50, 50, 100, 12], [50, 70, 60, 12]], ink: INKS.blue, note: '' }]);
    const again = open(file.save());
    expect(again.notes(0)).toEqual(['']);
    expect(again.notes(1)).toEqual([]);
    expect(again.pageCount).toBe(file.pageCount);
    expect(again.chapters()).toEqual(file.chapters());
    file.close();
    again.close();
  });
});

describe('marks on this device', () => {
  const store = () => {
    const all = new Map<string, string>();
    return { all, getItem: (k: string) => all.get(k) ?? null, setItem: (k: string, v: string) => void all.set(k, v), removeItem: (k: string) => void all.delete(k) };
  };
  const one: Marked = { id: 'a', index: 2, from: 3, to: 9, areas: [[1, 2, 3, 4]], colour: 'green', note: 'x' };
  it('come back for the same file only, and go with the last one', () => {
    const at = store();
    expect(keepMarks('p', [one], at)).toBe(true);
    expect(marksOf('p', at)).toEqual([one]);
    expect(marksOf('q', at)).toEqual([]);
    keepMarks('p', [], at);
    expect(at.all.size).toBe(0);
  });
  it('that are broken are left out, and a full device says so', () => {
    const at = store();
    at.setItem('lantern-pdf-marks/p', JSON.stringify([one, { ...one, colour: 'red' }, null, { ...one, areas: [] }]));
    expect(marksOf('p', at)).toEqual([one]);
    at.setItem('lantern-pdf-marks/p', '{');
    expect(marksOf('p', at)).toEqual([]);
    expect(keepMarks('p', [one], { ...at, setItem: () => { throw new Error('full'); } })).toBe(false);
  });
});

describe('the same file in two windows', () => {
  const mark = (id: string, from: number, note = ''): Marked => ({ id, index: 0, from, to: from + 2, areas: [[0, 0, 1, 1]], colour: 'yellow', note });
  it('keeps what both of them wrote, and forgets what either took away', () => {
    const [a, b, theirs] = [mark('a', 1), mark('b', 5), mark('c', 3)];
    // Here `a` was removed and `b` changed, and the other window added `c`.
    expect(mergeMarks([a, b], [{ ...b, note: 'new' }], [a, b, theirs]).map((m) => [m.id, m.note])).toEqual([['c', ''], ['b', 'new']]);
    // The other window removed `a`, and here nothing about it changed.
    expect(mergeMarks([a], [a, b], []).map((m) => m.id)).toEqual(['b']);
  });
});

import { beforeAll, describe, expect, it } from 'vitest';
import { onLayers, shownWhileOff } from '../fixtures/tricky.ts';
import type { Source, Table } from '../src/core/recipe.ts';
import { losses } from '../src/core/words.ts';
import { Original } from '../src/engine/layers.ts';
import { bytesSource, type Pdfium, type Pixels } from '../src/engine/pdfium.ts';
import { exported, findSecret, loadEngine } from './tools.ts';

let engine: Pdfium;
beforeAll(async () => void (engine = await loadEngine()));
const SECRET = 'HUSHWORD';

/** Dark pixels below the title, where every hidden word would be. The words that may show there are paler or absent. */
const ink = ({ width, data }: Pixels) => data.subarray(width * 4 * 600).filter((v, i) => i % 4 === 0 && v < 100).length;

describe('a page with a layer that is not plainly shown becomes a picture', () => {
  it('and a note on such a layer is not drawn, although PDFium would', async () => {
    for (const how of ['a field', 'a stamp whose look has the switch']) expect(ink((await exported(engine, await onLayers[how]!(SECRET))).seen)).toBe(0);
  });
  it.each(['/P /AllOff', '/VE [/Not 6 0 R]'])('words that show because a layer is off are still seen: %s', async (rule) => {
    const { problems, pictures, seen } = await exported(engine, shownWhileOff(rule));
    expect({ problems, pictures }).toEqual({ problems: [], pictures: [1] });
    expect(ink(seen)).toBeGreaterThan(1000);
  });
});

it('says before an export which pages a hidden layer turns into pictures', async () => {
  const file = engine.open(bytesSource(await onLayers['page content']!(SECRET)));
  const original = await Original.read(file, [0, 1]);
  const pictures = [0, 1].filter((i) => original.hides(i));
  expect(pictures).toEqual([1]);
  file.close();
  const facts = { formFields: false, bookmarks: false, signatures: false, attachments: false, pictures };
  const source: Source = { id: 's', name: 'Plan.pdf', place: 0, bytes: 1, pages: [], facts };
  const table = (...indexes: number[]): Table => ({ sources: [source], items: indexes.map((index) => ({ kind: 'page', id: `${index}`, source: 's', index, turn: 0, marks: [] })), job: { scrub: true, limit: null } });
  expect(losses(table(0, 1)).map((line) => line.text)).toEqual(['Plan.pdf: page 2 is saved as a picture because of a hidden layer, so its text cannot be selected.']);
  expect(losses(table(0))).toEqual([]);
});

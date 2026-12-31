import { beforeAll, describe, expect, it } from 'vitest';
import { linkIntoTags, sameLogo, scannedSpread, spread } from '../fixtures/tricky.ts';
import { apply, emptyTable, partOf, type Op, type PageItem, type Source } from '../src/core/recipe.ts';
import { bytesSource, type Pdfium } from '../src/engine/pdfium.ts';
import { compile } from '../src/export/compile.ts';
import { requestsFor } from '../src/export/request.ts';
import { verify } from '../src/export/verify.ts';
import { box, exported, findSecret, loadEngine, lossless } from './tools.ts';

let engine: Pdfium;
beforeAll(async () => void (engine = await loadEngine()));
const SECRET = 'HUSHWORD';

describe('words from a blacked-out page cannot come back through', () => {
  it.each(['SD', 'custom key', 'long destination', 'note key'] as const)('a link: %s', async (how) => {
    const original = await linkIntoTags(SECRET, how);
    expect(await findSecret(engine, original, SECRET)).not.toEqual([]);
    const { bytes, problems, links } = await exported(engine, original, { blackOut: true });
    expect(await findSecret(engine, bytes, SECRET)).toEqual([]);
    expect(problems).toEqual([]);
    expect(links).toBe(1);
  });
  it.each([['its content', false], ['a form', true]])('the other half of a double page that shares %s', async (_, inForm) => {
    const { bytes, problems, pictures } = await exported(engine, spread(SECRET, inForm), { blackOut: true });
    expect(await findSecret(engine, bytes, SECRET)).toEqual([]);
    expect({ problems, pictures }).toEqual({ problems: [], pictures: [1] });
    // Without a black-out both halves stay real pages.
    expect((await exported(engine, spread(SECRET, inForm))).pictures).toEqual([]);
  });
});

it('the other half of a double page is also safe in a file of its own', async () => {
  const sources = new Map([['s', engine.open(bytesSource(spread(SECRET, true)))]]);
  const alone = { scrub: true, pages: [{ source: 's', index: 1, turn: 0, marks: [] }] };
  const told = { ...alone, elsewhere: [{ source: 's', index: 0, marks: [box] }] };
  const bytes = await compile(engine, sources, told, lossless);
  expect(await findSecret(engine, bytes, SECRET)).toEqual([]);
  expect(await verify(engine, bytes, told, sources)).toEqual({ problems: [], blackouts: 0, pictures: [0] });
  // The check does not take the builder's word for it.
  const leaking = await compile(engine, sources, alone, lossless);
  expect(await findSecret(engine, leaking, SECRET)).not.toEqual([]);
  expect((await verify(engine, leaking, told, sources)).problems).not.toEqual([]);
});

describe('a scan of a double page, cut in two by cropping', () => {
  it.each(['one picture', 'a copy each', 'inside a form', 'in a pattern', 'as a stamp'] as const)('%s', async (how) => {
    const original = scannedSpread(SECRET, how);
    const plain = await exported(engine, original);
    expect(plain).toMatchObject({ problems: [], pictures: [] });
    expect(await findSecret(engine, plain.bytes, SECRET)).not.toEqual([]);
    const { bytes, problems, pictures } = await exported(engine, original, { blackOut: true });
    expect({ problems, pictures }).toEqual({ problems: [], pictures: [1] });
    expect(await findSecret(engine, bytes, SECRET)).toEqual([]);
  });
});

it('a logo on every page only counts when a box lies over it', async () => {
  // The box covers heights 350 to 450 of the page.
  for (const [height, pictures] of [[20, []], [299, []], [301, [1]], [380, [1]], [451, []]] as const) {
    const made = await exported(engine, sameLogo(SECRET, height), { blackOut: true });
    expect([height, made.problems, made.pictures]).toEqual([height, [], pictures]);
    expect(await findSecret(engine, made.bytes, SECRET)).toEqual([]);
  }
});

it('a double page cut into two files, or dropped in twice, keeps its words hidden in both', async () => {
  const facts = { formFields: false, bookmarks: false, signatures: false, attachments: false };
  const source = (id: string, place: number): Source => ({ id, place, name: `${id}.pdf`, bytes: 1, pages: [{ width: 400, height: 500 }, { width: 400, height: 500 }], facts });
  const page = (id: string, from: string, index: number): PageItem => ({ kind: 'page', id, source: from, index, turn: 0, marks: [] });
  const table = ([
    { do: 'add', sources: [source('a', 0), source('b', 1)], pages: [page('a0', 'a', 0), page('a1', 'a', 1), page('b1', 'b', 1)], before: null },
    { do: 'cut', id: 'x', before: 'a1' },
    { do: 'cut', id: 'y', before: 'b1' },
    { do: 'mark', page: 'a0', mark: box },
  ] as Op[]).reduce(apply, emptyTable);
  for (const original of [spread(SECRET, true), scannedSpread(SECRET, 'one picture')]) {
    const sources = new Map(['a', 'b'].map((id) => [id, engine.open(bytesSource(original))]));
    const requests = requestsFor(table);
    expect(requests.map((r) => r.pages.length)).toEqual([1, 1, 1]);
    for (const request of requests) {
      const bytes = await compile(engine, sources, structuredClone(request), lossless);
      expect(await findSecret(engine, bytes, SECRET)).toEqual([]);
      expect((await verify(engine, bytes, request, sources)).problems).toEqual([]);
    }
  }
});

it('a page that goes out on its own does not give away what is blacked out on the table it comes from', async () => {
  const facts = { formFields: false, bookmarks: false, signatures: false, attachments: false };
  const table = ([
    { do: 'add', sources: [{ id: 'a', place: 0, name: 'a.pdf', bytes: 1, pages: [{ width: 400, height: 500 }, { width: 400, height: 500 }], facts }], pages: [0, 1].map((index) => ({ kind: 'page', id: `a${index}`, source: 'a', index, turn: 0, marks: [] })), before: null },
    { do: 'mark', page: 'a0', mark: box },
  ] as Op[]).reduce(apply, emptyTable);
  const sources = new Map([['a', engine.open(bytesSource(spread(SECRET, true)))]]);
  const [request, ...more] = requestsFor(partOf(table, new Set(['a1'])), table);
  expect(more).toEqual([]);
  expect(request).toMatchObject({ scrub: true, pages: [{ index: 1 }], elsewhere: [{ index: 0 }] });
  const bytes = await compile(engine, sources, structuredClone(request!), lossless);
  expect(await findSecret(engine, bytes, SECRET)).toEqual([]);
  expect((await verify(engine, bytes, request!, sources)).problems).toEqual([]);
});

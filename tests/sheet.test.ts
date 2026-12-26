import { expect, it } from 'vitest';
import { asJpeg, paper } from '../fixtures/scans.ts';
import { bytesSource } from '../src/engine/pdfium.ts';
import { jpegSheet } from '../src/engine/sheet.ts';
import { compile, type Request } from '../src/export/compile.ts';
import { worstPatch } from '../src/export/look.ts';
import { verify } from '../src/export/verify.ts';
import { box, codec, loadEngine } from './tools.ts';

const engine = await loadEngine();

it('a photo becomes a file with one page, which is that picture and nothing else', async () => {
  const scan = paper(620, 877);
  const bytes = jpegSheet({ width: 595.28, height: 841.89 }, scan, asJpeg(scan, 95));
  const file = engine.open(bytesSource(bytes));
  expect(file.pageCount).toBe(1);
  expect(file.size(0).width).toBeCloseTo(595.28, 1);
  expect(file.size(0).height).toBeCloseTo(841.89, 1);
  expect(file.inventory(0)).toEqual({ objects: 1, images: 1, annotations: 0 });
  expect(worstPatch(scan, file.render(0, 620, 877))).toBeLessThan(12);
  file.close();
  expect(Buffer.from(bytes).toString('latin1')).not.toMatch(/Producer|Creat|Date|Info/);
});

it('such a page passes the whole export, also blacked out', async () => {
  const scan = paper(300, 420);
  const source = engine.open(bytesSource(jpegSheet({ width: 595.28, height: 841.89 }, scan, asJpeg(scan, 95))));
  const sources = new Map([['s', source]]);
  for (const marks of [[], [box]]) {
    const wanted: Request = { scrub: true, pages: [{ source: 's', index: 0, turn: 90, marks }] };
    const { problems } = await verify(engine, await compile(engine, sources, wanted, codec), wanted, sources);
    expect(problems).toEqual([]);
  }
  source.close();
});

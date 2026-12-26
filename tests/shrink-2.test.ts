import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { paper, scans } from '../fixtures/scans.ts';
import type { Pdfium } from '../src/engine/pdfium.ts';
import { LADDER } from '../src/export/shrink.ts';
import { packed } from './shrink.shared.ts';
import { loadEngine } from './tools.ts';

let engine: Pdfium;
beforeAll(async () => void (engine = await loadEngine()));

describe('packing a file to a size', () => {
  it('gives up at the last readable step and says so', async () => {
    const { finished, bytes, fits, dots, problems } = await packed(engine, await scans([paper(1200, 1500)], [288, 360]), 10_000);
    expect([fits, problems]).toEqual([false, []]);
    expect(Math.abs(dots! - LADDER.at(-1)![0])).toBeLessThanOrEqual(1);
    expect(bytes.length).toBeLessThan(finished.length / 3);
  });

  it('leaves a file without pictures alone', async () => {
    const pdf = await PDFDocument.create({ updateMetadata: false });
    pdf.addPage([300, 300]).drawText('Only words', { font: await pdf.embedFont(StandardFonts.Helvetica) });
    const { finished, bytes, fits, softened, dots } = await packed(engine, await pdf.save(), 100);
    expect(bytes).toEqual(finished);
    expect([fits, softened, dots]).toEqual([false, 0, null]);
  });

  it('judges many pictures by a few of them and still ends up under the limit', async () => {
    // Every other one is mostly empty, and only empty ones or only full ones are looked at.
    const empty = (seed: number) => {
      const page = paper(500, 400, seed);
      return { ...page, data: page.data.map((v, i) => (i < 500 * 4 * 80 ? v : 246)) };
    };
    for (const full of [0, 1]) {
      const pages = Array.from({ length: 6 }, (_, i) => (i % 2 === full ? paper(500, 400, i) : empty(i)));
      const { bytes, fits, problems, softened } = await packed(engine, await scans(pages, [120, 96]), 60_000, {}, undefined, 700_000);
      expect([fits, problems]).toEqual([true, []]);
      expect(softened).toBeGreaterThan(0);
      expect(bytes.length).toBeLessThanOrEqual(60_000);
      expect(bytes.length).toBeGreaterThan(40_000);
    }
  });

});

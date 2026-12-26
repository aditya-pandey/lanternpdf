import { beforeAll, describe, expect, it } from 'vitest';
import { onLayers } from '../fixtures/tricky.ts';
import type { Pdfium } from '../src/engine/pdfium.ts';
import { exported, findSecret, loadEngine } from './tools.ts';

/** Split into parts, one per test file, so they run side by side. */
export function checkLayers(part: number, parts: number): void {
  let engine: Pdfium;
  beforeAll(async () => void (engine = await loadEngine()));
  const SECRET = 'HUSHWORD';
  describe('a page with a layer that is not plainly shown becomes a picture', () => {
    it.each(Object.entries(onLayers).filter((_, i) => i % parts === part))('hidden through %s', async (_, build) => {
      const original = await build(SECRET);
      expect(await findSecret(engine, original, SECRET)).not.toEqual([]);
      for (const scrub of [true, false]) {
        const { bytes, problems, pictures, text } = await exported(engine, original, { scrub });
        expect({ problems, pictures, text }).toEqual({ problems: [], pictures: [1], text: '' });
        expect(await findSecret(engine, bytes, SECRET)).toEqual([]);
      }
    });
  });
}

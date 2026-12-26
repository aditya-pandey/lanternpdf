import { mkdirSync, writeFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { hostile } from '../fixtures/hostile.ts';
import { bytesSource, type Pdfium } from '../src/engine/pdfium.ts';
import { compile, type Request } from '../src/export/compile.ts';
import { verify } from '../src/export/verify.ts';
import { box, codec, findSecret, loadEngine } from './tools.ts';

/** Split into parts, one per test file, so they run side by side. */
export function checkHostile(part: number, parts: number): void {
let engine: Pdfium;
beforeAll(async () => {
  engine = await loadEngine();
  mkdirSync('fixtures/out/hostile', { recursive: true });
});

const request = (blackOut: boolean, scrub = true): Request => ({
  scrub,
  pages: [
    { source: 's', index: 0, turn: 0, marks: blackOut ? [box] : [] },
    { source: 's', index: 1, turn: 0, marks: [] },
  ],
});

describe.each(hostile.filter((_, i) => i % parts === part))('$name', ({ name, secret, scrubOnly, build }) => {
  it('is really in the original, so the search can find it', async () => {
    const original = await build();
    writeFileSync(`fixtures/out/hostile/${name.replace(/\W+/g, '-')}.pdf`, original);
    expect(await findSecret(engine, original, secret)).not.toEqual([]);
  });

  it.each([['blacked out', true, true], ['blacked out with scrubbing switched off', true, false], ...(scrubOnly ? [['only scrubbed', false, true] as const] : [])] as const)(
    'is gone when page 1 is %s',
    async (_label, blackOut, scrub) => {
      const source = engine.open(bytesSource(await build()));
      const sources = new Map([['s', source]]);
      const wanted = request(blackOut, scrub);
      const out = await compile(engine, sources, wanted, codec);
      if (blackOut && scrub) writeFileSync(`fixtures/out/hostile/${name.replace(/\W+/g, '-')}-out.pdf`, out);
      expect(await findSecret(engine, out, secret)).toEqual([]);
      expect(await verify(engine, out, wanted, sources)).toEqual({ problems: [], blackouts: blackOut ? 1 : 0, pictures: [] });
      const file = engine.open(bytesSource(out));
      expect(file.text(1)).toContain('KEEP this page');
      if (blackOut) expect(file.text(0)).toBe('');
      file.close();
      source.close();
    },
  );
});
}

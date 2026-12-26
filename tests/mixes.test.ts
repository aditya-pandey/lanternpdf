import { PDFDocument, StandardFonts, degrees } from '@cantoo/pdf-lib';
import { expect, it } from 'vitest';
import { bytesSource } from '../src/engine/pdfium.ts';
import { compile, type Placed } from '../src/export/compile.ts';
import { verify } from '../src/export/verify.ts';
import { box, codec, loadEngine } from './tools.ts';

const engine = await loadEngine();

// One test for each turn, and apart from the others, because each writes eight pages as pictures.
it('every mix of built-in rotation, turn, black-out and crop comes out right', async () => {
  const turned = async (word: string) => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    for (const angle of [0, 90, 180, 270]) {
      const page = pdf.addPage([300, 420]);
      page.setRotation(degrees(angle));
      page.setCropBox(20, 30, 250, 340);
      page.drawText(`${word} ${angle}`, { x: 60, y: 300, size: 30, font });
      page.drawRectangle({ x: 40, y: 60, width: 60, height: 40 });
    }
    return engine.open(bytesSource(await pdf.save()));
  };
  // Two files, because a plain copy of a blacked-out page would become a picture as well.
  const both = new Map([['plain', await turned('Built-in')], ['black', await turned('Secret')]]);
  const pages: Placed[] = [0, 90, 180, 270].flatMap((turn) =>
    [0, 1, 2, 3].flatMap((index) => [
      { source: 'plain', index, turn, marks: [] },
      { source: 'black', index, turn, marks: [box] },
    ]),
  );
  const wanted = { scrub: true, pages };
  expect(await verify(engine, await compile(engine, both, wanted, codec), wanted, both)).toEqual({ problems: [], blackouts: 16, pictures: [] });
  both.forEach((file) => file.close());
});

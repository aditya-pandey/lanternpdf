// A PDF that is read from the disk in many pieces. What the engine reads ahead (256 KB) covers less than one of its pages.
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { PDFDocument, PDFName, StandardFonts } from '@cantoo/pdf-lib';

export async function long(path, pages = 8) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let n = 1; n <= pages; n++) {
    const page = pdf.addPage([842, 595]);
    for (let i = 1; i <= 10; i++) page.drawText(`Page ${n}, line ${i}: ordinary dark words to be chosen with the mouse.`, { x: 60, y: 520 - i * 36, size: 18, font });
    page.node.set(PDFName.of('Padding'), pdf.context.register(pdf.context.stream(randomBytes(400_000))));
  }
  writeFileSync(path, await pdf.save({ useObjectStreams: false }));
  return path;
}

// A small ordinary PDF: node fixtures/plain.mjs out.pdf
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
const pdf = await PDFDocument.create();
const font = await pdf.embedFont(StandardFonts.Helvetica);
for (let n = 1; n <= 4; n++) {
  const page = pdf.addPage([595, 842]);
  page.drawRectangle({ x: 60, y: 700, width: 220, height: 60, color: rgb(0.1, 0.2, 0.5) });
  page.drawText(`Plain page ${n}`, { x: 60, y: 640, size: 28, font });
}
writeFileSync(process.argv[2], await pdf.save());

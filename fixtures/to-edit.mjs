// Two papers for the checks of editing, made anew each time.
import { readFileSync, writeFileSync } from 'node:fs';
import { degrees, PDFDocument, PDFName, rgb, StandardFonts } from '@cantoo/pdf-lib';

/** A letter in Cambria that brings no letters of its own, as some programs write it. */
export async function offer(folder = 'fixtures/out') {
  const path = `${folder}/Offer in Cambria.pdf`;
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const about = pdf.context.register(pdf.context.obj({ Type: 'FontDescriptor', FontName: 'Cambria', Flags: 34, FontBBox: [-1475, -2463, 2867, 3117], ItalicAngle: 0, Ascent: 950, Descent: -222, CapHeight: 667, StemV: 80, FontWeight: 400 }));
  const font = pdf.context.register(pdf.context.obj({ Type: 'Font', Subtype: 'TrueType', BaseFont: 'Cambria', FontDescriptor: about, Encoding: 'WinAnsiEncoding', FirstChar: 32, LastChar: 126, Widths: Array.from({ length: 95 }, () => 520) }));
  page.node.set(PDFName.of('Resources'), pdf.context.obj({ Font: { F: font } }));
  page.node.set(PDFName.of('Contents'), pdf.context.register(pdf.context.stream('BT /F 16 Tf 60 740 Td (Offer for the boat) Tj 0 -40 Td (Price 4500) Tj 0 -40 Td (Paid by the end of May) Tj ET')));
  writeFileSync(path, await pdf.save());
  return path;
}

/** A paper with a watermark over each page, as online tools make them. */
export async function stamped(folder = 'fixtures/out') {
  const path = `${folder}/Lease with watermark.pdf`;
  const pdf = await PDFDocument.load(readFileSync(`fixtures/out/samples/Lease agreement.pdf`));
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  for (const page of pdf.getPages()) page.drawText('SAMPLE COPY', { x: page.getWidth() * 0.18, y: page.getHeight() * 0.25, size: 62, font, rotate: degrees(50), opacity: 0.25, color: rgb(0.8, 0.1, 0.1) });
  writeFileSync(path, await pdf.save());
  return { path, count: pdf.getPageCount() };
}

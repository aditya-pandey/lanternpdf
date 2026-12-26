// Everyday-looking files for trying the app by hand: node fixtures/samples.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import jpeg from 'jpeg-js';
import { degrees, PDFDocument, rgb, StandardFonts } from '@cantoo/pdf-lib';
import { paperwork } from './paperwork.ts';
import './papers.mjs';
import { guide, scan, thick, turned } from './reading.ts';
import { scannedSpread } from './tricky.ts';

const out = 'fixtures/out/samples';
mkdirSync(out, { recursive: true });
const words = 'the tenant shall keep the premises in good order and return them in the same condition fair wear and tear excepted while the landlord remains responsible for the roof walls and main services'.split(' ');
const prose = (n, seed) => Array.from({ length: n }, (_, i) => words[(i * 7 + seed * 3) % words.length]).join(' ');

async function make(name, build) {
  const pdf = await PDFDocument.create();
  const fonts = { r: await pdf.embedFont(StandardFonts.TimesRoman), b: await pdf.embedFont(StandardFonts.HelveticaBold), h: await pdf.embedFont(StandardFonts.Helvetica) };
  await build(pdf, fonts);
  writeFileSync(`${out}/${name}`, await pdf.save());
}
await make('Lease agreement.pdf', (pdf, f) => {
  for (let n = 1; n <= 9; n++) {
    const p = pdf.addPage([595, 842]);
    p.drawText(n === 1 ? 'Residential lease' : `${n}. Section ${n}`, { x: 64, y: 760, size: n === 1 ? 26 : 16, font: f.b });
    for (let k = 0; k < 4; k++) p.drawText(prose(62, n * 5 + k), { x: 64, y: 710 - k * 150, size: 12, lineHeight: 18, maxWidth: 467, font: f.r });
    p.drawText(String(n), { x: 292, y: 40, size: 11, font: f.r });
  }
});
await make('Invoice 0419.pdf', (pdf, f) => {
  const p = pdf.addPage([595, 842]);
  p.drawRectangle({ x: 0, y: 742, width: 595, height: 100, color: rgb(0.1, 0.27, 0.35) });
  p.drawText('Invoice 0419', { x: 48, y: 780, size: 28, font: f.b, color: rgb(1, 1, 1) });
  p.drawText('Bill to: Marta Example, account 5521 0098', { x: 48, y: 690, size: 13, font: f.h });
  for (let i = 0; i < 9; i++) {
    p.drawText(`Item ${i + 1}`, { x: 48, y: 630 - i * 34, size: 12, font: f.h });
    p.drawText(`${(37.5 * (i + 2)).toFixed(2)}`, { x: 490, y: 630 - i * 34, size: 12, font: f.h });
    p.drawLine({ start: { x: 48, y: 618 - i * 34 }, end: { x: 547, y: 618 - i * 34 }, thickness: 0.6, color: rgb(0.7, 0.7, 0.7) });
  }
});
await make('Site plans.pdf', (pdf, f) => {
  for (let n = 1; n <= 3; n++) {
    const p = pdf.addPage([842, 595]);
    if (n === 3) p.setRotation(degrees(90));
    p.drawRectangle({ x: 40, y: 40, width: 762, height: 515, borderWidth: 2, borderColor: rgb(0.1, 0.1, 0.1) });
    for (let i = 0; i < 7; i++) p.drawRectangle({ x: 80 + i * 96, y: 120 + ((i * n * 53) % 210), width: 78, height: 130, borderWidth: 1.4, borderColor: rgb(0.15, 0.3, 0.55) });
    p.drawText(`Floor ${n}`, { x: 60, y: 520, size: 22, font: f.b });
  }
});
const width = 900, height = 1200, data = Buffer.alloc(width * height * 4);
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  const hill = 700 + 120 * Math.sin(x / 140) + 60 * Math.sin(x / 47), sun = Math.hypot(x - 640, y - 320) < 110, i = (y * width + x) * 4;
  const c = sun ? [250, 214, 120] : y > hill ? [60 + (y - hill) / 9, 98 - (y - hill) / 14, 70] : [120 + y / 9, 168 + y / 14, 205];
  data.set([...c, 255], i);
}
writeFileSync(`${out}/Site photo.jpg`, jpeg.encode({ data, width, height }, 88).data);
// Strong colours in small shapes. A JPEG of this carries colour a few pixels into anything painted on it.
let seed = 11;
const random = (most) => (seed = (seed * 16807) % 2147483647) % most;
const petals = Array.from({ length: 2600 }, () => ({ x: random(width), y: random(height), size: 5 + random(16), colour: [[235, 20, 40], [250, 200, 0], [255, 90, 180], [40, 60, 220], [20, 160, 60], [255, 255, 255]][random(6)] }));
for (let i = 0; i < data.length; i += 4) data.set([30, 90, 35, 255], i);
for (const { x, y, size, colour } of petals) for (let down = -size; down <= size; down++) for (let right = -size; right <= size; right++) {
  if (Math.hypot(down, right) < size && x + right >= 0 && x + right < width && y + down >= 0 && y + down < height) data.set(colour, ((y + down) * width + x + right) * 4);
}
writeFileSync(`${out}/Flower bed.jpg`, jpeg.encode({ data, width, height }, 92).data);
await make('Long report.pdf', (pdf, f) => {
  for (let n = 1; n <= 400; n++) {
    const p = pdf.addPage([595, 842]);
    p.drawText(`Page ${n}`, { x: 64, y: 700, size: 60, font: f.b });
    p.drawText(prose(80, n), { x: 64, y: 620, size: 13, lineHeight: 20, maxWidth: 467, font: f.r });
  }
});
for (const [name, kind] of [['Signed contract', 'a signature inside a form'], ['Application form', 'a field'], ['Handbook', 'bookmarks']]) writeFileSync(`${out}/${name}.pdf`, paperwork[kind][0]);
writeFileSync(`${out}/Double page.pdf`, scannedSpread('HUSHWORD', 'one picture'));
writeFileSync(`${out}/Harbour guide.pdf`, await guide(9));
await make('Slides.pdf', (pdf, f) => {
  for (let n = 1; n <= 8; n++) pdf.addPage([1920, 1080]).drawText(`Slide ${n}`, { x: 120, y: 800, size: 90, font: f.b });
});
writeFileSync(`${out}/No pages.pdf`, await (await PDFDocument.create()).save({ addDefaultPage: false }));
writeFileSync(`${out}/Locked guide.pdf`, await guide(9, 'sea breeze'));
writeFileSync(`${out}/Turned pages.pdf`, await turned());
writeFileSync(`${out}/Thick book.pdf`, await thick(1200));
writeFileSync(`${out}/Old letter.pdf`, await scan());

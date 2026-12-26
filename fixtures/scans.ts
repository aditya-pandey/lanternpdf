/** Small made-up scans, and PDFs that hold them in many ways. */
import { deflateSync } from 'node:zlib';
import { PDFDocument, PDFName, type PDFDict, type PDFRef } from '@cantoo/pdf-lib';
import jpegJs from 'jpeg-js';
import type { Pixels } from '../src/engine/pdfium.ts';

/** Rows of dark strokes on warm paper with a red stamp and a little noise, the same every time. `seed` makes another one. */
export function paper(width: number, height: number, seed = 1): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  let state = seed * 7919;
  const random = () => (state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const row = y % 48;
      const ink = row > 12 && row < 34 && x > width * 0.1 && x < width * 0.9 && (x * 5 + (y >> 4) * 37 + seed * 11) % 29 < 9;
      const stamp = Math.abs(Math.hypot(x - width * 0.7, y - height * 0.75) - width * 0.12) < 5;
      const noise = (random() - 0.5) * 14;
      const [r, g, b] = stamp ? [190, 40, 50] : ink ? [40, 40, 46] : [246, 242, 230];
      data.set([r + noise, g + noise, b + noise, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

export const asJpeg = (pixels: Pixels, quality = 90) => new Uint8Array(jpegJs.encode({ ...pixels, data: Buffer.from(pixels.data.buffer) }, quality).data);

export const jpegKeys = ({ width, height }: { width: number; height: number }) => ({ Type: 'XObject', Subtype: 'Image', Width: width, Height: height, BitsPerComponent: 8, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' });

export const flat = (bytes: Uint8Array, level = 6) => new Uint8Array(deflateSync(bytes, { level }));

/** Puts pictures on pages: one drawing instruction and its pictures for each page. */
export async function pagesWith(fill: (pdf: PDFDocument) => { size: [number, number]; draw: string; pictures: Record<string, PDFRef>; also?: (node: PDFDict) => void }[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  for (const { size, draw, pictures, also } of fill(pdf)) {
    const page = pdf.addPage(size);
    page.node.set(PDFName.of('Contents'), pdf.context.register(pdf.context.stream(draw)));
    page.node.set(PDFName.of('Resources'), pdf.context.obj({ XObject: pictures }));
    also?.(page.node);
  }
  return pdf.save({ updateFieldAppearances: false });
}

/** One picture for each page, each filling it. */
export const scans = (pictures: Pixels[], [width, height]: [number, number], quality = 90) =>
  pagesWith((pdf) => pictures.map((pixels) => ({ size: [width, height], draw: `q ${width} 0 0 ${height} 0 0 cm /Im Do Q`, pictures: { Im: pdf.context.register(pdf.context.stream(asJpeg(pixels, quality), jpegKeys(pixels))) } })));

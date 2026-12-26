/** Turns a photo into a one-page PDF source, so the rest of the app only ever sees PDFs. */
import { jpegOrientation, jpegSize } from './jpeg.ts';
import type { Pdfium, Pixels } from './pdfium.ts';

/** A photo page is as tall as A4 on its long side, whatever its pixel count. */
const LONG_SIDE = 842;

const pageSize = (width: number, height: number) => {
  const scale = LONG_SIDE / Math.max(width, height);
  return { width: width * scale, height: height * scale };
};

export function jpegToPdf(engine: Pdfium, jpeg: Uint8Array): Uint8Array<ArrayBuffer> {
  const { width, height } = jpegSize(jpeg);
  const turn = { 1: 0, 3: 180, 6: 90, 8: 270 }[jpegOrientation(jpeg)] ?? 0;
  const pdf = engine.create();
  try {
    pdf.addImagePage(pageSize(width, height), { jpeg });
    pdf.turn(0, turn);
    return pdf.save();
  } finally {
    pdf.close();
  }
}

export function pixelsToPdf(engine: Pdfium, pixels: Pixels): Uint8Array<ArrayBuffer> {
  const pdf = engine.create();
  try {
    pdf.addImagePage(pageSize(pixels.width, pixels.height), { pixels });
    return pdf.save();
  } finally {
    pdf.close();
  }
}

export const isMirrored = (jpeg: Uint8Array) => [2, 4, 5, 7].includes(jpegOrientation(jpeg));

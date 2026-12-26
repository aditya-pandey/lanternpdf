/** Writes a PDF of one page that is one picture and nothing else. It needs no PDF engine, which would take a phone's memory a second time. */
import type { Size } from './pdfium.ts';

const text = (numbers: number[]) => numbers.map((n) => +n.toFixed(5)).join(' ');

/** `keys` says in the words of a PDF how the picture is packed. */
export function sheetOf(size: Size, { width, height }: Size, keys: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  // A hundredth of a dot in from every edge, or PDFium makes some pages one dot wider. `addPicture` in `scrub.ts` says why.
  const [x, y] = [size.width / width / 100, size.height / height / 100];
  const content = `q ${text([size.width - 2 * x, 0, 0, size.height - 2 * y, x, y])} cm /Im Do Q`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${text([size.width, size.height])}] /Resources << /XObject << /Im 5 0 R >> >> /Contents 4 0 R >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} ${keys} /Length ${data.length} >>\nstream\n`,
  ];
  let head = '%PDF-1.4\n';
  let list = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const [i, object] of objects.entries()) {
    list += `${String(head.length).padStart(10, '0')} 00000 n \n`;
    head += `${i + 1} 0 obj\n${object}${i < objects.length - 1 ? '\nendobj\n' : ''}`;
  }
  // The picture is the last object, so everything before it is plain letters and one letter is one byte.
  const tail = '\nendstream\nendobj\n';
  const start = head.length + data.length + tail.length;
  const [front, back] = [head, `${tail}${list}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`].map((part) => new TextEncoder().encode(part)) as [Uint8Array, Uint8Array];
  const file = new Uint8Array(front.length + data.length + back.length);
  file.set(front);
  file.set(data, front.length);
  file.set(back, front.length + data.length);
  return file;
}

/** For a JPEG in the usual three colours, as every canvas writes it. */
export const jpegSheet = (size: Size, pixels: Size, jpeg: Uint8Array): Uint8Array<ArrayBuffer> => sheetOf(size, pixels, '/BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode', jpeg);

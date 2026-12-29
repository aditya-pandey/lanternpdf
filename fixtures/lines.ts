/** Small PDFs with lines of text, written by hand, for tests that change them. */
export type Font = 'Helvetica' | 'Times-Roman' | 'Courier' | 'Helvetica-Bold' | 'Cambria';
/** A font that is only named has to say how wide its letters are. */
const WIDTHS = `/FirstChar 32/LastChar 126/Widths[${Array.from({ length: 95 }, (_, i) => (/[ .,:;ijltfr1I]/.test(String.fromCharCode(32 + i)) ? 300 : /[mwMW]/.test(String.fromCharCode(32 + i)) ? 850 : 540)).join(' ')}]`;
export interface Leaflet {
  content: string;
  turn?: number;
  crop?: [number, number, number, number];
  font?: Font;
}
const plain = (text: string) => text.replace(/[\\()]/g, '\\$&');
/** Lines from the top down, 14 points each, as `Tj` one by one. */
export const page = (lines: string[], more: Partial<Leaflet> & { extra?: string; size?: number } = {}): Leaflet => ({
  content: `${more.extra ?? ''}\nBT /F1 ${more.size ?? 14} Tf 60 700 Td 0 -30 TD (${lines.map(plain).join(') Tj T* (')}) Tj ET`,
  ...more,
});
export function pdf(pages: Leaflet[]): Uint8Array<ArrayBuffer> {
  const objects: string[] = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`];
  pages.forEach(({ content, turn = 0, crop, font = 'Helvetica' }, i) => {
    const at = 3 + i * 3;
    objects.push(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]${crop ? `/CropBox[${crop.join(' ')}]` : ''}/Rotate ${turn}/Contents ${at + 1} 0 R/Resources<</Font<</F1 ${at + 2} 0 R>>>>>>`,
      `<</Length ${content.length}>>stream\n${content}\nendstream`,
      `<</Type/Font/Subtype/Type1/BaseFont/${font}/Encoding/WinAnsiEncoding${font === 'Cambria' ? WIDTHS : ''}>>`,
    );
  });
  let out = '%PDF-1.7\n';
  const places = objects.map((object, i) => {
    const place = out.length;
    out += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return place;
  });
  const start = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${start}\n%%EOF`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0));
}

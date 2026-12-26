/** Files that give away covered words in ways nobody sees on the page. Each has two pages of 400 by 500; the box covers heights 350 to 450. */
import { deflateSync } from 'node:zlib';
import { FONT, form, KEEP, raw, say, twoPages, type Body } from './tricky.ts';

const hex = (n: number) => n.toString(16).padStart(4, '0');

/**
 * Both pages use one font that holds only the letters needed. `covered` lies under the box and `open` beside it.
 * Numbered as programs do it: in the order the letters come up, or in the order of the alphabet.
 */
export function oneFont(before: string, covered: string, open: string, numbered: 'as they come' | 'by alphabet'): Uint8Array {
  const letters = [...new Set(before + covered + open)];
  if (numbered === 'by alphabet') letters.sort();
  const words = (text: string, y: number) => `BT /F2 12 Tf 40 ${y} Td <${[...text].map((c) => hex(letters.indexOf(c) + 1)).join('')}> Tj ET\n`;
  const table = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def 1 begincodespacerange <0000> <ffff> endcodespacerange
${letters.length} beginbfchar\n${letters.map((c, i) => `<${hex(i + 1)}> <${hex(c.charCodeAt(0))}>`).join('\n')}\nendbfchar endcmap end end`;
  const page = (n: number) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] /Resources << /Font << /F2 10 0 R >> >> /Contents ${n} 0 R >>`;
  return raw({
    1: '<< /Type /Catalog /Pages 2 0 R >>',
    2: '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
    3: page(8),
    4: page(9),
    8: { dict: '', data: (before && words(before, 470)) + words(covered, 400) },
    9: { dict: '', data: words(open, 400) },
    10: '<< /Type /Font /Subtype /Type0 /BaseFont /ABCDEF+Telling /Encoding /Identity-H /DescendantFonts [11 0 R] /ToUnicode 12 0 R >>',
    11: '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /ABCDEF+Telling /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 13 0 R /DW 600 >>',
    12: { dict: '', data: table },
    13: '<< /Type /FontDescriptor /FontName /ABCDEF+Telling /Flags 4 /FontBBox [0 0 1000 1000] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>',
  });
}

const page = (left: number, content: number, resources: string) => `<< /Type /Page /Parent 2 0 R /MediaBox [${left} 0 ${left + 400} 500] /Resources << ${FONT} ${resources} >> /Contents ${content} 0 R >>`;
/** The two halves of one sheet of 800 by 500. */
const sheet = (left: string, right: string, more: Record<number, Body>): Uint8Array =>
  raw({ 1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>', 3: left, 4: right, 5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', ...more });

/** Halves where page 2 brings the words of page 1 along, each time in another disguise. */
export const halves: Record<string, (secret: string) => Uint8Array> = {
  'drawn a second time, moved over': (secret) => {
    const both = `${say(secret, 380, 24)} BT /F1 24 Tf 440 400 Td (KEEP this page) Tj ET`;
    return sheet(page(0, 8, ''), page(0, 9, ''), { 8: { dict: '', data: both }, 9: { dict: '', data: `q 1 0 0 1 -400 0 cm ${both} Q` } });
  },
  'packed another way': (secret) => {
    const both = `${say(secret, 380, 24)} BT /F1 24 Tf 440 400 Td (KEEP this page) Tj ET`;
    return sheet(page(0, 8, ''), page(400, 9, ''), { 8: { dict: '', data: both }, 9: { dict: '/Filter /FlateDecode', data: new Uint8Array(deflateSync(Buffer.from(both))) } });
  },
  'as a pattern': (secret) => {
    const pattern = '/Pattern << /P 10 0 R >>';
    const fill = '/Pattern cs /P scn 0 0 800 500 re f';
    return sheet(page(0, 8, pattern), page(400, 9, pattern), {
      8: { dict: '', data: fill }, 9: { dict: '', data: `${fill} ` },
      10: { dict: `/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 800 500] /XStep 800 /YStep 500 /Resources << ${FONT} >>`, data: say(secret, 380, 24) },
    });
  },
  'in a letter of a drawn font': (secret) => {
    const both = '/Font << /T 10 0 R >>';
    const own = (left: number, n: number) => page(left, n, '').replace(FONT, both);
    return sheet(own(0, 8), own(400, 9), {
      8: { dict: '', data: 'BT /T 1 Tf 40 380 Td (a) Tj ET' }, 9: { dict: '', data: 'BT /T 1 Tf 440 200 Td (b) Tj ET' },
      10: `<< /Type /Font /Subtype /Type3 /FontBBox [0 0 800 500] /FontMatrix [1 0 0 1 0 0] /FirstChar 97 /LastChar 98 /Widths [100 100] /Encoding << /Differences [97 /a /b] >> /CharProcs << /a 11 0 R /b 12 0 R >> /Resources << ${FONT} >> >>`,
      11: { dict: '', data: `100 0 d0 ${say(secret, 0, 24)}` }, 12: { dict: '', data: '100 0 d0 0 0 20 20 re f' },
    });
  },
  'in a form only the page knows, cut off': (secret) => {
    const forms = '/XObject << /Outer 10 0 R /Inner 11 0 R >>';
    return sheet(page(0, 8, forms), page(0, 9, forms), {
      8: { dict: '', data: '/Outer Do' }, 9: { dict: '', data: `q 0 0 1 1 re W n /Inner Do Q ${KEEP}` },
      10: { dict: '/Type /XObject /Subtype /Form /BBox [0 0 800 500] /Resources << /ProcSet [/PDF] >>', data: '/Inner Do' },
      11: { dict: `/Type /XObject /Subtype /Form /BBox [0 0 800 500] /Resources << ${FONT} >>`, data: say(secret, 380, 24) },
    });
  },
  'behind a key nobody knows': (secret) =>
    sheet(page(0, 8, ''), page(0, 9, '/ExtGState << /G << /Type /ExtGState /CA 1 /Mine 8 0 R >> >>'), { 8: { dict: '', data: say(secret, 380, 24) }, 9: { dict: '', data: `/G gs ${KEEP}` } }),
};

/** Every page places its own form with the same few words. */
export const sameWords = (secret: string): Uint8Array =>
  sheet(page(0, 8, '/XObject << /Fm0 10 0 R >>'), page(0, 9, '/XObject << /Fm0 11 0 R >>'), {
    8: { dict: '', data: 'q 1 0 0 1 0 0 cm /Fm0 Do Q' }, 9: { dict: '', data: 'q 1 0 0 1 0 0 cm /Fm0 Do Q' },
    10: { dict: `/Type /XObject /Subtype /Form /BBox [0 0 400 500] /Resources << ${FONT} >>`, data: say(secret, 380, 24) },
    11: { dict: `/Type /XObject /Subtype /Form /BBox [0 0 400 500] /Resources << ${FONT} >>`, data: KEEP },
  });

const hidden = (secret: string) => `/OC /MC0 BDC ${say(secret, 200)} EMC`;
const layered = `/Resources << ${FONT} /Properties << /MC0 6 0 R >> >>`;
/** Hidden layers behind a type or a name that is not what it seems. */
export const disguisedLayers: Record<string, (secret: string) => Uint8Array> = {
  'a form that says it is a page': (secret) => twoPages(`${KEEP}/Fm Do`, `${FONT} /XObject << /Fm 10 0 R >>`, { 10: { dict: `/Type /Page /Subtype /Form /BBox [0 0 400 500] ${layered}`, data: hidden(secret) } }),
  'a list that says it is a page': (secret) => twoPages(`${KEEP}${hidden(secret)}`, `/Type /Page ${FONT} /Properties << /MC0 6 0 R >>`),
  'a form named OC': (secret) => twoPages(`${KEEP}/OC Do`, `${FONT} /XObject << /OC 10 0 R >>`, { 10: form(hidden(secret), layered) }),
  'a layer behind two references': (secret) => twoPages(`${KEEP}${hidden(secret)}`, `${FONT} /Properties << /MC0 10 0 R >>`, { 10: '6 0 R' }),
  'a setting written as text': (secret) => twoPages(`${KEEP}${hidden(secret)}`, `${FONT} /Properties << /MC0 6 0 R >>`, {}, { layers: '/D << /BaseState (OFF) /ON [7 0 R] >>' }),
};

const HIGHLIGHT = '<< /Type /Annot /Subtype /Highlight /Rect [40 390 140 420] /QuadPoints [40 420 140 420 40 390 140 390] /C [1 1 0] /P 4 0 R >>';
const box = (more: string) => `<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /DA (/F1 12 Tf 0 g) /Rect [40 300 240 320] /P 4 0 R ${more} >>`;
const look = { dict: `/Type /XObject /Subtype /Form /BBox [0 0 200 20] /Resources << ${FONT} >>`, data: say('Anna', 5, 12) };
const asForm = (first: string, more: Record<number, Body> = {}, list = '/Annots [10 0 R]', known = true) =>
  twoPages(KEEP, FONT, { 10: first, ...more }, { page: list, ...(known && { catalog: `/AcroForm << /Fields [10 0 R] /DR << ${FONT} >> /DA (/F1 12 Tf 0 g) >>` }) });
/** Fields that PDFium shows one way on the screen and another way once they are part of the page. True when a picture is the only way. */
export const oddFields: Record<string, [() => Uint8Array, boolean]> = {
  'a value without a look': [() => asForm(box('/V (Anna Smith)')), true],
  'a highlight without a look beside a field': [() => asForm(box('/V (Anna) /AP << /N 11 0 R >>'), { 11: look, 12: HIGHLIGHT }, '/Annots [10 0 R 12 0 R]'), true],
  'fields the file has no list of': [() => asForm(box('/V (Anna) /AP << /N 11 0 R >>'), { 11: look }, undefined, false), false],
};

/** A drawing for a large sheet: one unit is two points over 72. */
export const largeSheet = (secret: string): Uint8Array => twoPages(KEEP, FONT, {}, { first: say(secret, 380, 24), page: '/UserUnit 2', layers: '' });

/** One photo on page 2, packed the way some programs do it. */
export const photoIn = (filter: string, data: Uint8Array): Uint8Array =>
  twoPages('q 200 0 0 200 100 100 cm /Im Do Q', `${FONT} /XObject << /Im 10 0 R >>`, {
    10: { dict: `/Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter ${filter}`, data },
  }, { layers: '' });

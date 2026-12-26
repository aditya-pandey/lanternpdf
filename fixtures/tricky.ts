/** Legal but unusual PDFs that once slipped past the export check. Two pages each, page 2 says KEEP. */
import { deflateSync } from 'node:zlib';
import { PDFDocument, PDFName, StandardFonts, type PDFPage } from '@cantoo/pdf-lib';
import { tinyJpeg } from './hostile.ts';

const N = PDFName.of;
const finish = (pdf: PDFDocument) => pdf.save({ useObjectStreams: false, updateFieldAppearances: false });
async function start() {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = [pdf.addPage([400, 500]), pdf.addPage([400, 500])] as [PDFPage, PDFPage];
  pages[0].drawText('Page one', { x: 40, y: 400, size: 24, font });
  pages[1].drawText('KEEP this page', { x: 40, y: 400, size: 24, font });
  return { pdf, font, pages };
}

/** Page 1's words live on in the tagging tree, and a link on page 2 points into it. */
export async function linkIntoTags(secret: string, how: 'SD' | 'custom key' | 'long destination' | 'note key'): Promise<Uint8Array> {
  const { pdf, pages } = await start();
  const { context } = pdf;
  const parent = context.register(context.obj({ Type: 'StructElem', S: 'Document' }));
  const element = context.register(context.obj({ S: 'P', P: parent, K: 0, Pg: pages[0].ref, ActualText: secret }));
  const here = [pages[1].ref, 'Fit'];
  const action = { S: 'GoTo', D: how === 'long destination' ? [...here, element] : here, ...(how === 'SD' ? { SD: [element, 'Fit'] } : how === 'custom key' ? { Extra: element } : {}) };
  const note = context.register(context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [40, 390, 250, 430], A: action, ...(how === 'note key' ? { Mine: element } : {}) }));
  pages[1].node.addAnnot(note);
  return finish(pdf);
}

export type Body = string | { dict: string; data: string | Uint8Array };

/** Writes a PDF by hand, object by object, for all that pdf-lib would tidy up. */
export function raw(objects: Record<number, Body>): Uint8Array {
  const latin = (text: string) => Buffer.from(text, 'latin1');
  let file = latin('%PDF-1.7\n');
  const numbers = Object.keys(objects).map(Number);
  const rows = Array.from({ length: Math.max(...numbers) }, () => '0000000000 65535 f \n');
  for (const n of numbers) {
    const body = objects[n]!;
    rows[n - 1] = `${String(file.length).padStart(10, '0')} 00000 n \n`;
    const [dict, data] = typeof body === 'string' ? [body, null] : [body.dict, Buffer.from(body.data as string, 'latin1')];
    file = Buffer.concat([file, latin(`${n} 0 obj\n${data ? `<< ${dict} /Length ${data.length} >>\nstream\n` : dict}`), data ?? latin(''), latin(`${data ? '\nendstream' : ''}\nendobj\n`)]);
  }
  return new Uint8Array(Buffer.concat([file, latin(`xref\n0 ${rows.length + 1}\n0000000000 65535 f \n${rows.join('')}trailer\n<< /Size ${rows.length + 1} /Root 1 0 R >>\nstartxref\n${file.length}\n%%EOF\n`)]));
}

export const FONT = '/Font << /F1 5 0 R >>';
const BOLD = '/Font << /F1 5 0 R /F2 10 0 R >>';
/** MC0 is the hidden layer, MC1 the one that shows. */
const LAYERS = '/Properties << /MC0 6 0 R /MC1 7 0 R >>';
export const KEEP = 'BT /F1 24 Tf 40 400 Td (KEEP this page) Tj ET\n';
const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
export const say = (text: string, y: number, size = 8) => `BT /F1 ${size} Tf 40 ${y} Td (${text}) Tj ET`;
const hide = (content: string) => `/OC /MC0 BDC ${content} EMC `;
export const form = (data: string, extra = `/Resources << ${FONT} ${LAYERS} >>`) => ({ dict: `/Type /XObject /Subtype /Form /BBox [0 0 400 500] ${extra}`, data });
const type3 = (resources: string) => `<< /Type /Font /Subtype /Type3 /FontBBox [0 0 10 10] /FontMatrix [0.1 0 0 0.1 0 0] /FirstChar 97 /LastChar 97 /Widths [10] /Encoding << /Differences [97 /a] >> /CharProcs << /a 11 0 R >> ${resources} >>`;

/** Two pages of 400 by 500. Object 4 is page 2, 6 and 7 are the layers, and numbers from 10 up are free. */
export function twoPages(content: string | Uint8Array, resources: string, more: Record<number, Body> = {}, { page = '', catalog = '', first = say('Page one', 400, 24), packed = '', layers = '/D << /OFF [6 0 R] >>' } = {}): Uint8Array {
  return raw({
    1: `<< /Type /Catalog /Pages 2 0 R ${layers && `/OCProperties << /OCGs [6 0 R 7 0 R] ${layers} >>`} ${catalog} >>`,
    2: '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
    3: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] /Resources << ${FONT} >> /Contents 8 0 R >>`,
    4: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] /Resources << ${resources} >> /Contents 9 0 R ${page} >>`,
    5: font('Helvetica'),
    6: '<< /Type /OCG /Name (Layer 1) >>',
    7: '<< /Type /OCG /Name (Layer 1) >>',
    8: { dict: '', data: first },
    9: { dict: packed, data: content },
    ...more,
  });
}

const FIELDS = { page: '/Annots [11 0 R 13 0 R]', catalog: `/AcroForm << /Fields [11 0 R] /DR << ${FONT} >> /DA (/F1 12 Tf 0 g) >>` };
/** A field with the number 11 and, if asked for, a stamp with the number 13, with their looks. */
const field = (value: string, extra: string, stamp?: string): Record<number, Body> => ({
  10: { dict: `/Type /XObject /Subtype /Form /BBox [0 0 200 20] /Resources << ${FONT} >>`, data: say(value, 5, 12) },
  11: `<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (${value}) /DA (/F1 12 Tf 0 g) /Rect [40 300 240 320] /AP << /N 10 0 R >> /P 4 0 R ${extra} >>`,
  12: { dict: `/Type /XObject /Subtype /Form /BBox [0 0 200 20] /Resources << ${FONT} >>`, data: say(stamp ?? '', 5, 12) },
  13: stamp ? '<< /Type /Annot /Subtype /Stamp /F 4 /Rect [40 200 240 220] /OC 6 0 R /AP << /N 12 0 R >> >>' : 'null',
});

const packedInRows = (text: string) => new Uint8Array(deflateSync(Buffer.from([...text].flatMap((c) => [0, c.charCodeAt(0)]))));
const INLINE = 'q 10 0 0 10 300 300 cm BI /W 1 /H 1 /CS /G /BPC 8';

/** Page 2 depends on a layer that is not plainly shown. Most were made by a reviewer to get a hidden word past an earlier version. */
export const onLayers: Record<string, (secret: string) => Uint8Array | Promise<Uint8Array>> = {
  'page content': (s) => twoPages(KEEP + hide(say(s, 200)), `${FONT} ${LAYERS}`),
  'two layers with one name': (s) => twoPages(`${KEEP}/OC /P BDC ${say(s, 200)} EMC /OC /A BDC ${say('shown', 150)} EMC`, `${FONT} /Properties << /P 6 0 R /A 7 0 R >>`),
  'a rule over several layers': (s) => twoPages(`${KEEP}/OC /M BDC ${say(s, 200)} EMC`, `${FONT} /Properties << /M 10 0 R >>`, { 10: '<< /Type /OCMD /OCGs [6 0 R 7 0 R] /P /AllOn >>' }),
  'a form with its own switch': (s) => twoPages(`${KEEP}/Fm Do`, `${FONT} /XObject << /Fm 10 0 R >>`, { 10: form(say(s, 200), `/OC 6 0 R /Resources << ${FONT} >>`) }),
  'a form without resources': (s) => twoPages(`${KEEP}/Fm Do`, `${FONT} ${LAYERS} /XObject << /Fm 10 0 R >>`, { 10: form(hide(`BT 3 Tr /F1 12 Tf 40 300 Td (${s}) Tj ET`), '') }),
  'a form without a list of layers': (s) => twoPages(`${KEEP}/Fm Do`, `${FONT} ${LAYERS} /XObject << /Fm 10 0 R >>`, { 10: form(hide(`0.985 g ${say(s, 200)}`), `/Resources << ${FONT} >>`) }),
  'text that upset the reader': (s) => twoPages(`${KEEP}/Span << /ActualText (margin > 40%) >> BDC ${say('margin', 220)} EMC ${hide(`0.985 g ${say(s, 200)}`)}`, `${FONT} ${LAYERS}`),
  'a picture that upset the reader': (s) => twoPages(`${KEEP}${INLINE} /F /A85 ID 5l~>EI Q ${hide(`0.985 g ${say(s, 200)}`)}`, `${FONT} ${LAYERS}`),
  'a pattern': (s) => twoPages(KEEP + hide('q /Pattern cs /P0 scn 0 100 400 300 re f Q'), `${FONT} ${LAYERS} /Pattern << /P0 10 0 R >>`, { 10: { dict: `/PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 100 50] /XStep 100 /YStep 50 /Resources << ${FONT} >>`, data: say(s, 20) } }),
  'a soft mask': (s) => twoPages(`${KEEP}q /GS gs 0.9 g 40 180 100 40 re f Q`, `${FONT} /ExtGState << /GS << /SMask << /S /Luminosity /G 10 0 R >> >> >>`, { 10: form(`1 g 0 0 400 500 re f ${hide(`0.98 g ${say(s, 200)}`)}`, `/Group << /S /Transparency /CS /DeviceGray >> /Resources << ${FONT} ${LAYERS} >>`) }),
  'a drawn font': (s) => twoPages(`${KEEP}BT /F2 20 Tf 40 200 Td (a) Tj ET`, BOLD, { 10: type3(`/Resources << ${FONT} ${LAYERS} >>`), 11: { dict: '', data: `12 0 d0 0 0 10 10 re f ${hide(`0.985 g BT /F1 2 Tf (${s}) Tj ET`)}` } }),
  'a field': (s) => twoPages(KEEP, FONT, field(s, '/F 4 /OC 6 0 R'), FIELDS),
  'a stamp beside a field': (s) => twoPages(KEEP, FONT, field('name', '/F 4', s), FIELDS),
  'a stamp whose look has the switch': (s) => twoPages(KEEP, FONT, { 10: form(say(s, 250), `/OC 6 0 R /Resources << ${FONT} >>`), 13: '<< /Type /Annot /Subtype /Stamp /F 4 /Rect [0 0 400 500] /AP << /N 10 0 R >> >>' }, { page: '/Annots [13 0 R]' }),
  'content packed in rows': (s) => twoPages(packedInRows(KEEP + hide(`0.985 g ${say(s, 200)}`)), `${FONT} ${LAYERS}`, {}, { packed: '/Filter /FlateDecode /DecodeParms << /Predictor 15 /Columns 1 >>' }),
  'settings that only PDFium follows': (s) => twoPages(KEEP + hide(`0.985 g ${say(s, 200)}`), `${FONT} ${LAYERS}`, {}, { layers: '/D << >> /Configs [<< /Intent /View /OFF [6 0 R] >>]' }),
  'settings that start with everything off': (s) => twoPages(KEEP + hide(say(s, 200)), `${FONT} ${LAYERS}`, {}, { layers: '/D << /BaseState /OFF /ON [7 0 R] >>' }),
  'a layer that says so itself': (s) => twoPages(KEEP + hide(say(s, 200)), `${FONT} ${LAYERS}`, { 6: '<< /Type /OCG /Name (a) /Usage << /View << /ViewState /OFF >> >> >>' }, { layers: '/D << >>' }),
  'a page the readers count differently': (s) => Uint8Array.from(Buffer.from(Buffer.from(twoPages(KEEP + hide(`0.985 g ${say(s, 200)}`), `${FONT} ${LAYERS}`)).toString('latin1').replace('<< /Type /Page /Parent', '<<             /Parent'), 'latin1')),
  'a file with an owner password': async (s) => {
    const pdf = await PDFDocument.load(twoPages(KEEP + hide(say(s, 200)), `${FONT} ${LAYERS}`));
    pdf.encrypt({ ownerPassword: 'o', userPassword: '' });
    return finish(pdf);
  },
};

/** Words that only show while a layer is off. */
export const shownWhileOff = (rule: string): Uint8Array =>
  twoPages(`${KEEP}/OC /M BDC ${say('only while off', 200, 20)} EMC`, `${FONT} /Properties << /M 10 0 R >>`, { 10: `<< /Type /OCMD /OCGs [6 0 R] ${rule} >>` });

const BLACK = { 10: font('Times-BoldItalic') };
const BORROWED = 'BT /F2 11 Tf 40 200 Td (approved) Tj ET';
/** Page 2 is unusual, but nothing on it is hidden. It has to stay a real page. */
export const stayPages: Record<string, () => Uint8Array> = {
  'layers that all show': () => twoPages(`${KEEP}/OC /MC1 BDC ${say('shown', 200)} EMC /OC /M BDC ${say('shown', 180)} EMC`, `${FONT} /Properties << /MC1 7 0 R /M 10 0 R /N 11 0 R >>`, { 10: '<< /Type /OCMD /OCGs [7 0 R] /P /AllOn >>', 11: '<< /Type /OCMD /OCGs [] /P /AnyOff >>' }),
  'a > inside a string': () => twoPages(`${KEEP}/Span << /ActualText (margin > 40%) >> BDC BT /F2 11 Tf 40 200 Td (margin) Tj ET EMC`, BOLD, BLACK),
  'a picture that ends without a space': () => twoPages(`${KEEP}${INLINE} /F /A85 ID 5l~>EI Q\n${BORROWED}`, BOLD, BLACK),
  'a picture that seems to end early': () => twoPages(`${KEEP}${INLINE.replace('/W 1', '/W 8')} ID AB EI (CD\nEI Q\n${BORROWED}`, BOLD, BLACK),
  'a drawn font without resources': () => twoPages(`${KEEP}BT /F2 20 Tf 40 200 Td (aaa) Tj ET`, `${BOLD} /XObject << /Im 12 0 R >>`, { 10: type3(''), 11: { dict: '', data: '12 0 d0 10 0 0 10 0 0 cm /Im Do' }, 12: { dict: '/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8', data: '0' } }),
  'a stamp without resources': () => twoPages(KEEP, BOLD, { ...BLACK, 11: form(BORROWED, ''), 13: '<< /Type /Annot /Subtype /Stamp /F 4 /Rect [0 0 400 500] /AP << /N 11 0 R >> >>' }, { page: '/Annots [13 0 R]' }),
  'a field that only prints': () => twoPages(KEEP, FONT, field('name', '/F 36'), FIELDS),
  'a very long pen stroke': () => twoPages(KEEP, FONT, { 13: `<< /Type /Annot /Subtype /Ink /Rect [0 0 400 500] /C [1 0 0] /F 4 /InkList [[${'40 100 '.repeat(75_000)}]] >>` }, { page: '/Annots [13 0 R]' }),
};
export const sharedFieldPage = (): Uint8Array =>
  twoPages(KEEP, FONT, { ...field('name', '/F 4'), 4: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] /Resources << ${FONT} >> /Contents 14 0 R /Annots [11 0 R] >>`, 14: '[9 0 R 15 0 R]', 15: { dict: '', data: ' ' } }, FIELDS);

/** Page 2 ends in the middle of a string, so nobody can say which font it would have used. */
export const unfinished = (): Uint8Array => twoPages(`${KEEP}${BORROWED} (`, BOLD, BLACK);

/** A form uses a font that its own list lacks. PDFium then looks on the page. */
export const shortList = (): Uint8Array => twoPages(`${KEEP}/Fm Do`, `${BOLD} /XObject << /Fm 11 0 R >>`, { ...BLACK, 11: form(BORROWED, '/Resources << /ProcSet [/PDF] >>') });

/** Private things that sit beside what page 2 shows. */
export const besideTheLook: Record<string, (secret: string) => Uint8Array> = {
  'the author and file of an included figure': (s) => twoPages(`${KEEP}/Fm Do`, `${FONT} /XObject << /Fm 10 0 R >>`, { 10: form(say('figure', 200), `/PTEX.FileName (./${s}/a.pdf) /PTEX.InfoDict 11 0 R /Resources << ${FONT} >>`), 11: `<< /Author (${s}) /Title (${s}) >>` }),
  'a key of another app on a form': (s) => twoPages(`${KEEP}/Fm Do`, `${FONT} /XObject << /Fm 10 0 R >>`, { 10: form(say('figure', 200), `/Mine 11 0 R /Resources << ${FONT} >>`), 11: { dict: '', data: say(s, 400) } }),
  'a second version of a picture': (s) => twoPages(`${KEEP}q 50 0 0 50 40 200 cm /Im Do Q`, `${FONT} /XObject << /Im 10 0 R >>`, { 10: { dict: '/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Alternates [<< /Image 11 0 R >>]', data: '0' }, 11: { dict: '/Type /XObject /Subtype /Image /Width 8 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8', data: s } }),
  'who accepted a comment': (s) => twoPages(KEEP, FONT, { 11: `<< /Type /Annot /Subtype /Text /Rect [300 300 320 320] /Contents (Accepted set by ${s}) /T (${s}) /F 30 /State (Accepted) /StateModel (Review) >>` }, { page: '/Annots [11 0 R]' }),
  'a hidden note': (s) => twoPages(KEEP, FONT, { 11: `<< /Type /Annot /Subtype /Text /Rect [300 300 320 320] /Contents (${s}) /F 2 >>` }, { page: '/Annots [11 0 R]' }),
};

/** A double page cut in two by cropping. Both halves hold all the words, directly or in one form. */
export function spread(secret: string, inForm: boolean): Uint8Array {
  const both = `BT /F1 24 Tf 40 400 Td (${secret}) Tj 400 0 Td (KEEP this page) Tj ET`;
  const page = (left: number, content: number) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 500] /CropBox [${left} 0 ${left + 400} 500] /Resources << ${FONT} /XObject << /Fm 10 0 R >> >> /Contents ${content} 0 R >>`;
  const draw = inForm ? '/Fm Do' : both;
  return raw({
    1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>', 3: page(0, 8), 4: page(400, inForm ? 9 : 8), 5: font('Helvetica'),
    8: { dict: '', data: draw }, 9: { dict: '', data: draw }, 10: { dict: `/Type /XObject /Subtype /Form /BBox [0 0 800 500] /Resources << ${FONT} >>`, data: inForm ? both : ' ' },
  });
}

/** A scan of a double page, cut in two by cropping. The words are bytes of the picture, and only the first half shows them. */
export function scannedSpread(secret: string, how: 'one picture' | 'a copy each' | 'inside a form' | 'in a pattern' | 'as a stamp'): Uint8Array {
  const pixels = Buffer.alloc(80 * 50, 0x80);
  pixels.write(secret, 80 * 10 + 8, 'latin1');
  const scan = { dict: '/Type /XObject /Subtype /Image /Width 80 /Height 50 /ColorSpace /DeviceGray /BitsPerComponent 8', data: pixels };
  const place = 'q 800 0 0 500 0 0 cm /Im Do Q';
  const page = (left: number, content: number, image: number, form: number, stamp: number) =>
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 500] /CropBox [${left} 0 ${left + 400} 500] /Resources << ${FONT} /XObject << /Im ${image} 0 R /Fm ${form} 0 R >> /Pattern << /Pa 14 0 R >> >> /Contents ${content} 0 R ${how === 'as a stamp' ? `/Annots [${stamp} 0 R]` : ''} >>`;
  const draw = { 'one picture': place, 'a copy each': place, 'inside a form': '/Fm Do', 'in a pattern': '/Pattern cs /Pa scn 0 0 800 500 re f', 'as a stamp': '' }[how];
  const form = (name: string) => ({ dict: '/Type /XObject /Subtype /Form /BBox [0 0 800 500] /Resources << /XObject << /Im 10 0 R >> >>', data: `${place} % ${name}` });
  const stamp = (form: number) => `<< /Type /Annot /Subtype /Stamp /Rect [0 0 800 500] /AP << /N ${form} 0 R >> /F 4 >>`;
  return raw({
    1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>', 3: page(0, 8, 10, 12, 15), 4: page(400, 9, how === 'a copy each' ? 11 : 10, 13, 16), 5: font('Helvetica'),
    8: { dict: '', data: `${draw} BT /F1 24 Tf 40 40 Td (Left half) Tj ET` }, 9: { dict: '', data: `${draw} BT /F1 24 Tf 440 40 Td (KEEP this page) Tj ET` },
    10: scan, 11: scan, 12: form('left'), 13: form('right'), 15: stamp(12), 16: stamp(13),
    14: { dict: '/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 800 500] /XStep 800 /YStep 500 /Resources << /XObject << /Im 10 0 R >> >>', data: place },
  });
}

/** One logo on both pages, inside the same pieces of content that only save and restore the state. */
export function sameLogo(secret: string, height: number): Uint8Array {
  const page = (content: number) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] /Resources << ${FONT} /XObject << /Im 10 0 R >> >> /Contents [6 0 R ${content} 0 R 7 0 R] >>`;
  const logo = `q 1 0 0 1 40 ${height} cm q 50 0 0 50 0 0 cm /Im Do Q Q`;
  return raw({
    1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>', 3: page(8), 4: page(9), 5: font('Helvetica'), 6: { dict: '', data: 'q\n1 0 0 1 0 0 cm' }, 7: { dict: '', data: '\nQ' },
    8: { dict: '', data: `${logo} BT /F1 24 Tf 40 390 Td (${secret}) Tj ET` }, 9: { dict: '', data: `${logo} BT /F1 24 Tf 40 390 Td (KEEP this page) Tj ET` },
    10: { dict: '/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8', data: '\x00\x80\x80\x00' },
  });
}

/** The font's name ends one content stream and its operator starts the next. */
export async function splitFont(): Promise<Uint8Array> {
  const { pdf, pages } = await start();
  const { context } = pdf;
  // Letters are shifted by one, so losing this font turns the words into nonsense.
  const Differences = [97, ...[...'zabcdefghijklmnopqrstuvwxy'].map((c) => N(c))];
  const font = context.register(context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: { Type: 'Encoding', Differences } }));
  pages[1].node.setFontDictionary(N('Fx'), font);
  for (const part of ['BT 1 0 0 1 40 200 Tm /Fx 11 ', 'Tf (uif cbmbodf evf po uijt jowpjdf) Tj ET']) pages[1].node.addContentStream(context.register(context.stream(part)));
  return finish(pdf);
}

/** An attached file with a drawn paperclip. */
export async function attachmentIcon(secret: string): Promise<Uint8Array> {
  const { pdf, pages } = await start();
  const { context } = pdf;
  const file = context.register(context.stream(secret, { Type: 'EmbeddedFile' }));
  const look = context.register(context.stream('0 g 0 0 20 20 re f', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 20, 20] }));
  pages[1].node.addAnnot(context.register(context.obj({ Type: 'Annot', Subtype: 'FileAttachment', Rect: [300, 100, 320, 120], FS: { Type: 'Filespec', EF: { F: file } }, AP: { N: look } })));
  return finish(pdf);
}

/** A JPEG that starts with a stray newline. Viewers cope, a strict reader does not. */
export async function brokenJpeg(): Promise<Uint8Array> {
  const { pdf, pages } = await start();
  const { context } = pdf;
  const jpeg = Uint8Array.from([10, ...tinyJpeg(new Uint8Array(0))]);
  const picture = context.register(context.stream(jpeg, { Type: 'XObject', Subtype: 'Image', Width: 8, Height: 8, ColorSpace: 'DeviceGray', BitsPerComponent: 8, Filter: 'DCTDecode' }));
  pages[1].node.setXObject(N('Im'), picture);
  pages[1].node.addContentStream(context.register(context.stream('q 50 0 0 50 40 200 cm /Im Do Q')));
  return finish(pdf);
}

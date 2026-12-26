/** Files to read: chapters, links, turned and cropped pages, a photo beside words, and one that is locked. */
import jpeg from 'jpeg-js';
import { degrees, PDFDocument, PDFHexString, PDFName, PDFString, rgb, StandardFonts, type PDFDict, type PDFFont, type PDFPage, type PDFRef } from '@cantoo/pdf-lib';

const A4: [number, number] = [595, 842];
/** Each page of `turned` holds the same words, turned and cropped in its own way. */
export const WAYS = [
  { turn: 0, crop: null },
  { turn: 90, crop: null },
  { turn: 180, crop: null },
  { turn: 270, crop: null },
  { turn: 0, crop: [40, 300, 500, 480] },
  { turn: 90, crop: [40, 300, 500, 480] },
] as const;

export async function turned(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const { turn, crop } of WAYS) {
    const page = pdf.addPage(A4);
    page.drawText('Quiet harbour', { x: 80, y: 700, size: 24, font });
    page.drawText('boats at rest', { x: 80, y: 400, size: 14, font });
    page.drawText('upwards', { x: 420, y: 500, size: 18, font, rotate: degrees(90) });
    page.setRotation(degrees(turn));
    if (crop) page.setCropBox(...crop);
  }
  return pdf.save();
}

/** Two columns, a word broken over two lines, a wide space, and letters with accents. */
export async function columns(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.TimesRoman);
  const page = pdf.addPage(A4);
  const write = (text: string, x: number, y: number) => page.drawText(text, { x, y, size: 12, font });
  ['The café opens early and serves an exam-', 'ple of what is best about the town.', 'Nobody waits long.'].forEach((line, i) => write(line, 60, 700 - i * 16));
  ['The second column begins', 'where the first one ends.'].forEach((line, i) => write(line, 330, 700 - i * 16));
  write('Total', 60, 500);
  write('112.50', 480, 500);
  return pdf.save();
}

type Chapter = { title: string; page: number; y?: number; within?: Chapter[]; how?: 'action' | 'name' };

function addChapters(pdf: PDFDocument, chapters: Chapter[], toDest: (chapter: Chapter) => ReturnType<typeof dest>): void {
  const { context } = pdf;
  const build = (list: Chapter[], parent: PDFRef): [PDFRef, PDFRef] => {
    const refs = list.map(() => context.nextRef());
    list.forEach((chapter, i) => {
      const own = context.obj({ Title: PDFHexString.fromText(chapter.title), Parent: parent }) as PDFDict;
      if (chapter.how === 'action') own.set(PDFName.of('A'), context.obj({ S: 'GoTo', D: toDest(chapter) }));
      else if (chapter.how === 'name') own.set(PDFName.of('Dest'), PDFString.of('harbour'));
      else own.set(PDFName.of('Dest'), toDest(chapter));
      if (i) own.set(PDFName.of('Prev'), refs[i - 1]!);
      if (refs[i + 1]) own.set(PDFName.of('Next'), refs[i + 1]!);
      if (chapter.within) {
        const [first, last] = build(chapter.within, refs[i]!);
        own.set(PDFName.of('First'), first);
        own.set(PDFName.of('Last'), last);
      }
      context.assign(refs[i]!, own);
    });
    return [refs[0]!, refs.at(-1)!];
  };
  const root = context.nextRef();
  const [first, last] = build(chapters, root);
  context.assign(root, context.obj({ Type: 'Outlines', First: first, Last: last }));
  pdf.catalog.set(PDFName.of('Outlines'), root);
}
const dest = (pdf: PDFDocument, page: PDFPage, y?: number) => pdf.context.obj(y === undefined ? [page.ref, 'Fit'] : [page.ref, 'XYZ', null, y, null]);

/** A small guide of `pages` pages, with chapters, a list of links on its first page and a photo on its second. */
export async function guide(pages = 6, lock?: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const fonts = { r: await pdf.embedFont(StandardFonts.TimesRoman), b: await pdf.embedFont(StandardFonts.HelveticaBold) };
  const all = Array.from({ length: pages }, () => pdf.addPage(A4));
  all.forEach((page, i) => {
    page.drawText(i ? `Chapter ${i}` : 'Harbour guide', { x: 64, y: 760, size: 26, font: fonts.b });
    for (let k = 0; k < 12; k++) page.drawText(`Line ${k + 1} of page ${i + 1} tells of boats, tides and rope.`, { x: 64, y: 700 - k * 20, size: 13, font: fonts.r });
    if (i === 3) page.drawText('The lighthouse stands here.', { x: 64, y: 200, size: 13, font: fonts.r });
  });
  links(pdf, all, fonts.r);
  const [width, height] = [240, 160];
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([40 + y, 90, 160 - (x >> 2), 255], (y * width + x) * 4);
  all[1]!.drawImage(await pdf.embedJpg(jpeg.encode({ data, width, height }, 88).data), { x: 64, y: 180, width: 240, height: 160 });
  all[1]!.drawRectangle({ x: 340, y: 180, width: 120, height: 160, color: rgb(0.9, 0.9, 0.95) });
  pdf.catalog.set(PDFName.of('Names'), pdf.context.obj({ Dests: { Names: [PDFString.of('harbour'), dest(pdf, all[Math.min(4, pages - 1)]!, 700)] } }));
  addChapters(
    pdf,
    [
      { title: 'Welcome', page: 0 },
      { title: 'Boats – old & new', page: 1, y: 700, within: [{ title: 'Ropes', page: 2 }, { title: 'The lighthouse', page: 3, y: 220, how: 'action' }] },
      { title: 'Leaving', page: 4, how: 'name' },
    ],
    ({ page, y }) => dest(pdf, all[Math.min(page, pages - 1)]!, y),
  );
  if (lock) pdf.encrypt({ userPassword: lock, ownerPassword: `${lock} owner` });
  return pdf.save();
}

function links(pdf: PDFDocument, all: PDFPage[], font: PDFFont): void {
  const { context } = pdf;
  const first = all[0]!;
  const add = (rect: number[], more: Record<string, unknown>) => {
    first.node.addAnnot(context.register(context.obj({ Type: 'Annot', Subtype: 'Link', Rect: rect, Border: [0, 0, 0], ...more } as never)));
  };
  const uri = (address: string) => ({ A: { S: 'URI', URI: PDFString.of(address) } });
  ['See the lighthouse', 'Our web page', 'Write to us', 'Run a script', 'Open a file', 'Or read www.example.org/tides by the sea'].forEach((text, i) => first.drawText(text, { x: 64, y: 400 - i * 30, size: 13, font }));
  add([64, 396, 200, 412], { Dest: dest(pdf, all[Math.min(3, all.length - 1)]!, 220) });
  add([64, 366, 200, 382], uri('https://example.org/boats?a=1&b=2'));
  add([64, 336, 200, 352], uri('mailto:harbour@example.org'));
  add([64, 306, 200, 322], { A: { S: 'JavaScript', JS: PDFString.of('app.alert(1)') } });
  add([64, 276, 200, 292], uri('file:///etc/passwd'));
}

/** Many pages, some wide, some small, one enormous and some without words. Page 1000 has a word of its own. */
export async function thick(pages: number): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.TimesRoman);
  for (let i = 1; i <= pages; i++) {
    const page = pdf.addPage(i === 700 ? [6000, 9000] : i % 9 === 0 ? [842, 595] : i % 50 === 0 ? [298, 420] : A4);
    const { height } = page.getSize();
    if (i % 100 === 77) page.drawRectangle({ x: 60, y: 60, width: 200, height: 200, color: rgb(0.2, 0.5, 0.6) });
    else for (let k = 0; k < 24 && height - 60 - k * 26 > 30; k++) page.drawText(`${i}.${k + 1} The keeper of the light wrote down wind and weather.`, { x: 40, y: height - 60 - k * 26, size: i === 700 ? 160 : 11, font });
    if (i === 1000) page.drawText('Marzipan', { x: 40, y: 20, size: 11, font });
  }
  return pdf.save();
}

/** Two pages that are nothing but pictures, as a scanner makes them. */
export async function scan(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  for (const seed of [3, 8]) {
    const [width, height] = [595, 842];
    const data = Buffer.alloc(width * height * 4, 252);
    for (let line = 0; line < 30; line++)
      for (let x = 70; x < 70 + ((line * 131 * seed) % 300) + 150; x++) if ((x * 7 * seed + line) % 11 > 3) for (let y = 0; y < 7; y++) data.fill(60, ((90 + line * 22 + y) * width + x) * 4, ((90 + line * 22 + y) * width + x) * 4 + 3);
    pdf.addPage(A4).drawImage(await pdf.embedJpg(jpeg.encode({ data, width, height }, 80).data), { x: 0, y: 0, width, height });
  }
  return pdf.save();
}

/** Words that a crop leaves outside the page, and web addresses that were typed carelessly. */
export async function careless(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage(A4);
  page.setCropBox(0, 400, 595, 442);
  page.drawText('Visible harbour words', { x: 64, y: 700, size: 14, font });
  page.drawText('Outside harbour secret', { x: 64, y: 200, size: 14, font });
  page.drawText('www.outside.example.org', { x: 64, y: 160, size: 14, font });
  const address = (uri: string, y: number) =>
    pdf.context.register(pdf.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [64, y, 200, y + 14], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of(uri) } }));
  page.node.set(PDFName.of('Annots'), pdf.context.obj([address('https://example.org/my file.pdf', 640), address('https://example.org ', 620), address('mailto:the harbour@example.org', 600), address('https://example.org/%20/a?b=c d', 580), address('https://outside.example.org', 120)]));
  return pdf.save();
}

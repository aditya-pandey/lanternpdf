/**
 * PDFs that hide a secret in places redaction tools forget.
 * Every file has two pages. The secret belongs to page 1, page 2 says KEEP and must survive.
 */
import { PDFDocument, PDFHexString, PDFName, PDFString, StandardFonts, type PDFPage, type PDFRef } from '@cantoo/pdf-lib';

export interface Hostile {
  name: string;
  secret: string;
  /** Hidden in document data rather than page 1's own content, so scrubbing alone must remove it. */
  scrubOnly?: boolean;
  build(): Promise<Uint8Array>;
}

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

async function base(first = 'Page one'): Promise<{ pdf: PDFDocument; one: PDFPage; two: PDFPage }> {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const one = pdf.addPage([400, 500]);
  const two = pdf.addPage([400, 500]);
  one.drawText(first, { x: 40, y: 400, size: 24, font });
  two.drawText('KEEP this page', { x: 40, y: 400, size: 24, font });
  return { pdf, one, two };
}

const finish = (pdf: PDFDocument, objectStreams = true) => pdf.save({ useObjectStreams: objectStreams, updateFieldAppearances: false });

function append(pdf: PDFDocument, page: PDFPage, content: string): void {
  page.node.addContentStream(pdf.context.register(pdf.context.stream(content)));
}

/** A picture whose raw pixel bytes spell the secret, so finding the word means the original picture leaked. */
function spelledImage(pdf: PDFDocument, secret: string): PDFRef {
  const width = 60;
  const height = 60;
  const word = ascii(`${secret} `);
  const pixels = Uint8Array.from({ length: width * height * 3 }, (_, i) => word[i % word.length]!);
  return pdf.context.register(
    pdf.context.flateStream(pixels, {
      Type: 'XObject', Subtype: 'Image', Width: width, Height: height, ColorSpace: 'DeviceRGB', BitsPerComponent: 8,
    }),
  );
}

const xobject = (page: PDFPage, name: string, ref: PDFRef) => page.node.setXObject(PDFName.of(name), ref);

/** Smallest real JPEG: 8 by 8 grey, with whatever is put in front of its tables. */
export function tinyJpeg(extra: Uint8Array): Uint8Array {
  const table = (kind: number) => jpegSegment(0xc4, Uint8Array.from([kind, 1, ...new Array(16).fill(0)]));
  const body = [
    ...jpegSegment(0xdb, Uint8Array.from([0, ...new Array(64).fill(16)])),
    ...jpegSegment(0xc0, Uint8Array.from([8, 0, 8, 0, 8, 1, 1, 0x11, 0])),
    ...table(0x00),
    ...table(0x10),
    ...jpegSegment(0xda, Uint8Array.from([1, 1, 0, 0, 63, 0])),
    0x3f, 0xff, 0xd9,
  ];
  return Uint8Array.from([0xff, 0xd8, ...extra, ...body]);
}

export const jpegSegment = (marker: number, payload: Uint8Array): Uint8Array =>
  Uint8Array.from([0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 255, ...payload]);

export const hostile: Hostile[] = [
  {
    name: 'live text',
    secret: 'LIVETEXTSECRET',
    build: async () => finish((await base('LIVETEXTSECRET')).pdf),
  },
  {
    name: 'invisible text over a scan',
    secret: 'OCRLAYERSECRET',
    async build() {
      const { pdf, one } = await base();
      xobject(one, 'Scan', spelledImage(pdf, 'OCRLAYERSECRET'));
      const font = await pdf.embedFont(StandardFonts.Helvetica);
      one.node.setFontDictionary(PDFName.of('Ocr'), font.ref);
      append(pdf, one, 'q 200 0 0 200 40 100 cm /Scan Do Q BT 3 Tr /Ocr 12 Tf 40 300 Td (OCRLAYERSECRET) Tj ET');
      return finish(pdf);
    },
  },
  {
    name: 'text inside nested forms',
    secret: 'NESTEDFORMSECRET',
    async build() {
      const { pdf, one } = await base();
      const font = await pdf.embedFont(StandardFonts.Helvetica);
      const form = (content: string, resources: object) =>
        pdf.context.register(pdf.context.flateStream(content, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 400, 500], Resources: resources as never }));
      const inner = form('BT /F 14 Tf 40 200 Td (NESTEDFORMSECRET) Tj ET', { Font: { F: font.ref } });
      xobject(one, 'Outer', form('/Inner Do', { XObject: { Inner: inner } }));
      append(pdf, one, '/Outer Do');
      return finish(pdf);
    },
  },
  {
    name: 'replacement text',
    secret: 'ACTUALTEXTSECRET',
    async build() {
      const { pdf, one } = await base();
      append(pdf, one, '/Span <</ActualText (ACTUALTEXTSECRET)>> BDC q 0 0 1 rg 40 200 50 50 re f Q EMC');
      return finish(pdf);
    },
  },
  {
    name: 'a note on the page',
    secret: 'ANNOTATIONSECRET',
    async build() {
      const { pdf, one } = await base();
      one.node.addAnnot(pdf.context.register(pdf.context.obj({
        Type: 'Annot', Subtype: 'Text', Rect: [40, 300, 60, 320], Contents: PDFString.of('ANNOTATIONSECRET'), T: PDFString.of('ANNOTATIONSECRET author'),
      })));
      return finish(pdf);
    },
  },
  {
    name: 'a form value shared with the kept page',
    secret: 'FORMVALUESECRET',
    async build() {
      const { pdf, one, two } = await base();
      const field = pdf.getForm().createTextField('person');
      field.setText('FORMVALUESECRET');
      field.addToPage(one, { x: 40, y: 200, width: 200, height: 24 });
      const other = pdf.getForm().createTextField('kept');
      other.setText('KEEPFIELD');
      other.addToPage(two, { x: 40, y: 200, width: 200, height: 24 });
      const [mine] = field.acroField.getWidgets();
      other.acroField.getWidgets()[0]!.dict.set(PDFName.of('Neighbour'), pdf.context.obj({ Mine: mine!.dict }));
      return finish(pdf);
    },
  },
  {
    name: 'resources shared by both pages',
    secret: 'SHAREDSECRET',
    async build() {
      const { pdf, one, two } = await base();
      const image = spelledImage(pdf, 'SHAREDSECRET');
      xobject(one, 'Mine', image);
      append(pdf, one, 'q 100 0 0 100 40 100 cm /Mine Do Q');
      const fonts = pdf.context.obj({});
      for (const page of [one, two]) {
        const own = page.node.Resources()!.lookup(PDFName.of('Font')) as unknown as { entries(): [PDFName, never][] };
        for (const [key, value] of own.entries()) fonts.set(key, value);
      }
      const shared = pdf.context.register(pdf.context.obj({ Font: fonts, XObject: { Mine: image } }));
      one.node.set(PDFName.of('Resources'), shared);
      two.node.set(PDFName.of('Resources'), shared);
      return finish(pdf);
    },
  },
  {
    name: 'text outside the crop',
    secret: 'CROPPEDSECRET',
    async build() {
      const { pdf, one } = await base();
      const font = await pdf.embedFont(StandardFonts.Helvetica);
      one.drawText('CROPPEDSECRET', { x: 40, y: 40, size: 14, font });
      one.setCropBox(0, 200, 400, 300);
      return finish(pdf);
    },
  },
  {
    name: 'an older revision',
    secret: 'REVISIONSECRET',
    scrubOnly: true,
    async build() {
      const { pdf, one } = await base();
      const contents = pdf.context.register(pdf.context.stream('BT ET %REVISIONSECRET'));
      one.node.addContentStream(contents);
      const first = Buffer.from(await finish(pdf, false));
      const text = first.toString('latin1');
      const previous = Number(/startxref\s+(\d+)/.exec(text)![1]);
      const root = /\/Root (\d+ 0 R)/.exec(text)![1];
      const size = /\/Size (\d+)/.exec(text)![1];
      const number = contents.objectNumber;
      const replacement = `${number} 0 obj\n<</Length 5>>\nstream\nBT ET\nendstream\nendobj\n`;
      const at = first.length + 1;
      const xref = `xref\n${number} 1\n${String(at).padStart(10, '0')} 00000 n \ntrailer\n<</Size ${size}/Root ${root}/Prev ${previous}>>\nstartxref\n${at + replacement.length}\n%%EOF\n`;
      return new Uint8Array(Buffer.concat([first, Buffer.from(`\n${replacement}${xref}`, 'latin1')]));
    },
  },
  {
    name: 'title, XMP and page metadata',
    secret: 'METADATASECRET',
    scrubOnly: true,
    async build() {
      const { pdf, two } = await base();
      pdf.setTitle('METADATASECRET title');
      pdf.setAuthor('METADATASECRET author');
      const xmp = () => pdf.context.register(pdf.context.stream('<x:xmpmeta>METADATASECRET</x:xmpmeta>', { Type: 'Metadata', Subtype: 'XML' }));
      pdf.catalog.set(PDFName.of('Metadata'), xmp());
      two.node.set(PDFName.of('Metadata'), xmp());
      two.node.set(PDFName.of('PieceInfo'), pdf.context.obj({ App: { Private: PDFString.of('METADATASECRET') } }));
      const image = spelledImage(pdf, 'pixels');
      (pdf.context.lookup(image) as unknown as { dict: { set(k: PDFName, v: PDFRef): void } }).dict.set(PDFName.of('Metadata'), xmp());
      xobject(two, 'Pic', image);
      append(pdf, two, 'q 50 0 0 50 40 100 cm /Pic Do Q');
      return finish(pdf);
    },
  },
  {
    name: 'page thumbnail',
    secret: 'THUMBNAILSECRET',
    scrubOnly: true,
    async build() {
      const { pdf, two } = await base();
      two.node.set(PDFName.of('Thumb'), spelledImage(pdf, 'THUMBNAILSECRET'));
      return finish(pdf);
    },
  },
  {
    name: 'attachment, bookmark and script',
    secret: 'ATTACHEDSECRET',
    scrubOnly: true,
    async build() {
      const { pdf, one, two } = await base();
      await pdf.attach(ascii('ATTACHEDSECRET inside a file'), 'ATTACHEDSECRET.txt', { mimeType: 'text/plain' });
      pdf.addJavaScript('main', 'app.alert("ATTACHEDSECRET")');
      const item = pdf.context.nextRef();
      const outline = pdf.context.register(pdf.context.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 }));
      pdf.context.assign(item, pdf.context.obj({ Title: PDFHexString.fromText('ATTACHEDSECRET'), Parent: outline, Dest: [one.ref, 'Fit'] }));
      pdf.catalog.set(PDFName.of('Outlines'), outline);
      const file = pdf.context.register(pdf.context.stream('ATTACHEDSECRET', { Type: 'EmbeddedFile' }));
      two.node.addAnnot(pdf.context.register(pdf.context.obj({
        Type: 'Annot', Subtype: 'FileAttachment', Rect: [0, 0, 20, 20], FS: { Type: 'Filespec', F: PDFString.of('ATTACHEDSECRET.txt'), EF: { F: file } },
      })));
      return finish(pdf);
    },
  },
  {
    name: 'camera data inside a photo',
    secret: 'EXIFSECRET',
    scrubOnly: true,
    async build() {
      const { pdf, two } = await base();
      const jpeg = tinyJpeg(Uint8Array.from([
        ...jpegSegment(0xe1, ascii('Exif\0\0EXIFSECRET 51.5007 N 0.1246 W')),
        ...jpegSegment(0xfe, ascii('EXIFSECRET comment')),
      ]));
      const photo = pdf.context.register(pdf.context.stream(Uint8Array.from([...jpeg, ...ascii('EXIFSECRET motion photo')]), {
        Type: 'XObject', Subtype: 'Image', Width: 8, Height: 8, ColorSpace: 'DeviceGray', BitsPerComponent: 8, Filter: 'DCTDecode',
      }));
      xobject(two, 'Photo', photo);
      append(pdf, two, 'q 50 0 0 50 40 100 cm /Photo Do Q');
      return finish(pdf);
    },
  },
];

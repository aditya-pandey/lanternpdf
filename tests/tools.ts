import { readFileSync } from 'node:fs';
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFRawStream, PDFStream, PDFString, type PDFObject } from '@cantoo/pdf-lib';
import jpegJs from 'jpeg-js';
import { bytesSource, Pdfium } from '../src/engine/pdfium.ts';
import { compile, type Codec, type Request } from '../src/export/compile.ts';
import { worstPatch } from '../src/export/look.ts';
import { verify } from '../src/export/verify.ts';

export const loadEngine = () =>
  Pdfium.load({ binary: new Uint8Array(readFileSync('node_modules/@embedpdf/pdfium/dist/pdfium.wasm')) });

export const codec: Codec = {
  jpeg: async (pixels, quality) => new Uint8Array(jpegJs.encode({ ...pixels, data: Buffer.from(pixels.data.buffer) }, quality * 100).data),
};

/** Never picks the JPEG, which is slow to write here. */
export const lossless: Codec = { jpeg: async () => ({ length: Infinity }) as Uint8Array };

const latin = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');
const unhex = (text: string) => text.replace(/<([0-9A-Fa-f\s]+)>/g, (_, hex: string) => ` ${Buffer.from(hex.replace(/\s/g, ''), 'hex').toString('latin1')} `);

/** Every place a word can hide: raw bytes, every string, every unpacked stream, and what a reader would copy out. */
export async function findSecret(engine: Pdfium, bytes: Uint8Array, secret: string): Promise<string[]> {
  const wide = [...secret].map((c) => `\0${c}`).join('');
  const has = (text: string) => text.includes(secret) || text.includes(wide);
  const hits: string[] = [];
  if (has(latin(bytes))) hits.push('raw bytes');
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false, password: '' });
  const walk = (o: PDFObject | undefined, where: string): void => {
    if (o instanceof PDFString || o instanceof PDFHexString) {
      if (has(o.decodeText()) || has(latin(o.asBytes()))) hits.push(`string in ${where}`);
    } else if (o instanceof PDFArray) o.asArray().forEach((v) => walk(v, where));
    else if (o instanceof PDFDict) o.entries().forEach(([k, v]) => walk(v, `${where} ${k.asString()}`));
    else if (o instanceof PDFStream) {
      walk(o.dict, where);
      if (!(o instanceof PDFRawStream)) return;
      if (has(latin(o.contents))) hits.push(`stream ${where}`);
      try {
        const text = latin(decodePDFRawStream(o).decode());
        if (has(text) || has(unhex(text))) hits.push(`unpacked stream ${where}`);
      } catch {
        // Picture formats have no text form. Their raw bytes were searched above.
      }
    }
  };
  for (const [ref, object] of pdf.context.enumerateIndirectObjects()) walk(object, ref.toString());
  walk(pdf.context.trailerInfo.Info && pdf.context.lookup(pdf.context.trailerInfo.Info), 'info');
  const file = engine.open(bytesSource(bytes));
  for (let i = 0; i < file.pageCount; i++) if (has(file.text(i))) hits.push(`copyable text on page ${i + 1}`);
  file.close();
  return hits;
}

export const box = { id: 'm', x: 0.05, y: 0.1, width: 0.8, height: 0.2 };

/** Exports the pages of one file, checks the result, and says what page 2 of it looks like. */
export async function exported(engine: Pdfium, original: Uint8Array, { blackOut = false, scrub = true, indexes = [0, 1] } = {}) {
  const source = engine.open(bytesSource(original));
  const sources = new Map([['s', source]]);
  const wanted: Request = { scrub, pages: indexes.map((index) => ({ source: 's', index, turn: 0, marks: blackOut && !index ? [box] : [] })) };
  const bytes = await compile(engine, sources, wanted, lossless);
  const { problems, pictures } = await verify(engine, bytes, wanted, sources);
  const file = engine.open(bytesSource(bytes));
  const text = file.text(1);
  const seen = file.render(1, 1667, 2083);
  const difference = worstPatch(source.render(1, 1667, 2083), seen);
  const links = file.inventory(1).annotations;
  file.close();
  source.close();
  return { bytes, problems, pictures, text, seen, difference, links };
}

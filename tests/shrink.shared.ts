import { PDFDocument, PDFName, PDFRawStream } from '@cantoo/pdf-lib';
import { bytesSource, type Pdfium } from '../src/engine/pdfium.ts';
import { compile, type Request } from '../src/export/compile.ts';
import { shrink } from '../src/export/shrink.ts';
import { compare } from '../src/export/compare.ts';
import { codec } from './tools.ts';

/** Builds a file as the app does, then packs it to a size and checks it as the app does. */
export async function packed(engine: Pdfium, original: Uint8Array, limit: number, change: Partial<Request> = {}, how = codec, sample?: number) {
  const source = engine.open(bytesSource(original));
  const request: Request = { scrub: true, pages: Array.from({ length: source.pageCount }, (_, index) => ({ source: 's', index, turn: 0, marks: [] })), ...change };
  const finished = (await compile(engine, new Map([['s', source]]), request, how)) as Uint8Array<ArrayBuffer>;
  const steps: [number, number][] = [];
  const result = await shrink(engine, finished, limit, how, (done, of) => steps.push([done, of]), sample);
  source.close();
  return { finished, steps, ...result, problems: await compare(engine, finished, result.bytes, request) };
}
export const picturesOf = async (bytes: Uint8Array) =>
  (await PDFDocument.load(bytes, { updateMetadata: false })).context.enumerateIndirectObjects().flatMap(([, o]) => (o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image') ? [o] : []));
export const widthsOf = async (bytes: Uint8Array) => (await picturesOf(bytes)).map((o) => Number(String(o.dict.get(PDFName.of('Width')))));


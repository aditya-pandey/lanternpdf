/** Short-lived worker: builds files, or checks them. Closed after each run, because its memory never shrinks. */
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import { blobSource } from '../engine/blob.ts';
import { Pdfium, type PdfDocument } from '../engine/pdfium.ts';
import { report, serve } from '../engine/rpc.ts';
import { compare } from './compare.ts';
import { compile, type Codec, type Request } from './compile.ts';
import { shrink, type Shrunk } from './shrink.ts';
import { verify, type Report } from './verify.ts';

const engine = Pdfium.load({ url: wasmUrl });
const sources = new Map<string, PdfDocument>();

const codec: Codec = {
  async jpeg({ width, height, data }, quality) {
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d')!.putImageData(new ImageData(data, width, height), 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    if (blob.type !== 'image/jpeg') throw new Error('This device cannot write JPEG pictures.');
    return new Uint8Array(await blob.arrayBuffer());
  },
};

const bytesOf = async (file: Blob) => new Uint8Array(await file.arrayBuffer());

const handlers = {
  async open(files: { id: string; pdf: Blob }[]): Promise<void> {
    const pdfium = await engine;
    for (const { id, pdf } of files) sources.set(id, pdfium.open(blobSource(pdf)));
  },
  async compile(request: Request): Promise<Blob> {
    const bytes = await compile(await engine, sources, request, codec, (done) => report(done));
    return new Blob([bytes], { type: 'application/pdf' });
  },
  async verify(file: Blob, request: Request): Promise<Report> {
    return verify(await engine, await bytesOf(file), request, sources, (done) => report(done));
  },
  /** Needs no originals, and has none. */
  async shrink(file: Blob, limit: number): Promise<Omit<Shrunk, 'bytes'> & { file: Blob }> {
    const { bytes, ...told } = await shrink(await engine, await bytesOf(file), limit, codec, (done, of) => report({ done, of }));
    return { file: new Blob([bytes], { type: 'application/pdf' }), ...told };
  },
  async compare(before: Blob, after: Blob, request: Request): Promise<string[]> {
    return compare(await engine, await bytesOf(before), await bytesOf(after), request, (done, of) => report({ done, of }));
  },
};

export type ExportWorker = typeof handlers;
serve(handlers);

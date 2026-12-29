/** Long-lived worker: opens files and draws pages for the screen. */
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import { blobSource } from './blob.ts';
import { isMirrored, jpegToPdf, pixelsToPdf } from './images.ts';
import { INKS, type Marked } from '../core/marker.ts';
import type { Facts } from '../core/recipe.ts';
import { factsOf, signedIn } from './layers.ts';
import { layerOf, type Layer } from './lines.ts';
import { darken } from './night.ts';
import { Pdfium, type Box, type Chapter, type Link, type PdfDocument, type Pixels, type Size, type Spot } from './pdfium.ts';
import { handOver, NO_ENGINE, serve, WorkerError } from './rpc.ts';

let engine: Promise<Pdfium> | undefined;
const start = () =>
  (engine ??= Pdfium.load({ url: wasmUrl }).catch(() => {
    throw new WorkerError(NO_ENGINE, 'crashed');
  }));
const documents = new Map<string, PdfDocument>();

/** A phone holds no more than this in one canvas. */
const MOST_IN_CANVAS = 16_000_000;

/** Where photos lie, for files whose pages were shown dark. */
const photos = new WeakMap<PdfDocument, Map<number, Box[]>>();

function opened(id: string): PdfDocument {
  const document = documents.get(id);
  if (!document) throw new Error('This file is no longer open.');
  return document;
}

function pagesOf(document: PdfDocument): Size[] {
  if (!document.pageCount) throw new Error('There are no pages in this PDF.');
  return Array.from({ length: document.pageCount }, (_, i) => document.size(i));
}

async function picture(pixels: Pixels): Promise<ImageBitmap> {
  const made = await createImageBitmap(new ImageData(pixels.data, pixels.width, pixels.height));
  return handOver(made, [made]);
}
function photosOn(document: PdfDocument, index: number): Box[] {
  const known = photos.get(document) ?? new Map<number, Box[]>();
  photos.set(document, known);
  if (!known.has(index)) known.set(index, document.photos(index));
  return known.get(index)!;
}

/** The photo a page consists of: as the camera wrote it where the page still holds that, or else drawn again. */
async function photoOn(document: PdfDocument): Promise<Blob> {
  let bytes: Uint8Array | undefined;
  let size: Size | undefined;
  document.eachShown(0, (shown) => ((bytes = shown.raw()), (size = shown.pixels)), 0);
  if (!bytes || !size) throw new Error('There is no photo on this page.');
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return new Blob([bytes.slice()], { type: 'image/jpeg' });
  const by = Math.min(1, Math.sqrt(MOST_IN_CANVAS / (size.width * size.height)));
  const { width, height, data } = document.render(0, Math.max(1, Math.floor(size.width * by)), Math.max(1, Math.floor(size.height * by)));
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d')!.putImageData(new ImageData(data, width, height), 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

async function photoToPdf(blob: Blob): Promise<Blob> {
  const pdfium = await start();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  if (jpeg && !isMirrored(bytes)) return new Blob([jpegToPdf(pdfium, bytes)]);
  const picture = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(picture.width, picture.height);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, picture.width, picture.height);
  context.drawImage(picture, 0, 0);
  picture.close();
  if (jpeg) {
    const upright = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
    return new Blob([jpegToPdf(pdfium, new Uint8Array(await upright.arrayBuffer()))]);
  }
  return new Blob([pixelsToPdf(pdfium, context.getImageData(0, 0, canvas.width, canvas.height))]);
}

const handlers = {
  async open(id: string, file: Blob, photo: boolean): Promise<{ pdf: Blob; pages: Size[]; facts: Facts }> {
    const pdf = photo ? await photoToPdf(file) : file;
    const document = (await start()).open(blobSource(pdf));
    try {
      const pages = pagesOf(document);
      const facts = await factsOf(document, photo);
      documents.set(id, document);
      return { pdf, pages, facts };
    } catch (error) {
      document.close();
      throw error;
    }
  },

  /** For a file that was made from a photo, to make its page anew. */
  photo: (id: string): Promise<Blob> => photoOn(opened(id)),

  async render(id: string, index: number, width: number, height: number, dark = false): Promise<ImageBitmap> {
    const document = opened(id);
    const pixels = document.render(index, width, height);
    if (dark) darken(pixels, photosOn(document, index));
    return picture(pixels);
  },

  // For reading. Opening leaves out what only an export needs to know, so the first page is there sooner.

  async openToRead(id: string, pdf: Blob, password?: string): Promise<Size[]> {
    const document = (await start()).open(blobSource(pdf), password);
    try {
      const pages = pagesOf(document);
      documents.set(id, document);
      return pages;
    } catch (error) {
      document.close();
      throw error;
    }
  },
  chapters: (id: string): Chapter[] => opened(id).chapters(),
  /** Everything on a page that can be chosen or pressed. Never ask for a page with a black box (`Book.read`). */
  words(id: string, index: number): Layer & { links: Link[] } {
    const document = opened(id);
    const layer = layerOf(document.glyphs(index));
    return handOver({ ...layer, links: document.links(index) }, [layer.boxes.buffer]);
  },
  plain: (id: string, index: number): string => layerOf(opened(id).glyphs(index)).text,
  /** How far down its page a chapter or a link points, from 0 to 1. */
  spot: (id: string, index: number, at: Spot): number => opened(id).spot(index, at),
  async renderPart(id: string, index: number, whole: Size, part: { x: number; y: number } & Size, dark: boolean): Promise<ImageBitmap> {
    const document = opened(id);
    const pixels = document.renderPart(index, whole, part);
    if (dark) {
      const inPart = (n: number, all: number, from: number, size: number) => Math.min(Math.max((n * all - from) / size, 0), 1);
      const lie = photosOn(document, index).map(({ left, top, right, bottom }) => ({
        left: inPart(left, whole.width, part.x, part.width),
        right: inPart(right, whole.width, part.x, part.width),
        top: inPart(top, whole.height, part.y, part.height),
        bottom: inPart(bottom, whole.height, part.y, part.height),
      }));
      darken(pixels, lie.filter((b) => b.right > b.left && b.bottom > b.top));
    }
    return picture(pixels);
  },

  /** A copy of an open file with the marks in it. What is open stays as it is, so a locked file needs no password again and its copy is locked too. */
  async marked(id: string, marks: Marked[]): Promise<{ pdf: Blob; signed: boolean }> {
    const document = opened(id);
    const signed = await signedIn(document);
    const laid: [number, number][] = [];
    try {
      for (const index of new Set(marks.map((m) => m.index))) {
        const here = marks.filter((m) => m.index === index).map(({ areas, colour, note }) => ({ areas, ink: INKS[colour], note }));
        document.mark(index, here);
        laid.push([index, here.length]);
      }
      return { pdf: new Blob([document.save()], { type: 'application/pdf' }), signed };
    } finally {
      for (const [index, count] of laid) document.unmark(index, count);
    }
  },

  close(id: string): void {
    documents.get(id)?.close();
    documents.delete(id);
  },

  /** Used only by the packaged-app check, to prove a worker cannot reach the network. */
  async probe(url: string): Promise<string> {
    if (!import.meta.env.VITE_SELFTEST) return 'off';
    return fetch(url, { mode: 'no-cors' }).then(() => 'reached', () => 'blocked');
  },
};

export type PagesWorker = typeof handlers;
serve(handlers);

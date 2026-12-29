/** Long-lived worker: opens files and draws pages for the screen. */
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import { blobSource } from './blob.ts';
import type { Change } from '../core/edits.ts';
import type { Bit, Draft, Shaped, Watermark } from './draft.ts';
import { isMirrored, jpegToPdf, pixelsToPdf } from './images.ts';
import { INKS, type Marked } from '../core/marker.ts';
import type { Facts } from '../core/recipe.ts';
import { factsOf, signedIn } from './layers.ts';
import { layerOf, type Layer } from './lines.ts';
import { darken } from './night.ts';
import { bytesSource, Pdfium, type Box, type Chapter, type Link, type PdfDocument, type Pixels, type Size, type Spot } from './pdfium.ts';
import { handOver, NO_ENGINE, serve, WorkerError } from './rpc.ts';

let engine: Promise<Pdfium> | undefined;
const start = () =>
  (engine ??= Pdfium.load({ url: wasmUrl }).catch(() => {
    throw new WorkerError(NO_ENGINE, 'crashed');
  }));
const documents = new Map<string, PdfDocument>();
/** Files whose text is being changed. */
const drafts = new Map<string, Draft>();

/** A phone holds no more than this in one canvas. */
const MOST_IN_CANVAS = 16_000_000;

/** Where photos lie, for files whose pages were shown dark. */
const photos = new WeakMap<PdfDocument, Map<number, Box[]>>();

function opened(id: string): PdfDocument {
  const document = documents.get(id);
  if (!document) throw new Error('This file is no longer open.');
  return document;
}

/** Where a page is drawn from: its file, or the page alone once its text was changed. */
const pageOf = (id: string, index: number): [PdfDocument, number] => drafts.get(id)?.pageOf(index) ?? [opened(id), index];
function draftOf(id: string): Draft {
  const draft = drafts.get(id);
  if (!draft) throw new Error('This file is no longer open.');
  return draft;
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

function drawn(id: string, index: number, width: number, height: number, dark: boolean): Pixels {
  const [document, at] = pageOf(id, index);
  const pixels = document.render(at, width, height);
  if (dark) darken(pixels, photosOn(document, at));
  return pixels;
}
/** Lays marks into a file and says where, so that they can be taken out again. */
function lay(document: PdfDocument, marks: Marked[], laid: [number, number][] = []): [number, number][] {
  for (const index of new Set(marks.map((m) => m.index))) {
    const here = marks.filter((m) => m.index === index).map(({ areas, colour, note }) => ({ areas, ink: INKS[colour], note }));
    document.mark(index, here);
    laid.push([index, here.length]);
  }
  return laid;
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
    return picture(drawn(id, index, width, height, dark));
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
    const [document, at] = pageOf(id, index);
    const layer = layerOf(document.glyphs(at));
    return handOver({ ...layer, links: opened(id).links(index) }, [layer.boxes.buffer]);
  },
  plain(id: string, index: number): string {
    const [document, at] = pageOf(id, index);
    return layerOf(document.glyphs(at)).text;
  },
  /** How far down its page a chapter or a link points, from 0 to 1. */
  spot: (id: string, index: number, at: Spot): number => opened(id).spot(index, at),
  async renderPart(id: string, index: number, whole: Size, part: { x: number; y: number } & Size, dark: boolean): Promise<ImageBitmap> {
    const [document, at] = pageOf(id, index);
    const pixels = document.renderPart(at, whole, part);
    if (dark) {
      const inPart = (n: number, all: number, from: number, size: number) => Math.min(Math.max((n * all - from) / size, 0), 1);
      const lie = photosOn(document, at).map(({ left, top, right, bottom }) => ({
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
      lay(document, marks, laid);
      return { pdf: new Blob([document.save()], { type: 'application/pdf' }), signed };
    } finally {
      for (const [index, count] of laid) document.unmark(index, count);
    }
  },

  // For changing its text.

  /** Gets a file ready for that. Says whether it was signed. */
  async write(id: string, pdf: Blob): Promise<{ signed: boolean }> {
    const { Draft } = await import('./draft.ts');
    const bytes = new Uint8Array(await pdf.arrayBuffer());
    const document = opened(id);
    const old = drafts.get(id);
    // Who changes it now brings the fonts, and says so.
    if (old) old.lend([]);
    else drafts.set(id, new Draft(await start(), document, bytes));
    return { signed: await signedIn(document) };
  },
  async lend(id: string, fonts: { name: string; bytes: Uint8Array }[]): Promise<void> {
    draftOf(id).lend(fonts);
  },
  /** Makes one page with its changes, and draws it in the same go, so that cursor and page move as one. */
  async shape(id: string, index: number, changes: Change[], view?: Size & { dark: boolean }): Promise<Shaped & { fields: boolean; picture?: ImageBitmap }> {
    const made = { ...draftOf(id).shape(index, changes), fields: opened(id).hasFields(index) };
    if (!view) return made;
    const shown = await picture(drawn(id, index, view.width, view.height, view.dark));
    return handOver({ ...made, picture: shown }, [shown]);
  },
  async watermarks(id: string): Promise<Watermark[]> {
    return draftOf(id).watermarks();
  },
  /** What lies at a point of a page, without what was taken off already. */
  async under(id: string, index: number, x: number, y: number, off: Bit[]): Promise<Watermark[]> {
    return draftOf(id).under(index, x, y, off);
  },
  /** Shows the file without these from now on. */
  async clean(id: string, bits: Bit[]): Promise<number[]> {
    return draftOf(id).clean(bits);
  },
  /** The finished file with all changes, and with the marks in it. */
  async edited(id: string, changes: Change[], marks: Marked[]): Promise<{ pdf: Blob; signed: boolean }> {
    const bytes = draftOf(id).whole(changes);
    const signed = await signedIn(opened(id));
    let out = bytes;
    if (marks.length) {
      const document = (await start()).open(bytesSource(bytes));
      try {
        lay(document, marks);
        out = document.save();
      } finally {
        document.close();
      }
    }
    return { pdf: new Blob([out], { type: 'application/pdf' }), signed };
  },

  close(id: string): void {
    drafts.get(id)?.close();
    drafts.delete(id);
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

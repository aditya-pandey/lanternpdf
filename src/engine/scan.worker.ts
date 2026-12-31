/** Short-lived worker: makes pages from photos of paper. It has no PDF engine, and it is closed when scanning ends, because one photo fills 50 MB. */
import type { Corners, Crop, Look } from '../core/recipe.ts';
import { bitsOf, clean } from './clean.ts';
import { faxPage } from './fax.ts';
import { cropped, flatten, mostFor, pageSize } from './flatten.ts';
import { bareJpeg, jpegOrientation, uprightBy, withoutTurn } from './jpeg.ts';
import { findPaper } from './paper.ts';
import type { Pixels, Size } from './pdfium.ts';
import { handOver, serve } from './rpc.ts';
import { rasterOf, scaleDown } from './scale.ts';
import { jpegSheet } from './sheet.ts';

/** A phone holds no more than this in one canvas. */
const MOST_IN_CANVAS = 16_000_000;
/** The long side of a finished page: A4 with 300 dots per inch. */
const SHARP = 3508;
/** The long side of what the screen shows, and of what the paper is looked for in. */
const [SHOWN, SOUGHT] = [1800, 1000];
/** A long picture, such as a photographed screen, would become a thread at that size. It is shown with at least so many dots. */
const SHOWN_DOTS = 1_620_000;
/** Fine enough that small print keeps its edges. Exports pack harder where that is asked for. */
const QUALITY = 0.86;
/** A picture that is cropped is no paper: it may be a screenshot or a drawing, and was packed once before. */
const PICTURE_QUALITY = 0.93;

/** The photo in the hand, standing upright: with all its dots, and smaller for the screen. */
let whole: Pixels | null = null;
let small: Pixels | null = null;

const canvasOf = ({ width, height }: Size) => {
  const canvas = new OffscreenCanvas(width, height);
  return { canvas, context: canvas.getContext('2d', { willReadFrequently: true })! };
};
const within = ({ width, height }: Size, most: number): Size => {
  const by = Math.min(1, most / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * by)), height: Math.max(1, Math.round(height * by)) };
};
const bitmap = async ({ width, height, data }: Pixels) => createImageBitmap(new ImageData(data, width, height));

async function read(photo: Blob): Promise<Pixels> {
  const bytes = new Uint8Array(await photo.arrayBuffer());
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  const picture = await createImageBitmap(jpeg ? new Blob([withoutTurn(bytes)], { type: 'image/jpeg' }) : photo);
  const { size, matrix } = uprightBy(jpeg ? jpegOrientation(bytes) : 1, picture);
  const by = Math.min(1, Math.sqrt(MOST_IN_CANVAS / (size.width * size.height)));
  const { canvas, context } = canvasOf({ width: Math.max(1, Math.floor(size.width * by)), height: Math.max(1, Math.floor(size.height * by)) });
  // Some pictures are see-through, and paper is white.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.scale(canvas.width / size.width, canvas.height / size.height);
  context.transform(...matrix);
  context.drawImage(picture, 0, 0);
  picture.close();
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

const smaller = (from: Pixels, most: number): Pixels => {
  const { width, height } = within(from, most);
  return width === from.width && height === from.height ? from : scaleDown(rasterOf(from), width, height);
};

function made(from: Pixels, corners: Corners, look: Look, crop: Crop | null, most: number): { page: Pixels; points: Size } {
  const { points, pixels } = pageSize(corners, from, crop ? mostFor(crop, corners, from, most, MOST_IN_CANVAS) : most);
  const page = flatten(from, corners, pixels);
  if (look !== 'photo') clean(page, look);
  // Only now, so that a part of a page is lit as evenly as the whole one.
  return crop ? cropped(page, crop) : { page, points };
}

const inHand = (photo: Pixels | null): Pixels => {
  if (!photo) throw new Error('There is no photo to work on.');
  return photo;
};

const handlers = {
  /** Takes a photo into the hand and looks for the paper in it. */
  async take(photo: Blob, look = true): Promise<{ size: Size; picture: ImageBitmap; corners: Corners | null; sure: boolean }> {
    whole = small = null;
    const taken = await read(photo);
    whole = taken;
    small = smaller(taken, Math.max(SHOWN, Math.max(taken.width, taken.height) * Math.sqrt(SHOWN_DOTS / (taken.width * taken.height))));
    const { corners, sure } = look ? findPaper(smaller(small, SOUGHT)) : { corners: null, sure: false };
    const picture = await bitmap(small);
    return handOver({ size: { width: taken.width, height: taken.height }, picture, corners, sure }, [picture]);
  },
  /** Looks for the paper in the photo in the hand after all. */
  async seek(): Promise<{ corners: Corners; sure: boolean }> {
    return findPaper(smaller(inHand(small), SOUGHT));
  },
  /** How the page will look, small enough to be there at once. */
  async show(corners: Corners, look: Look, crop: Crop | null): Promise<ImageBitmap> {
    const from = inHand(small);
    const picture = await bitmap(made(from, corners, look, crop, Math.max(SHOWN, from.width, from.height)).page);
    return handOver(picture, [picture]);
  },
  /** The finished page, as sharp as the photo is. */
  async page(corners: Corners, look: Look, crop: Crop | null): Promise<Blob> {
    const { page, points } = made(inHand(whole), corners, look, crop, SHARP);
    const pdf = (bytes: Uint8Array<ArrayBuffer>) => new Blob([bytes], { type: 'application/pdf' });
    if (look === 'black') return pdf(faxPage(points, { bits: bitsOf(page), width: page.width, height: page.height }));
    const { canvas, context } = canvasOf(page);
    context.putImageData(new ImageData(page.data, page.width, page.height), 0, 0);
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: crop && look === 'photo' ? PICTURE_QUALITY : QUALITY });
    if (jpeg.type !== 'image/jpeg') throw new Error('This device cannot write JPEG pictures.');
    return pdf(jpegSheet(points, page, bareJpeg(new Uint8Array(await jpeg.arrayBuffer()))));
  },
};

export type ScanWorker = typeof handlers;
serve(handlers);

/** Turns a drawn page dark for reading at night. Light and dark change places, colours stay what they are. */
import type { Box, Pixels } from './pdfium.ts';

/** Not full black and white, which glares. The paper has a hint of the app's violet. */
const PAPER = [30, 25, 42] as const;
const INK = 226;

/** Photos are shares of the page and are left as they are. */
export function darken({ width, height, data }: Pixels, photos: Box[]): void {
  const reach = PAPER.map((from) => (INK - from) / 255);
  const grey = new Uint32Array(256);
  const little = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
  const join = (r: number, g: number, b: number) => (little ? (255 << 24) | (b << 16) | (g << 8) | r : (r << 24) | (g << 16) | (b << 8) | 255) >>> 0;
  for (let v = 0; v < 256; v++) grey[v] = join(...(PAPER.map((from, i) => Math.round(from + (255 - v) * reach[i]!)) as [number, number, number]));
  const all = new Uint32Array(data.buffer, data.byteOffset, width * height);
  const kept = photos.map((p) => ({ left: Math.floor(p.left * width), right: Math.ceil(p.right * width), top: Math.floor(p.top * height), bottom: Math.ceil(p.bottom * height) }));
  const white = 0xffffffff;
  for (let y = 0; y < height; y++) {
    const here = kept.filter((k) => y >= k.top && y < k.bottom);
    for (let x = 0; x < width; x++) {
      const photo = here.length ? here.find((k) => x >= k.left && x < k.right) : undefined;
      if (photo) {
        x = photo.right - 1;
        continue;
      }
      const at = y * width + x;
      if (all[at] === white) {
        all[at] = grey[255]!;
        continue;
      }
      const i = at * 4;
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
      if (r === g && g === b) all[at] = grey[r]!;
      else {
        // Mirrors the lightness and leaves hue and strength of colour alone.
        const shift = 255 - Math.max(r, g, b) - Math.min(r, g, b);
        data[i] = PAPER[0] + (r + shift) * reach[0]!;
        data[i + 1] = PAPER[1] + (g + shift) * reach[1]!;
        data[i + 2] = PAPER[2] + (b + shift) * reach[2]!;
      }
    }
  }
}

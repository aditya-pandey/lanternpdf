/** Draws page pictures when they are wanted, the most urgent first, and forgets old ones before memory runs out. */
import type { Mark } from '../core/recipe.ts';
import type { PagesWorker } from '../engine/pages.worker.ts';
import type { Remote } from '../engine/rpc.ts';

interface Wish {
  key: string;
  source: string;
  index: number;
  width: number;
  height: number;
  ready: (picture: ImageBitmap) => void;
  dark: boolean;
  rank: () => number;
  /** Nobody waits for it any more, though it may be on its way. */
  gone?: boolean;
}
export interface How {
  dark?: boolean;
  /** Asked again before each drawing. The lowest goes first, and among equals the newest wish. */
  rank?: () => number;
}

const MB = 1 << 20;

/**
 * Puts a picture on the screen with the black boxes in it, and not only over it. The browser can copy, save and print the picture alone.
 * `part` says which part of the page it shows, from 0 to 1.
 */
export function paint(canvas: HTMLCanvasElement, picture: ImageBitmap, marks: Mark[], part = { x: 0, y: 0, width: 1, height: 1 }): void {
  const [wide, high] = [(canvas.width = picture.width), (canvas.height = picture.height)];
  const context = canvas.getContext('2d', { alpha: false })!;
  context.drawImage(picture, 0, 0);
  context.fillStyle = '#000';
  for (const { x, y, width, height } of marks) {
    const [left, top] = [Math.floor(((x - part.x) / part.width) * wide), Math.floor(((y - part.y) / part.height) * high)];
    context.fillRect(left, top, Math.ceil(((x + width - part.x) / part.width) * wide) - left, Math.ceil(((y + height - part.y) / part.height) * high) - top);
  }
}

export class Thumbs {
  private readonly kept = new Map<string, ImageBitmap>();
  private wishes = new Map<string, Wish>();
  private bytes = 0;
  private drawing = 0;
  /** How often a page was changed. Older pictures of it no longer count. */
  private readonly turns = new Map<string, number>();
  private readonly most = matchMedia('(pointer: coarse)').matches ? 64 * MB : 256 * MB;

  constructor(private readonly remote: Remote<PagesWorker>) {}

  private keyOf = (source: string, index: number, width: number, dark: boolean) => `${source}/${index}/${this.turns.get(`${source}/${index}`) ?? 0}/${width}${dark ? '/dark' : ''}`;

  /** The words of a page changed. Every picture of it is old, but one may be there already. */
  renew(source: string, index: number, picture?: ImageBitmap, dark = false): void {
    const page = `${source}/${index}`;
    this.forget(page);
    this.turns.set(page, (this.turns.get(page) ?? 0) + 1);
    if (picture) this.keep(this.keyOf(source, index, picture.width, dark), picture);
  }

  /** Calls back at once if the picture is kept, otherwise when it is drawn. Returns a way to stop wanting it. */
  want(source: string, index: number, width: number, height: number, ready: (picture: ImageBitmap) => void, { dark = false, rank = () => 0 }: How = {}): () => void {
    const key = this.keyOf(source, index, width, dark);
    const kept = this.kept.get(key);
    if (kept) {
      this.kept.delete(key);
      this.kept.set(key, kept);
      ready(kept);
      return () => {};
    }
    const id = `${key}#${Math.random()}`;
    const wish: Wish = { key, source, index, width, height, ready, dark, rank };
    this.wishes.set(id, wish);
    queueMicrotask(() => this.next());
    return () => ((wish.gone = true), this.wishes.delete(id));
  }

  /** A sharp piece of a page that is larger than one picture can be. It is wanted once, so it is not kept. */
  part(...[source, index, whole, area, dark]: Parameters<Remote<PagesWorker>['renderPart']>): Promise<ImageBitmap> {
    return this.remote.renderPart(source, index, whole, area, dark);
  }

  private async next(): Promise<void> {
    if (this.drawing >= 2) return;
    let [wish, first]: [Wish | undefined, number] = [undefined, Infinity];
    for (const one of this.wishes.values()) {
      const rank = one.rank();
      if (rank <= first) [wish, first] = [one, rank];
    }
    if (!wish) return;
    const same = [...this.wishes].filter(([, w]) => w.key === wish.key);
    for (const [id] of same) this.wishes.delete(id);
    this.drawing++;
    try {
      const picture = await this.remote.render(wish.source, wish.index, wish.width, wish.height, wish.dark);
      if (wish.key !== this.keyOf(wish.source, wish.index, wish.width, wish.dark)) return picture.close();
      this.keep(wish.key, picture);
      for (const [, w] of same) if (!w.gone) w.ready(picture);
    } catch {
      // The file was closed while its page was waiting. Nobody is looking at it any more.
    } finally {
      this.drawing--;
      this.next();
    }
  }

  private keep(key: string, picture: ImageBitmap): void {
    this.kept.get(key)?.close();
    this.kept.set(key, picture);
    this.bytes = [...this.kept.values()].reduce((sum, p) => sum + p.width * p.height * 4, 0);
    for (const [old, p] of this.kept) {
      if (this.bytes <= this.most || old === key) break;
      this.bytes -= p.width * p.height * 4;
      this.kept.delete(old);
      p.close();
    }
  }

  /** A file that was put away takes its pictures with it. So does one page of it. */
  forget(source: string): void {
    for (const [key, p] of this.kept) {
      if (!key.startsWith(`${source}/`)) continue;
      this.bytes -= p.width * p.height * 4;
      this.kept.delete(key);
      p.close();
    }
    for (const [id, wish] of this.wishes) if (wish.key.startsWith(`${source}/`)) this.wishes.delete(id);
  }

  clear(): void {
    for (const p of this.kept.values()) p.close();
    this.kept.clear();
    this.wishes.clear();
    this.bytes = 0;
  }
}

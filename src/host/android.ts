/** The page's end of the bridge to `src-android`. Android calls back through `window.lanternPdf`. */
import type { Arrived, HostBridge } from './bridge.ts';

type Finished = { name: string; file: Blob };

interface Shell {
  camera(): boolean;
  /** The colours behind the clock, and behind Android's own buttons. */
  tint(upper: number, lower: number): void;
  ask(nth: number, what: string, about: string): void;
  /** Done when it returns. An empty answer means that the piece is written. */
  write(draft: string, piece: string): string;
}
interface Entry {
  id: string;
  name: string;
  opened: boolean;
  scan: boolean;
}
declare global {
  interface Window {
    LanternPdf?: Shell;
    lanternPdf?: { answer(nth: number, ok: boolean, value: unknown): void; arrived(): void; back(): boolean; resumed(): void };
  }
}

/** Android gets text only, so a file goes there in small pieces. WebView holds each of them several times. */
const PIECE = 750_000;

const shell = () => window.LanternPdf!;
const open = new Map<number, { yes(value: unknown): void; no(why: Error): void }>();
let asked = 0;
let back: () => boolean = () => false;
let news: (said: string) => void = () => {};

const ask = <T>(what: string, about: object = {}) =>
  new Promise<T>((yes, no) => {
    open.set(++asked, { yes: yes as (value: unknown) => void, no });
    shell().ask(asked, what, JSON.stringify(about));
  });

const numbers = new WeakMap<Arrived, string>();
function toArrived({ id, name, scan }: Entry): Arrived {
  let kept = scan;
  const one: Arrived = {
    name: name.normalize(),
    scan,
    async read() {
      const answer = await fetch(`/given/${id}`);
      if (!answer.ok) throw new Error(answer.status === 507 ? 'There is not enough room on this phone.' : 'The app it came from did not hand it over. Try again from there.');
      return answer.blob();
    },
    done() {
      if (kept) void ask('done', { id });
      kept = false;
    },
  };
  numbers.set(one, id);
  return one;
}

/** The browser's own way to base64 that every WebView has, and it does not block the page. */
const asText = (piece: Blob) =>
  new Promise<string>((yes, no) => {
    const reader = new FileReader();
    reader.onload = () => yes((reader.result as string).slice((reader.result as string).indexOf(',') + 1));
    reader.onerror = () => no(reader.error);
    reader.readAsDataURL(piece);
  });

/** Hands one finished file to Android, and gives back the address it has there. */
async function lend({ name, file }: Finished): Promise<string> {
  const draft = await ask<string>('lend', { name });
  try {
    for (let at = 0; at < file.size; at += PIECE) {
      const fault = shell().write(draft, await asText(file.slice(at, at + PIECE)));
      if (fault) throw new Error(fault);
    }
  } catch (error) {
    await ask('drop', { draft });
    throw error;
  }
  return ask<string>('finish', { draft, size: file.size });
}
/** From here on Android does the rest alone, even when it has to close the page meanwhile. */
async function pass<T>(what: 'save' | 'share' | 'print', finished: Finished[]): Promise<T> {
  const files: string[] = [];
  try {
    for (const one of finished) files.push(await lend(one));
  } catch (error) {
    if (files.length) await ask('drop', { files });
    throw error;
  }
  return ask<T>(what, { files });
}

/** Android paints the strips around the page. They take the colour of the edge they touch, so that both look like one. */
function followColours(): void {
  const canvas = document.createElement('canvas').getContext('2d')!;
  /** As Android writes colours, or null when one can see through it. */
  const solid = (colour: string) => {
    canvas.fillStyle = colour;
    return /^#/.test(canvas.fillStyle) ? 0xff000000 | parseInt(canvas.fillStyle.slice(1), 16) : null;
  };
  /** Near the side, where nothing but the ground of a view lies. */
  const at = (y: number) => {
    const there = document.elementFromPoint(3, y);
    // Enlarged pages slide under the edge while somebody reads. The strips keep the colour of the desk.
    for (let one = there?.closest('.reader') ?? there; one; one = one.parentElement) {
      const style = getComputedStyle(one);
      // Where a view paints its ground as a picture, it names the colour.
      const colour = solid(style.backgroundColor) ?? solid(style.getPropertyValue('--ground').trim() || 'transparent');
      if (colour !== null) return colour;
    }
    return solid(document.querySelector('meta[name=theme-color]')!.getAttribute('content')!)!;
  };
  let [last, due] = ['', 0];
  const look = () => {
    due = 0;
    const edges = [at(1), at(innerHeight - 1)] as const;
    if (last === (last = edges.join())) return;
    shell().tint(...edges);
  };
  const soon = () => (due ||= requestAnimationFrame(look));
  new MutationObserver(soon).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'open', 'content'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', soon);
  addEventListener('resize', soon);
  soon();
}

export const androidHost: HostBridge = {
  kind: 'native',
  get camera() {
    return shell().camera();
  },
  async listen(onFiles) {
    const take = async () => {
      const { files, news: said } = await ask<{ files: Entry[]; news: string }>('take');
      if (said) news(said);
      if (files.length) onFiles(files.map(toArrived), files.some((f) => f.opened));
    };
    window.lanternPdf = {
      answer(nth, ok, value) {
        const one = open.get(nth);
        open.delete(nth);
        if (ok) one?.yes(value);
        else one?.no(new Error(String(value)));
      },
      arrived: () => void take(),
      back: () => back(),
      resumed: () => void window.dispatchEvent(new Event('focus')),
    };
    if (globalThis.document) followColours();
    await take();
  },
  get careful() {
    return location.hash === '#careful';
  },
  reading: (file) => void ask('reading', { id: (file && numbers.get(file)) ?? null }),
  onBack: (handle) => void (back = handle),
  onNews: (say) => void (news = say),
  pick: async () => (await ask<Entry[]>('pick', { photos: false })).map(toArrived),
  photograph: async (from) => (await (from === 'any' && shell().camera() ? ask<Entry[]>('camera') : ask<Entry[]>('pick', { photos: true }))).map(toArrived),
  openLink: (url) => ask('open', { url }),
  opener: { isOurs: () => ask('opener'), make: () => ask('make opener') },
  save: (name, file) => pass('save', [{ name, file }]),
  saveAll: (files) => pass('save', files),
  share: (files) => pass('share', files),
  send: (name, file) => pass('share', [{ name, file }]),
  sendWords: (words) => ask('share words', { words }),
  printFile: (name, file) => pass('print', [{ name, file }]),
};

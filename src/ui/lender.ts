/** Finds a font for letters that a file lacks: the very font on this device, or else one of the free fonts that come with the app. */
import type { Need } from '../engine/draft.ts';
import type { HostBridge } from '../host/bridge.ts';

type Given = { name: string; bytes: Uint8Array };
export interface Lender {
  /** Lends what it finds. True when there is something that was not there before. */
  find(needs: Need[]): Promise<boolean>;
  /** Letters that a free font has, but it could not be loaded. */
  readonly missed: ReadonlySet<string>;
  /** Says which font stands in for another, and what the person can do for the real one. `on`: the font of the line that is open. */
  close(needs: Need[], on?: string): { text: string; ask?: { label: string; run(): Promise<boolean> } } | null;
}

/** Free fonts with the widths of a well-known one, by the names that PDFs use. The first that fits counts. */
const TWINS: [RegExp, string][] = [
  [/^(arial|helvetica|liberationsans|arimo|nimbussans)(?!.*(narrow|condensed|rounded|black))/, 'Arimo'],
  [/^(times|liberationserif|tinos|nimbusrom)/, 'Tinos'],
  [/^(courier|liberationmono|cousine|nimbusmono)/, 'Cousine'],
  [/^(calibri|carlito)/, 'Carlito'],
  [/^(cambria|caladea)/, 'Caladea'],
  [/^(georgia|gelasio)/, 'Gelasio'],
];
const plain = (name: string) => name.toLowerCase().replace(/^[a-z]{6}\+/, '').replace(/[^a-z0-9]/g, '');

/** The name of a font as people know it. */
export const called = (name: string): string => name.replace(/^[A-Z]{6}\+/, '').replace(/(PS)?(MT)?$/, '').replace(/PS(?=-)/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-,]/g, ' ');

export type Style = 'Regular' | 'Bold' | 'Italic' | 'BoldItalic';
/** `widths` of its letters, to find the nearest for a font without a twin. `spans`: from, to, from, to: the letters it has. */
export type Free = { family: string; style: Style; url: string; widths: Record<string, number>; spans: number[] };
const has = ({ spans }: Free, letter: string): boolean => {
  const point = letter.codePointAt(0)!;
  for (let i = 0; i < spans.length; i += 2) if (point <= spans[i + 1]!) return point >= spans[i]!;
  return false;
};

// Not from the name: a font for all weights has one name for them all.
const styleOf = ({ bold, italic }: Pick<Need, 'bold' | 'italic'>): Style => (bold ? (italic ? 'BoldItalic' : 'Bold') : italic ? 'Italic' : 'Regular');

/** The free fonts in the right style for one that is missing: its twin by name, then those of its kind with the most similar letters, then the others. */
export function standIns(need: Pick<Need, 'name' | 'family' | 'bold' | 'italic' | 'widths'>, free: Free[]): { font: Free; exact: boolean }[] {
  const name = plain(need.name);
  const style = styleOf(need);
  const family = TWINS.find(([is]) => is.test(name))?.[1];
  const kin = { Helvetica: ['Arimo', 'Carlito'], Times: ['Tinos', 'Gelasio', 'Caladea'], Courier: ['Cousine'] }[need.family];
  const off = (font: Free) => {
    const shared = Object.keys(need.widths).filter((c) => font.widths[c]);
    return shared.length ? shared.reduce((sum, c) => sum + Math.abs(need.widths[c]! - font.widths[c]!), 0) / shared.length : 0;
  };
  const rank = (font: Free) => (font.family === family ? 0 : kin.includes(font.family) ? 1 : 2);
  return free.filter((f) => f.style === style).sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? off(a) - off(b) : 0)).map((font) => ({ font, exact: font.family === family }));
}

export function lender(host: Pick<HostBridge, 'fonts'>, lend: (fonts: Given[]) => Promise<void>, freely: () => Promise<Free[]> = async () => (await import('./free.ts')).FREE): Lender {
  /** What was found for each font that a file lacks: the very one, and those that stand in, the best first. */
  const known = new Map<string, { real: Uint8Array | null; free: { font: Free; bytes: Uint8Array }[] }>();
  /** Which free font stands in for which, the last one at the end. */
  const stands = new Map<string, { family: string; exact: boolean }>();
  let allowed = true;
  const missed = new Set<string>();
  const own = async (name: string): Promise<Uint8Array | null> => {
    allowed = !!host.fonts && (await host.fonts.open().catch(() => false));
    return allowed ? host.fonts!.find(name).catch(() => null) : null;
  };
  /** On the first visit the service worker may not be there yet. When it comes, it gets the font too, and keeps it for a day without a connection. */
  const fetched = (url: string) => {
    const { serviceWorker } = globalThis.navigator ?? {};
    if (serviceWorker && !serviceWorker.controller) serviceWorker.addEventListener('controllerchange', () => void fetch(url).catch(() => {}), { once: true });
  };
  /** All that is there for these fonts now. The first in the right style that has a letter gives it. */
  const give = (names: string[]) => lend(names.flatMap((name) => { const { real, free } = known.get(name)!; return [...(real ? [real] : []), ...free.map(({ bytes }) => bytes)].map((bytes) => ({ name, bytes })); }));
  return {
    missed,
    async find(needs) {
      const more: string[] = [];
      for (const need of needs) {
        let mine = known.get(need.name);
        if (!mine) {
          mine = { real: await own(need.name), free: [] };
          // Only the room between its letters is not known. That is no reason to bring another font, and later it may be one.
          if (mine.real || need.letters) known.set(need.name, mine);
          if (mine.real) {
            more.push(need.name);
            continue;
          }
        }
        const { free } = mine;
        let left = [...need.letters].filter((c) => !free.some(({ font }) => font.style === styleOf(need) && has(font, c)));
        if (!left.length) continue;
        const all = await freely().catch(() => null);
        if (!all) for (const c of left) missed.add(c);
        for (const { font, exact } of standIns(need, all ?? [])) {
          if (free.some((one) => one.font === font) || !left.some((c) => has(font, c))) continue;
          const bytes = await fetch(font.url).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
          // Another one could be here, but then the next letters would come from that one too.
          if (!bytes) {
            for (const c of left) if (has(font, c)) missed.add(c);
            break;
          }
          fetched(font.url);
          free.push({ font, bytes: new Uint8Array(bytes) });
          stands.delete(need.name);
          stands.set(need.name, { family: font.family, exact });
          if (!more.includes(need.name)) more.push(need.name);
          for (const c of left) if (has(font, c)) missed.delete(c);
          left = left.filter((c) => !has(font, c));
          if (!left.length) break;
        }
      }
      if (more.length) await give(more);
      return more.length > 0;
    },
    close(needs, on = '') {
      const mine = stands.get(on);
      const [name, twin] = mine ? ([on, mine] as const) : [...stands].at(-1) ?? [needs.find((n) => n.letters)?.name];
      if (!name) return null;
      const text = !twin ? `Some letters come from a font that looks like ${called(name)}.` : twin.exact ? `Some letters come from ${twin.family}, which looks like ${called(name)}.` : `Some letters come from ${twin.family}, the closest font here to ${called(name)}.`;
      const { fonts } = host;
      if (!fonts || allowed) return { text };
      return {
        text,
        ask: {
          label: 'Use the fonts on this computer',
          run: async () => {
            if (!(await fonts.ask())) return false;
            // Now the real ones may be there, also those that nothing stands in for.
            const names = [...new Set([...stands.keys(), ...needs.map((n) => n.name)])];
            const real = (await Promise.all(names.map(async (one) => ({ one, bytes: await own(one) })))).filter(({ bytes }) => bytes);
            // The free ones stay behind them. Other lines may have a letter from there that the real one lacks.
            for (const { one, bytes } of real) known.set(one, { real: bytes, free: known.get(one)?.free ?? [] });
            if (real.length) await give(real.map(({ one }) => one));
            return real.length > 0;
          },
        },
      };
    },
  };
}

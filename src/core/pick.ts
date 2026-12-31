/** Pages by the numbers that stand under them, as people type them: 3, 17, 40-42, or A 3, B 1-4 when there are several files. */
import { letter, numberOf, type Id, type PageItem, type Table } from './recipe.ts';

/** 1, 2, 3, 7 as 1-3, 7. */
export function inRuns(numbers: number[]): string {
  const runs: [number, number][] = [];
  for (const n of numbers) {
    const run = runs.at(-1);
    if (run && n === run[1] + 1) run[1] = n;
    else runs.push([n, n]);
  }
  return runs.map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(', ');
}

/** The pages of each file under their number. A page that was duplicated is there more than once. */
function numbered(table: Table): Map<string, Map<number, Id[]>> {
  const from = new Map(table.sources.map((s) => [s.id, s]));
  const found = new Map<string, Map<number, Id[]>>();
  for (const item of table.items) {
    if (item.kind !== 'page') continue;
    const source = from.get(item.source)!;
    const [name, n] = [letter(source.place), numberOf(source, item.index)];
    const pages = found.get(name) ?? new Map<number, Id[]>();
    found.set(name, pages.set(n, [...(pages.get(n) ?? []), item.id]));
  }
  return found;
}

/** Something that could be typed for this table. */
export function example(table: Table): string {
  const files = [...numbered(table)];
  const numbers = files.map(([, pages]) => [...pages.keys()].sort((a, b) => a - b));
  if (files.length > 1) return `${files[0]![0]} ${numbers[0]![0]}, ${files[1]![0]} ${inRuns(numbers[1]!.slice(0, 3))}`;
  const all = new Set(numbers[0]);
  for (const some of [[3, 17, 40, 41, 42], [1, 3, 4, 5]]) if (some.every((n) => all.has(n))) return inRuns(some);
  return inRuns((numbers[0] ?? []).slice(0, 3));
}

/** What would have to be typed for these pages. */
export function spelled(table: Table, ids: ReadonlySet<Id>): string {
  const several = numbered(table).size > 1;
  const chosen = { ...table, items: table.items.filter((i): i is PageItem => i.kind === 'page' && ids.has(i.id)) };
  return [...numbered(chosen)].map(([name, pages]) => `${several ? `${name} ` : ''}${inRuns([...pages.keys()].sort((a, b) => a - b))}`).join(', ');
}

/** The pages that were asked for, or what is wrong. Nothing is left out in silence. */
export function pick(table: Table, text: string): { ids: Id[] } | { problem: string } {
  const files = numbered(table);
  const such = `like ${example(table)}`;
  const rest = text.replace(/[\s,;]+$/, '');
  if (!rest) return { problem: `Type page numbers, ${such}.` };
  const wanted = new Set<Id>();
  const one = /[\s,;]*(?:([a-z]+)\s*)?(\d+)(?:\s*(?:[-\u2010-\u2015\u2212]|to\b)\s*(?:([a-z]+)\s*)?(\d+))?(?=[\s,;]|$)/iy;
  let name = files.size === 1 ? [...files.keys()][0]! : '';
  while (one.lastIndex < rest.length) {
    const at = one.lastIndex;
    const found = one.exec(rest);
    if (!found) return { problem: `\u201c${rest.slice(at).replace(/^[\s,;]+/, '').slice(0, 20)}\u201d is not a page. Type numbers ${such}.` };
    const [, file, first, until, last] = found;
    if (file) name = file.toUpperCase();
    if (!name) return { problem: `Say which file, ${such}.` };
    const pages = files.get(name);
    if (!pages) return { problem: `There is no file ${name} here. Type numbers ${such}.` };
    if (until && until.toUpperCase() !== name) return { problem: `One range stays in one file, ${such}.` };
    const ends = [Number(first), Number(last ?? first)].sort((a, b) => a - b) as [number, number];
    const label = files.size > 1 ? `${name} ` : '';
    const most = Math.max(...pages.keys());
    if (ends[1] > most) return { problem: `There is no page ${label}${ends[1]}. The last one is ${label}${most}.` };
    const there = [...pages].filter(([n]) => n >= ends[0] && n <= ends[1]).flatMap(([, ids]) => ids);
    // Of a range, pages that were removed may be missing. Page 0 never was there.
    if (!there.length || !ends[0]) return { problem: `There is no page ${label}${ends[0] && last ? `${ends[0]}-${ends[1]}` : ends[0]} here.` };
    for (const id of there) wanted.add(id);
  }
  return { ids: table.items.filter((i) => wanted.has(i.id)).map((i) => i.id) };
}

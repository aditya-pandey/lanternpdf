/** Finds words the way people mean them: capitals, accents, line breaks and the kind of quote do not count. */

/** A hyphen that only stands there because the line ended. `lines.ts` writes it. */
const SOFT = '\u00ad';
const SPACE = /\s/u;
/** Only these. Other marks above and below letters make different words, as in Hindi. */
const ACCENTS = /[\u0300-\u036f]/g;
const LIKE: Record<string, string> = { '‘': "'", '’': "'", 'ʼ': "'", '‚': "'", '“': '"', '”': '"', '„': '"', '‐': '-', '‑': '-', '–': '-', '—': '-', '−': '-', '\u200b': '', '\ufeff': '' };
/** Written without spaces, so the end of a line is not the end of a word. */
const UNSPACED = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u0e00-\u0e7f]/u;

interface Folded {
  text: string;
  /** For each place in the folded text, where its letter starts and ends in the real one. */
  from: number[];
  to: number[];
}

/** With `broken` the hyphens at the ends of lines are kept, as a sign of their own. */
function fold(text: string, broken: boolean): Folded {
  let out = '';
  const [from, to]: [number[], number[]] = [[], []];
  const put = (what: string, start: number, end: number) => {
    out += what;
    for (let i = 0; i < what.length; i++) from.push(start), to.push(end);
  };
  for (let at = 0; at < text.length; ) {
    const char = String.fromCodePoint(text.codePointAt(at)!);
    let end = at + char.length;
    if (char === SOFT) {
      const start = at;
      while (end < text.length && SPACE.test(text[end]!)) end++;
      if (broken) put(SOFT, start, start + 1);
    } else if (SPACE.test(char)) {
      while (end < text.length && SPACE.test(text[end]!)) end++;
      const over = text.slice(at, end).includes('\n');
      if (!over || !UNSPACED.test(text[at - 1] ?? '') || !UNSPACED.test(text[end] ?? '')) put(' ', at, end);
    } else put(LIKE[char] ?? char.toLowerCase().normalize('NFKD').replace(ACCENTS, ''), at, end);
    at = end;
  }
  return { text: out, from, to };
}

/** Every place where the words stand, as from and to in the text. */
export function find(text: string, words: string): [number, number][] {
  const query = fold(words, true).text.trim();
  if (!query) return [];
  const hyphen = query.includes('-');
  const { text: page, from, to } = fold(text, hyphen);
  const found: [number, number][] = [];
  // One sign can stand for several, as in "…", and is still one place.
  const add = (at: number, length: number) => from[at] !== found.at(-1)?.[0] && found.push([from[at]!, to[at + length - 1]!]);
  if (hyphen) {
    // A line can end at a hyphen of the word itself, or break a word between two letters. Never both at one place: with a row of dashes that would take forever.
    const signs = [...query];
    const pattern = signs.map((sign, i) => (sign === '-' ? `[-${SOFT}]` : sign.replace(/[\\^$.*+?()[\]{}|/]/, '\\$&') + (i < signs.length - 1 && signs[i + 1] !== '-' ? `${SOFT}?` : '')));
    for (const match of page.matchAll(new RegExp(pattern.join(''), 'gu'))) add(match.index, match[0].length);
  } else for (let at = page.indexOf(query); at >= 0; at = page.indexOf(query, at + query.length)) add(at, query.length);
  return found;
}

/** Looks for the same words on many pages. Most pages do not have them, and those are passed over quickly. */
export function finder(words: string): (text: string) => [number, number][] {
  const query = fold(words, true).text.trim();
  // A broken word may or may not have had its hyphen, so then every page is looked at closely.
  const close = !query || query.includes('-');
  return (text) => (close || simple(text).includes(query) ? find(text, words) : []);
}
let [last, folded] = ['', ''];
const kept = new Map<string, string>();
function simple(text: string): string {
  if (text === last) return folded;
  let out = kept.get(text);
  if (out === undefined) {
    out = fold(text, false).text;
    if (kept.size > 4000) kept.clear();
    kept.set(text, out);
  }
  [last, folded] = [text, out];
  return out;
}

// Makes the free fonts that stand in for others while text is changed: node scripts/fonts.mjs [folder with the originals]
// What is missing in the folder is fetched from where the fonts are made, always the same version. Needs hb-subset (HarfBuzz).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const STYLES = ['Regular', 'Bold', 'Italic', 'BoldItalic'];
/** Where each comes from, what it stands in for, and the start of the SHA-256 of its four styles and its licence. */
const FROM = {
  Arimo: ['googlefonts/arimo/4a6255f269916ae7ad3fc2706b0935e7621396b8/fonts/ttf', 'Arial and Helvetica', '41b22bc8f0b51f93 d7a8b187cf8444d4 ffdf690e4357a392 77c967d49d4ef4a6 c46fda6859efb80c'],
  Tinos: ['googlefonts/tinos/3b4482a99b80ea5fc75f187b1be3120a3f5905b3/fonts/ttf', 'Times New Roman', '60a0e8ef0c04dd5d 393269dbab8899f9 5942266ed398b155 a5de79f0fe863ea0 cb3382d4643e8b02'],
  Cousine: ['googlefonts/cousine/c0fbdb438443968c884a5c13f5f9bee916a7f89b/fonts/ttf', 'Courier New', '5a57f0184000371c 331215ec6445f41e afb869eee8643d09 7f804549c941ceaa b81c4d4dc0a9f72c'],
  Carlito: ['google/fonts/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/carlito', 'Calibri', 'f6418f708baede97 bb5d20f79b82599e 0b019225e58d702b b32928186c119599 58402f82a7c332a7'],
  Caladea: ['googlefonts/caladea/336a529cfad3d103d6527752686f8331d13e820a/fonts/ttf', 'Cambria', 'f1e899278b7b4491 ae3cb2dcbc925809 4359a8e24f748b64 ccabaa7b7e2fdf25 ccdab61d371d8c86'],
  Gelasio: ['googlefonts/Gelasio/9228e69b160d79f33950e026293f6e13ba9780d0/fonts/ttf', 'Georgia', '48c797fbe0e07c48 e0ef3addf1acf35f 1d8bda4ff258bb82 aa87e21b46aef3dc b393cb01867c919b'],
};
/** Its licence keeps the name for the font as it was made, so nothing is taken out of it. */
const WHOLE = new Set(['Carlito']);

const given = process.argv[2] ? resolve(process.argv[2]) : null;
const work = mkdtempSync(join(tmpdir(), 'lantern-fonts-'));
async function original(path, name, sum) {
  const near = given && join(given, name);
  const bytes = near && existsSync(near) ? readFileSync(near) : Buffer.from(await (await fetch(`https://raw.githubusercontent.com/${path}`)).arrayBuffer());
  if (!createHash('sha256').update(bytes).digest('hex').startsWith(sum)) throw new Error(`${name} is not the file that was checked.`);
  writeFileSync(join(work, name), bytes);
  return join(work, name);
}

/** The parts of a font file, and which shape each letter has. */
function read(bytes) {
  const parts = new Map(Array.from({ length: bytes.readUInt16BE(4) }, (_, i) => { const p = 12 + i * 16; const from = bytes.readUInt32BE(p + 8); return [bytes.toString('latin1', p, p + 4), bytes.subarray(from, from + bytes.readUInt32BE(p + 12))]; }));
  const c = parts.get('cmap');
  const maps = Array.from({ length: c.readUInt16BE(2) }, (_, i) => c.subarray(c.readUInt32BE(8 + i * 8)));
  const shapes = new Map();
  const long = maps.find((m) => m.readUInt16BE(0) === 12);
  if (long) for (let i = 0; i < long.readUInt32BE(12); i++) { const p = 16 + i * 12; for (let at = long.readUInt32BE(p), n = 0; at + n <= long.readUInt32BE(p + 4); n++) shapes.set(at + n, long.readUInt32BE(p + 8) + n); }
  else {
    const m = maps.find((one) => one.readUInt16BE(0) === 4);
    const twice = m.readUInt16BE(6);
    for (let k = 0; k < twice; k += 2) {
      const [end, start, delta, jump] = [14 + k, 16 + twice + k, 16 + 2 * twice + k, 16 + 3 * twice + k].map((p) => m.readUInt16BE(p));
      for (let at = start; at <= end && at < 0xffff; at++) { const raw = jump ? m.readUInt16BE(16 + 3 * twice + k + jump + (at - start) * 2) : at; if (raw && (raw + delta) & 0xffff) shapes.set(at, (raw + delta) & 0xffff); }
    }
  }
  const [em, wide, about] = [parts.get('head').readUInt16BE(18), parts.get('hhea').readUInt16BE(34), parts.get('OS/2').readUInt16BE(8)];
  return { shapes, about, width: (letter) => Math.round((parts.get('hmtx').readUInt16BE(Math.min(shapes.get(letter.codePointAt(0)), wide - 1) * 4) * 1000) / em) };
}
const spansOf = (points) => {
  const out = [];
  for (const point of [...points].sort((a, b) => a - b)) if (out.at(-1) === point - 1) out[out.length - 1] = point; else out.push(point, point);
  return out;
};

const PLAIN = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)).join('');
mkdirSync('fonts', { recursive: true });
const [imports, sets, list, rows, owners] = [[], [], [], [], []];
let terms = '';
for (const [family, [path, like, sums]] of Object.entries(FROM)) {
  const sum = sums.split(' ');
  const fonts = [];
  for (const [i, style] of STYLES.entries()) {
    const name = `${family}-${style}.ttf`;
    const from = await original(`${path}/${name}`, name, sum[i]);
    const to = join('fonts', name);
    if (WHOLE.has(family)) copyFileSync(from, to);
    // Every letter stays, with its shape, its width and its room beside others. Fine tuning for old screens and other forms of letters go.
    else execFileSync('hb-subset', [from, '--unicodes=*', '--no-hinting', '--layout-features=kern', '--no-layout-closure', '--name-IDs=*', '--notdef-outline', '--drop-tables+=GSUB,GDEF,DSIG,meta,Debg', `--output-file=${to}`]);
    const [was, is] = [read(readFileSync(from)), read(readFileSync(to))];
    if (is.about !== 0) throw new Error(`${name} does not allow new text in documents.`);
    if (was.shapes.size !== is.shapes.size || [...was.shapes.keys()].some((point) => !is.shapes.has(point) || was.width(String.fromCodePoint(point)) !== is.width(String.fromCodePoint(point)))) throw new Error(`${name} lost letters.`);
    fonts.push(is);
    imports.push(`import ${family}${style} from '../../fonts/${name}?url';`);
    list.push(`  { family: '${family}', style: '${style}', url: ${family}${style}, spans: ${family}, widths: wide('${[...PLAIN].map((c) => is.width(c)).join(' ')}') },`);
  }
  const all = [...fonts[0].shapes.keys()].filter((point) => fonts.every(({ shapes }) => shapes.has(point)));
  sets.push(`const ${family} = spans('${spansOf(all).map((n) => n.toString(36)).join(' ')}');`);
  const licence = readFileSync(await original(path.replace(/\/fonts\/ttf$/, '') + '/OFL.txt', `${family}-OFL.txt`, sum[4]), 'utf8').replaceAll('\r', '');
  const [owner] = licence.split('\n');
  owners.push(owner.trim());
  terms ||= licence.slice(licence.indexOf('\n')).trim();
  const [who, repo, version, ...folder] = path.split('/');
  rows.push(`| ${family} | ${like} | [${who}/${repo}](https://github.com/${who}/${repo}/tree/${version}/${folder.join('/')}) | ${WHOLE.has(family) ? 'as it was made' : 'trimmed'} |`);
}
rmSync(work, { recursive: true });
const own = readFileSync('src/ui/bricolage.LICENSE.txt', 'utf8').split('\n')[0].trim();
writeFileSync('public/fonts.txt', `The fonts in Lantern PDF\n\n${[own, ...owners].join('\n')}\n\n${terms}\n`);
writeFileSync('src/ui/free.ts', `/** The free fonts that come with the app. Made by scripts/fonts.mjs, see fonts/README.md. Do not change it by hand. */
import type { Free } from './lender.ts';
${imports.join('\n')}

/** From, to, from, to: the letters that all four styles have. */
const spans = (text: string) => text.split(' ').map((n) => parseInt(n, 36));
/** In thousandths of the size, for the letters from "!" to "~". */
const wide = (text: string) => Object.fromEntries(text.split(' ').map((n, i) => [String.fromCharCode(33 + i), Number(n) / 1000]));
${sets.join('\n')}

export const FREE: Free[] = [
${list.join('\n')}
];
`);
writeFileSync('fonts/README.md', `# Free fonts

These stand in when text in a PDF is changed, the file lacks a letter, and the font itself is not on the device. Each has the widths of a well-known font, so a line keeps its length. A font is loaded only when a letter is needed from it, and then stays on the device.

| Font | Stands in for | From | Here |
|---|---|---|---|
${rows.join('\n')}

Trimmed: every letter is there, with its shape, its width and its room beside others. Fine tuning for old screens and other forms of letters were taken out. Carlito keeps its name for the font as it was made, so nothing was taken out of it.

All six are under the SIL Open Font License 1.1. The owners and the licence are in \`public/fonts.txt\`, which goes into every app.

\`node scripts/fonts.mjs\` makes this folder, \`src/ui/free.ts\` and \`public/fonts.txt\` anew. It fetches these very versions and stops if a file is any different.
`);
console.log(`24 fonts, ${(STYLES.flatMap((s) => Object.keys(FROM).map((f) => readFileSync(`fonts/${f}-${s}.ttf`).length)).reduce((a, b) => a + b) / 1e6).toFixed(1)} MB`);

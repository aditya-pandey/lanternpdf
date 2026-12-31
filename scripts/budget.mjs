// Fails a build that grew too big or picked up a licence we did not agree to: node scripts/budget.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

let failed = false;
const report = (ok, text) => { console.log(ok ? 'ok  ' : 'FAIL', text); failed ||= !ok; };

// Web: everything a first visit needs to show the table. PDFium, the scanner, the close-up, the export code and what changes text arrive later.
const later = /pdfium|worker|browser-|^sw\.js|_headers|icon-|\.ttf$|^assets\/(Scan|Password|Loupe|pen|free|engine|draft|shared)[-.]/;
const first = ['index.html', ...readdirSync('dist/assets').map((f) => `assets/${f}`)].filter((f) => !later.test(f));
const web = first.reduce((sum, f) => sum + (f.endsWith('.woff2') ? statSync(`dist/${f}`).size : gzipSync(readFileSync(`dist/${f}`)).length), 0);
report(web < 150_000, `first web load ${(web / 1000).toFixed(0)} KB of 150`);
// Safari starts a worker a second time when another part takes code from its file, and the second one knows nothing of the first.
const scripts = readdirSync('dist/assets').filter((f) => f.endsWith('.js')).map((f) => [f, readFileSync(`dist/assets/${f}`, 'utf8')]);
const back = scripts.filter(([, text]) => /from ?["'`]\.\/[\w.]*worker-/.test(text)).map(([f]) => f);
report(!back.length, back.length ? `these take code from the file of a worker: ${back.join(', ')}` : 'no part takes code from the file of a worker');
// The free fonts load one by one, when a letter is needed. Kept beforehand they would be 6 MB for everybody.
const fonts = readdirSync('dist/assets').filter((f) => f.endsWith('.ttf'));
const heavy = Math.max(0, ...fonts.map((f) => gzipSync(readFileSync(`dist/assets/${f}`)).length));
const kept = existsSync('dist/sw.js') && /\.ttf"/.test(readFileSync('dist/sw.js', 'utf8'));
report(fonts.length === 24 && heavy < 400_000 && !kept && existsSync('dist/fonts.txt'), kept ? 'the service worker loads the free fonts beforehand' : `${fonts.length} free fonts of 24, the largest ${(heavy / 1000).toFixed(0)} KB of 400, with their licence`);
const html = readFileSync('dist/index.html', 'utf8');
// What others read about the page has to name its full address. The browser never loads it.
const loaded = html.replace(/<meta (?:name|property)="[^>]*>|<link rel="canonical"[^>]*>/g, '');
report(!/https?:\/\/(?!localhost|www\.w3\.org)/.test(loaded), 'the page links to nothing outside itself');

// A shared link. Chat apps want a full address, a picture of 1200 by 630, and WhatsApp drops large ones.
const said = (name) => html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]+)"`))?.[1] ?? '';
const shown = said('og:image').match(/^https:\/\/[^/]+\/([\w.-]+)$/)?.[1];
const picture = shown && existsSync(`dist/${shown}`) ? readFileSync(`dist/${shown}`) : null;
report(['description', 'og:title', 'og:description', 'og:url', 'og:image:alt', 'twitter:card'].every(said) && picture?.readUInt32BE(16) === 1200 && picture.readUInt32BE(20) === 630 && picture.length < 300_000,
  picture ? `a shared link has words and a picture of ${(picture.length / 1000).toFixed(0)} KB of 300` : 'a shared link has no picture');

const app = 'src-tauri/target/release/bundle/macos/Lantern PDF.app';
if (existsSync(app)) {
  const size = Number(execFileSync('du', ['-sk', app], { encoding: 'utf8' }).split('\t')[0]) * 1024;
  report(size < 10_000_000, `Mac app ${(size / 1e6).toFixed(1)} MB of 10`);
}

// Licences of what ships; build-time tools are not part of the app. Plain permissive ones, plus PDFium's BSD terms and one OFL font (CLAUDE.md, rule 6).
const fine = /^(MIT|MIT-0|Apache-2\.0|BSD-[23]-Clause|0BSD|ISC|Zlib|Unicode-3\.0|CC0-1\.0|Unlicense|BSL-1\.0|Apache-2\.0 WITH LLVM-exception)$/;
/** "A OR B" needs one we accept; "A AND B" needs both. */
const accepted = (text) => {
  const clean = text.trim().replace(/^\((.*)\)$/, '$1');
  const parts = (word) => { const out = []; let depth = 0, from = 0; for (let i = 0; i < clean.length; i++) { if (clean[i] === '(') depth++; if (clean[i] === ')') depth--; if (!depth && clean.startsWith(` ${word} `, i)) { out.push(clean.slice(from, i)); from = i + word.length + 2; } } return [...out, clean.slice(from)]; };
  const and = parts('AND'), or = parts('OR');
  if (or.length > 1) return or.some(accepted);
  if (and.length > 1) return and.every(accepted);
  return fine.test(clean);
};
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages;
const npm = Object.entries(lock).filter(([path, p]) => path && !p.dev && !p.devOptional && !p.optional).map(([path, p]) => [path.replace(/.*node_modules\//, ''), p.license ?? 'none given']);
// Svelte is a build tool to npm, but its small runtime ships inside the app.
npm.push(['svelte', lock['node_modules/svelte'].license]);
const tree = execFileSync('cargo', ['tree', '--manifest-path', 'src-tauri/Cargo.toml', '-e', 'normal,no-proc-macro', '--target', 'aarch64-apple-darwin', '--prefix', 'none', '-f', '{p}|{l}'], { encoding: 'utf8', maxBuffer: 64e6 });
const crates = [...new Set(tree.trim().split('\n'))].filter((l) => !l.startsWith('lantern-pdf ')).map((l) => l.replace(/ \(\*\)$/, '').split('|')).map(([p, l]) => [p.split(' (')[0], (l || 'none given').replaceAll('/', ' OR ')]);
for (const [kind, list] of [['npm packages', npm], ['Rust crates', crates]]) {
  const odd = list.filter(([, licence]) => !accepted(licence));
  report(!odd.length, `${list.length} ${kind} checked${odd.length ? `, not agreed: ${odd.map((o) => o.join(' ')).join('; ')}` : ''}`);
}
process.exit(failed ? 1 : 0);

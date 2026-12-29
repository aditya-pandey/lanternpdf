// Runs the packaged Mac app's self-test: node scripts/proof-mac.mjs [files...]
// Build first: VITE_SELFTEST=1 npx tauri build --bundles app --features selftest
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const out = resolve('fixtures/out/mac');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
execFileSync('node', ['fixtures/plain.mjs', 'fixtures/out/plain.pdf']);
execFileSync('node', ['fixtures/papers.mjs']);
// iPhones keep their photos in this kind of file.
const papers = 'fixtures/out/samples';
execFileSync('sips', ['-s', 'format', 'heic', `${papers}/Paper form.jpg`, '--out', `${papers}/Paper form.heic`], { stdio: 'ignore' });
const inputs = [...(process.argv.length > 2 ? process.argv.slice(2) : ['fixtures/out/plain.pdf', 'public/icon-512.png']), `${papers}/Paper letter.jpg`, `${papers}/Paper form.heic`];
let hits = 0;
const probe = createServer((_q, r) => (hits++, r.end())).listen(0, '127.0.0.1');
await new Promise((r) => probe.once('listening', r));

// The app process itself is denied all network access by macOS while this runs.
const app = resolve('src-tauri/target/release/bundle/macos/Lantern PDF.app/Contents/MacOS/lantern-pdf');
const child = spawn('sandbox-exec', ['-p', '(version 1)(allow default)(deny network-outbound (remote ip))', app], {
  env: { ...process.env, LP_INPUTS: inputs.map((f) => resolve(f)).join('|'), LP_OUT: out, LP_PROBE: `http://127.0.0.1:${probe.address().port}/` },
});
let text = '';
child.stdout.on('data', (d) => (text += d));
child.stderr.on('data', (d) => process.stderr.write(d));
const timer = setTimeout(() => child.kill(), 45_000);
await new Promise((r) => child.on('exit', r));
clearTimeout(timer);
probe.close();
const at = text.indexOf('[');
if (at < 0) {
  console.log('FAIL the app never reported back');
  process.exit(1);
}
const lines = JSON.parse(text.slice(at));
for (const l of lines) console.log(l.ok ? 'ok  ' : 'FAIL', l.check, '|', l.note);
const same = readFileSync(`${out}/copy-0.pdf`).equals(readFileSync(inputs[0]));
console.log(same ? 'ok  ' : 'FAIL', 'saved bytes match the original');
const cut = readdirSync(out).filter((n) => n.startsWith('ui-')).sort().map((n) => `${out}/${n}`);
const read = cut.length ? JSON.parse(execFileSync('swift', ['scripts/pages.swift', ...cut], { encoding: 'utf8' })) : [];
const opened = read.length === 2 && read.every((pages) => pages.length > 0);
console.log(opened ? 'ok  ' : 'FAIL', 'PDFKit reads what the interface saved |', cut.map((n, i) => `${n.split('/').pop()}: ${read[i]?.map((p) => p.text || 'picture').join(', ')}`).join(' | '));
const scans = existsSync(`${out}/scan.pdf`) ? JSON.parse(execFileSync('swift', ['scripts/pages.swift', `${out}/scan.pdf`], { encoding: 'utf8' }))[0] : [];
console.log(scans.length === 2 ? 'ok  ' : 'FAIL', 'PDFKit reads the scanned pages |', JSON.stringify(scans));
const edited = existsSync(`${out}/edited.pdf`) ? JSON.parse(execFileSync('swift', ['scripts/pages.swift', `${out}/edited.pdf`], { encoding: 'utf8' }))[0].map((p) => p.text) : [];
const quay = edited.some((t) => / Quay/.test(t));
console.log(quay ? 'ok  ' : 'FAIL', 'PDFKit reads the changed words |', edited.join(' | ').slice(0, 200));
console.log('probe server was reached', hits, 'times');
console.log('app binary:', (statSync(app).size / 1e6).toFixed(2), 'MB');
process.exit(lines.every((l) => l.ok) && same && opened && scans.length === 2 && quay && hits === 0 ? 0 : 1);

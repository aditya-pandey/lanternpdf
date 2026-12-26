// Does the Mac app keep working when its window is out of sight? Compares it with and without our setting.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
const app = resolve('src-tauri/target/release/bundle/macos/Lantern PDF.app/Contents/MacOS/lantern-pdf');
// Two files, because a single PDF opens to be read.
const inputs = ['fixtures/out/plain.pdf', 'public/icon-512.png'].map((f) => resolve(f)).join('|');
const one = (hidden, throttle, n) => new Promise((done) => {
  const out = resolve(`fixtures/out/throttle/${hidden}${throttle}${n}`);
  mkdirSync(out, { recursive: true });
  const child = spawn(app, { env: { ...process.env, LP_INPUTS: inputs, LP_OUT: out, LP_PROBE: 'http://127.0.0.1:9/', LP_HIDDEN: hidden, LP_THROTTLE: throttle } });
  let text = '', notes = '';
  child.stdout.on('data', (d) => (text += d));
  child.stderr.on('data', (d) => (notes += d));
  const began = Date.now();
  const timer = setTimeout(() => child.kill(), 12_000);
  child.on('exit', () => {
    clearTimeout(timer);
    const finished = text.includes('[') && !text.includes('"ok": false');
    done(`${finished ? text.match(/exported [^,]+/)[0] : 'STUCK'} (${notes.trim().split('\n').slice(-2).join(' > ')})`);
  });
});
let failed = false;
for (const [hidden, throttle] of [['0', '0'], ['1', '1'], ['1', '0'], ['1', '1'], ['1', '0']]) {
  const result = await one(hidden, throttle, 1);
  if (throttle === '0' && result.startsWith('STUCK')) failed = true;
  console.log(`window ${hidden === '1' ? 'hidden' : 'shown '} at export, ${throttle === '1' ? 'macOS default' : 'our setting  '}: ${result}`);
}
process.exit(failed ? 1 : 0);

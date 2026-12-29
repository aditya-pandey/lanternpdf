// Builds the Mac app and packs it for other people: npm run mac
// npm run mac -- --universal makes one for Intel and Apple silicon. That needs `rustup target add x86_64-apple-darwin`.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit' });
const both = process.argv.includes('--universal');
const app = `src-tauri/target/${both ? 'universal-apple-darwin/' : ''}release/bundle/macos/Lantern PDF.app`;
/** Without a whole seal macOS calls a downloaded app damaged, and nobody can open it. */
const sealed = (path) => {
  execFileSync('codesign', ['--verify', '--deep', '--strict', path], { stdio: ['ignore', 'ignore', 'inherit'] });
  const id = execFileSync('plutil', ['-extract', 'CFBundleIdentifier', 'raw', `${path}/Contents/Info.plist`], { encoding: 'utf8' }).trim();
  if (id !== 'app.lanternpdf.desktop') throw new Error(`This is the test build (${id}).`);
};

run('npx', 'tauri', 'build', '--bundles', 'app', ...(both ? ['--target', 'universal-apple-darwin'] : []));
sealed(app);

// The page links to this name. See src/core/links.ts.
const zip = 'release/Lantern-PDF-Mac.zip';
mkdirSync('release', { recursive: true });
rmSync(zip, { force: true });
run('ditto', '-c', '-k', '--keepParent', app, zip);
const unpacked = mkdtempSync(join(tmpdir(), 'lantern-pdf-'));
try {
  run('ditto', '-x', '-k', zip, unpacked);
  sealed(`${unpacked}/Lantern PDF.app`);
} finally {
  rmSync(unpacked, { recursive: true, force: true });
}

// The Mac build leaves its own page in dist, without the parts that only the web app has.
run('npx', 'vite', 'build');
console.log(`\nReady: ${app}\nTo share: ${zip}`);

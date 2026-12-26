// Builds the Mac app and packs it for other people: npm run mac
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit' });
const app = 'src-tauri/target/release/bundle/macos/Lantern PDF.app';
/** Without a whole seal macOS calls a downloaded app damaged, and nobody can open it. */
const sealed = (path) => {
  execFileSync('codesign', ['--verify', '--deep', '--strict', path], { stdio: ['ignore', 'ignore', 'inherit'] });
  const id = execFileSync('plutil', ['-extract', 'CFBundleIdentifier', 'raw', `${path}/Contents/Info.plist`], { encoding: 'utf8' }).trim();
  if (id !== 'app.lanternpdf.desktop') throw new Error(`This is the test build (${id}).`);
};

run('npx', 'tauri', 'build', '--bundles', 'app');
sealed(app);

const { version } = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
const zip = `release/Lantern PDF ${version} for Apple silicon.zip`;
mkdirSync('release', { recursive: true });
// The Android app lies there too.
for (const old of readdirSync('release')) if (old.endsWith('for Apple silicon.zip')) rmSync(`release/${old}`);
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

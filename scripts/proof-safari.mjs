// The self-test in Safari's engine, with no window to be seen: npm run proof:safari
import { spawn, spawnSync, execFileSync } from 'node:child_process';
const server = spawn('npx', ['vite', 'preview', '--outDir', 'dist-selftest-web', '--port', '4196', '--strictPort'], { stdio: 'pipe', detached: true });
let failed = true;
try {
  await new Promise((yes, no) => { server.stdout.on('data', (d) => String(d).includes('4196') && yes()); server.once('exit', () => no(new Error('no server on port 4196'))); });
  execFileSync('node', ['fixtures/plain.mjs', 'fixtures/out/plain.pdf']);
  failed = spawnSync('swift', ['scripts/safari.swift', 'http://localhost:4196/', 'fixtures/out/plain.pdf', 'public/icon-512.png'], { stdio: 'inherit' }).status !== 0;
  const read = execFileSync('swift', ['scripts/pages.swift', 'fixtures/out/safari/edited.pdf'], { encoding: 'utf8' });
  const right = read.includes('Plain page 1 Quay');
  console.log(right ? 'ok  ' : 'FAIL', 'PDFKit reads the changed words');
  failed ||= !right;
} finally {
  try { process.kill(-server.pid); } catch {}
}
process.exit(failed ? 1 : 0);

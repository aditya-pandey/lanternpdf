// Proves the web build works with the network off: node scripts/proof-web.mjs
// Needs a build made with VITE_SELFTEST=1 in dist-selftest-web. Uses the Chrome already on this Mac.
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const port = 4199;
mkdirSync('fixtures/out', { recursive: true });
execFileSync('node', ['fixtures/plain.mjs', 'fixtures/out/plain.pdf']);
let hits = 0;
const probe = createServer((_q, r) => (hits++, r.end())).listen(0, '127.0.0.1');
await new Promise((r) => probe.once('listening', r));

const server = spawn('npx', ['vite', 'preview', '--outDir', 'dist-selftest-web', '--port', port, '--strictPort'], { stdio: 'pipe', detached: true });
await new Promise((r) => server.stdout.on('data', (d) => String(d).includes(String(port)) && r()));
const browser = await chromium.launch({ channel: 'chrome' });
let failed = false;
setTimeout(() => {
  console.log('FAIL took longer than 45 seconds');
  try { process.kill(-server.pid); } catch {}
  process.exit(1);
}, 45_000).unref();
try {
  const context = await browser.newContext({ baseURL: `http://localhost:${port}` });
  const page = await context.newPage();
  page.on('console', (m) => m.type() === 'error' && console.log('  console:', m.text().slice(0, 200)));
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  const cdp = await context.newCDPSession(page);
  const installabilityErrors = (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.filter((e) => e.errorId !== 'in-incognito');
  console.log('installable:', installabilityErrors.length ? JSON.stringify(installabilityErrors) : 'yes');
  process.kill(-server.pid);
  await context.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => 'selftest' in window);
  const pdf = readFileSync('fixtures/out/plain.pdf').toString('base64');
  const lines = await page.evaluate(
    async ([b64, url]) => {
      const file = new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]);
      return window.selftest({ inputs: ['plain.pdf', 'again.pdf'].map((name) => ({ name, read: async () => file })), probe: url, write: async () => {} });
    },
    [pdf, `http://127.0.0.1:${probe.address().port}/`],
  );
  for (const l of lines) console.log(l.ok ? 'ok  ' : 'FAIL', l.check, '|', l.note);
  console.log('probe server was reached', hits, 'times');
  failed = hits > 0 || lines.some((l) => !l.ok) || installabilityErrors.length > 0;
} finally {
  await browser.close();
  probe.close();
  try { process.kill(-server.pid); } catch {}
}
process.exit(failed ? 1 : 0);

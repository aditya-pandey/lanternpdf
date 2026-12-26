// Merges about 300 MB of scans in the real app and reports time and memory: node scripts/heavy.mjs   (after a build)
// With a number it also packs the result to that many MB: node scripts/heavy.mjs 40
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { randomFillSync } from 'node:crypto';
import jpeg from 'jpeg-js';
import { PDFDocument } from '@cantoo/pdf-lib';
import { chromium } from 'playwright-core';

const dir = 'fixtures/out/heavy';
mkdirSync(dir, { recursive: true });
const names = ['a', 'b', 'c'].map((n) => `${dir}/scan-${n}.pdf`);
if (!names.every(existsSync)) {
  // Noise barely compresses, so a few pages weigh as much as a stack of real scans.
  const [width, height] = [1240, 1754];
  const data = Buffer.alloc(width * height * 4);
  randomFillSync(data);
  const page = jpeg.encode({ data, width, height }, 92).data;
  for (const [f, name] of names.entries()) {
    const pdf = await PDFDocument.create();
    for (let i = 0; i < Math.ceil(100e6 / page.length); i++) {
      const own = Buffer.concat([page.subarray(0, 2), Buffer.from([0xff, 0xfe, 0, 4, f, i]), page.subarray(2)]);
      const image = await pdf.embedJpg(own);
      pdf.addPage([595, 842]).drawImage(image, { x: 0, y: 0, width: 595, height: 842 });
    }
    writeFileSync(name, await pdf.save());
  }
}
const limit = Number(process.argv[2] ?? 0);
const total = names.reduce((sum, n) => sum + statSync(n).size, 0);
const port = 4197;
const server = spawn('npx', ['vite', 'preview', '--port', port, '--strictPort'], { stdio: 'pipe', detached: true });
const stop = () => { try { process.kill(-server.pid); } catch {} };
setTimeout(() => (console.log('FAIL took longer than 90 seconds'), stop(), process.exit(1)), 90_000).unref();
await new Promise((r) => server.stdout.on('data', (d) => String(d).includes(String(port)) && r()));
const browser = await chromium.launch({ channel: 'chrome' });
let peak = 0;
const watch = setInterval(() => {
  const rows = execFileSync('ps', ['-axo', 'rss=,command='], { encoding: 'utf8', maxBuffer: 64e6 }).split('\n');
  const mine = rows.filter((r) => r.includes('--type=renderer') && r.includes('playwright')).map((r) => parseInt(r, 10) / 1024);
  peak = Math.max(peak, ...mine);
}, 250);
let ok = false;
try {
  const page = await browser.newPage({ acceptDownloads: true, viewport: { width: 1280, height: 900 } });
  await page.addInitScript(() => delete window.showSaveFilePicker);
  await page.goto(`http://localhost:${port}/`);
  let began = Date.now();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose files' }).click()]);
  await chooser.setFiles(names);
  await page.getByText('C').first().waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.sources li').length === 3 && !document.querySelector('.opening'), null, { timeout: 60_000 });
  console.log(`opened ${(total / 1e6).toFixed(0)} MB in ${((Date.now() - began) / 1000).toFixed(1)} s`);
  if (limit) {
    await page.getByRole('radio', { name: 'Custom' }).check({ force: true });
    await page.getByRole('textbox', { name: 'Largest size' }).fill(`${limit} MB`);
    await page.keyboard.press('Enter');
  }
  // The page must keep answering while the export runs.
  await page.evaluate(() => { window.gap = 0; let last = performance.now(); (function beat() { const now = performance.now(); window.gap = Math.max(window.gap, now - last); last = now; requestAnimationFrame(beat); })(); });
  began = Date.now();
  const download = page.waitForEvent('download', { timeout: 80_000 });
  await page.getByRole('button', { name: 'Export PDF' }).click();
  const problem = page.locator('.problems').waitFor({ timeout: 80_000 }).then(async () => { throw new Error(await page.locator('.problems').innerText()); });
  const file = await Promise.race([download, problem]);
  const path = `${dir}/merged.pdf`;
  await file.saveAs(path);
  const frozen = await page.evaluate(() => Math.round(window.gap));
  const [pages] = JSON.parse(execFileSync('swift', ['scripts/pages.swift', path], { encoding: 'utf8' }));
  const wanted = Number((await page.locator('.number').allTextContents()).reduce((a, b) => a + Number(b), 0));
  console.log(`merged and checked in ${((Date.now() - began) / 1000).toFixed(1)} s, result ${(statSync(path).size / 1e6).toFixed(0)} MB, ${pages.length} of ${wanted} pages`);
  console.log(`longest freeze of the window ${frozen} ms, peak memory ${Math.round(peak)} MB`);
  if (limit) console.log((await page.locator('.result').innerText()).replaceAll('\n', ' '));
  ok = pages.length === wanted && frozen < 250 && (!limit || statSync(path).size <= limit * 1e6);
} catch (error) {
  console.log('FAIL', error.message);
} finally {
  clearInterval(watch);
  await browser.close();
  stop();
}
console.log(ok ? 'ok' : 'FAIL');
process.exit(ok ? 0 : 1);

// How smooth reading is: node scripts/pace.mjs [a.pdf …]. Build first. Scrolls each file for a few seconds and counts
// pictures of the screen that came late, and moments when a page in view was still blank.
import { spawn } from 'node:child_process';
import { basename } from 'node:path';
import { chromium } from 'playwright-core';

const samples = 'fixtures/out/samples';
const files = process.argv.slice(2).length ? process.argv.slice(2) : ['Harbour guide.pdf', 'Thick book.pdf', 'Long report.pdf', 'Old letter.pdf'].map((n) => `${samples}/${n}`);
const port = process.env.PACE_PORT ?? '4194';
const server = spawn('npx', ['vite', 'preview', '--port', port, '--strictPort'], { stdio: 'ignore', detached: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
let failed = false;
try {
  for (let i = 0; ; i++) {
    if (await fetch(`http://localhost:${port}/`).then((r) => r.ok, () => false)) break;
    if (i > 50) throw new Error('the preview did not start');
    await new Promise((r) => setTimeout(r, 100));
  }
  // One after another, because this measures time.
  for (const file of files) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await page.goto(`http://localhost:${port}/`);
    await page.getByRole('button', { name: 'Choose files' }).waitFor();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose files' }).click()]);
    const start = Date.now();
    await chooser.setFiles(file);
    await page.locator('.leaf.drawn').first().waitFor({ timeout: 20_000 });
    const opened = Date.now() - start;
    await page.waitForTimeout(1200);
    /** Scrolls at a speed in pixels a second. A quick reader makes about 1,500, a flick about 8,000. */
    const run = (speed, ms) => page.evaluate(([speed, ms]) => new Promise((done) => {
      const scroll = document.querySelector('.scroll');
      const from = performance.now();
      const gaps = [];
      let [last, blank, seen] = [from, 0, 0];
      const step = (now) => {
        gaps.push(now - last);
        last = now;
        scroll.scrollTop = ((now - from) / 1000) * speed;
        const view = scroll.getBoundingClientRect();
        for (const leaf of document.querySelectorAll('.leaf')) {
          const b = leaf.getBoundingClientRect();
          if (b.bottom < view.top + 8 || b.top > view.bottom - 8) continue;
          seen++;
          if (!leaf.classList.contains('drawn')) blank++;
        }
        if (now - from < ms && scroll.scrollTop < scroll.scrollHeight - scroll.clientHeight - 2) return requestAnimationFrame(step);
        gaps.shift();
        done({ frames: gaps.length, late: gaps.filter((g) => g > 34).length, worst: Math.round(Math.max(...gaps)), blank: Math.round((blank / seen) * 1000) / 10 });
      };
      requestAnimationFrame(step);
    }), [speed, ms]);
    const reading = await run(1500, 3000);
    const flick = await run(8000, 2000);
    const say = ({ frames, late, worst, blank }) => `${late} of ${frames} late, longest ${worst} ms, blank ${blank}%`;
    const ok = reading.late <= reading.frames * 0.02 && reading.blank === 0;
    failed ||= !ok;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${basename(file)}: open ${opened} ms | reading ${say(reading)} | flick ${say(flick)}`);
    await context.close();
  }
} finally {
  await browser.close();
  process.kill(-server.pid);
}
process.exit(failed ? 1 : 0);

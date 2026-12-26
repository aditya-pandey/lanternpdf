// Exports every PDF it is given, plain, turned and with the first page blacked out, and lists any the export check refuses. Reads only.
// node scripts/corpus.mjs <file or folder>...   (with no arguments: the PDFs that come with macOS)
// It stops after 50 seconds. To cover everything, take it in slices: SLICE=1/3 node scripts/corpus.mjs
import { execFileSync, fork } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { pathToFileURL } from 'node:url';

const home = new URL('..', import.meta.url).pathname;
if (process.argv[2] === '--part') {
  const { bytesSource, codec, compile, loadEngine, verify } = await import(pathToFileURL(process.argv[3]).href);
  const engine = await loadEngine();
  process.on('message', async (path) => {
    if (!path) process.exit(0);
    const said = { path, pages: 0, pictures: 0, others: 0, spread: 0, problems: [] };
    let source;
    try {
      source = engine.open(bytesSource(readFileSync(path)));
    } catch (error) {
      return process.send({ ...said, skipped: error.message });
    }
    const sources = new Map([['s', source]]);
    const count = Math.min(source.pageCount, 12);
    for (const [scrub, by, black] of [[true, 0], [true, 90], [false, 0], [true, 0, true]]) {
      const box = { id: 'm', x: 0.1, y: 0.3, width: 0.5, height: 0.1 };
      const request = { scrub, pages: Array.from({ length: count }, (_, index) => ({ source: 's', index, turn: by, marks: black && !index ? [box] : [] })) };
      try {
        const { problems, pictures } = await verify(engine, await compile(engine, sources, request, codec), request, sources);
        if (black) [said.others, said.spread] = [count - 1, pictures.length];
        else said.pictures += pictures.length;
        said.problems.push(...problems.map((p) => `${black ? 'blacked out' : scrub ? 'scrubbed' : 'as is'}, turned ${by}: ${p}`));
      } catch (error) {
        said.problems.push(`${black ? 'blacked out' : scrub ? 'scrubbed' : 'as is'}, turned ${by}: ${error.message}`);
      }
      said.pages += count;
    }
    source.close();
    process.send(said);
  });
  process.send('ready');
} else {
  // The engine is TypeScript, so it is bundled once for the helpers to load.
  const { rolldown } = await import('rolldown');
  const folder = decodeURIComponent(`${home}fixtures/out/corpus`);
  mkdirSync(folder, { recursive: true });
  const root = decodeURIComponent(home);
  writeFileSync(`${folder}/entry.ts`, `export { codec, loadEngine } from ${JSON.stringify(`${root}tests/tools.ts`)};
export { bytesSource } from ${JSON.stringify(`${root}src/engine/pdfium.ts`)};
export { compile } from ${JSON.stringify(`${root}src/export/compile.ts`)};
export { verify } from ${JSON.stringify(`${root}src/export/verify.ts`)};
`);
  const bundle = await rolldown({ input: `${folder}/entry.ts`, platform: 'node', logLevel: 'silent' });
  await bundle.write({ file: `${folder}/engine.mjs`, format: 'esm', codeSplitting: false });
  const places = process.argv.slice(2);
  if (!places.length) places.push('/System/Library', '/Library/Documentation', '/usr/share', '/Library/Printers');
  let found = '';
  try {
    found = execFileSync('find', [...places, '-type', 'f', '-iname', '*.pdf', '-size', '-20M'], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (error) {
    found = error.stdout ?? '';
  }
  const all = found.split('\n').filter(Boolean);
  // Icons come in thousands of near copies, so take an even spread.
  const most = 1000;
  const some = all.length > most ? Array.from({ length: most }, (_, i) => all[Math.floor((i * all.length) / most)]) : all;
  const [slice, slices] = (process.env.SLICE ?? '1/1').split('/').map(Number);
  const todo = some.filter((_, i) => i % slices === slice - 1);
  const results = [];
  const until = Date.now() + 50_000;
  await Promise.all(Array.from({ length: Math.min(4, cpus().length) }, () => new Promise((done) => {
    const worker = fork(import.meta.filename, ['--part', `${folder}/engine.mjs`]);
    const next = () => worker.send(Date.now() < until ? (todo.pop() ?? null) : null);
    worker.on('message', (said) => { if (said !== 'ready') results.push(said); next(); });
    worker.on('exit', done);
  })));
  const bad = results.filter((r) => r.problems.length);
  const skipped = results.filter((r) => r.skipped);
  console.log(`${all.length} PDFs found, ${results.length} of ${results.length + todo.length} in this slice tried, ${skipped.length} could not be opened, ${results.reduce((n, r) => n + r.pages, 0)} pages exported, ${bad.length} files refused`);
  const flat = results.filter((r) => r.pictures);
  console.log(`${flat.reduce((n, r) => n + r.pictures, 0)} pages became pictures, in ${flat.length} files`);
  const wide = results.filter((r) => r.spread);
  console.log(`black-out on page 1: ${wide.reduce((n, r) => n + r.spread, 0)} of ${results.reduce((n, r) => n + r.others, 0)} other pages became pictures too, in ${wide.length} files`);
  for (const r of wide.slice(0, 25)) console.log(`   ${r.spread} of ${r.others}: ${r.path}`);
  for (const r of flat.slice(0, 25)) console.log(`   ${r.pictures} of ${r.pages}: ${r.path}`);
  for (const r of bad.slice(0, 25)) console.log(`${r.path}\n   ${r.problems.slice(0, 3).join('\n   ')}`);
  for (const r of skipped) console.log(`   not opened: ${r.path}`);
  for (const [why, n] of Object.entries(Object.groupBy(skipped, (r) => r.skipped)).map(([w, l]) => [w, l.length])) console.log(`   not opened: ${n} × ${why}`);
}

// Papers as a phone sees them, with the places of their corners: node fixtures/papers.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { shoot } from './photos.ts';
import { asJpeg } from './scans.ts';

const out = 'fixtures/out/samples';
mkdirSync(out, { recursive: true });
const papers = { 'Paper letter': [100, 'letter', 'dark wood'], 'Paper form': [7, 'form', 'grey cloth'], 'Paper receipt': [102, 'receipt', 'dark desk'] };
const places = Object.entries(papers).map(([name, [seed, sheet, ground]]) => {
  const { photo, corners } = shoot(seed, { sheet, ground, long: 1600, shadow: null, frame: 'inside' });
  const file = asJpeg(photo, 88);
  writeFileSync(`${out}/${name}.jpg`, file);
  // As when a copy was stopped halfway.
  if (name === 'Paper letter') writeFileSync(`${out}/Cut off.jpg`, file.subarray(0, file.length / 2));
  return [name, corners];
});
writeFileSync(`${out}/papers.json`, JSON.stringify(Object.fromEntries(places)));
writeFileSync(`${out}/Broken.jpg`, 'this is no photo');

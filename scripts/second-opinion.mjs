// node scripts/second-opinion.mjs   (after: npm test)
import { execFileSync } from 'node:child_process';
import { hostile } from '../fixtures/hostile.ts';
const args = hostile.flatMap((h) => [h.secret, `fixtures/out/hostile/${h.name.replace(/\W+/g, '-')}-out.pdf`]);
try {
  execFileSync('swift', ['scripts/second-opinion.swift', ...args], { stdio: 'inherit' });
} catch {
  process.exit(1);
}

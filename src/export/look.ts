/** Compares a page of a finished file with the page it came from. */
import type { Box, PdfDocument, Pixels } from '../engine/pdfium.ts';

const LOOK_WIDTH = 320;
const CELL = 8;
/** Mean difference allowed in any small patch, out of 255. An untouched page scores 0. */
const PATCH_LIMIT = 4;
/** Attachment, sound, movie, screen, printer's mark, trap net, 3D and rich media notes. Scrubbing takes them out on purpose. */
const REMOVED_NOTES = new Set([17, 18, 19, 21, 22, 23, 25, 26]);

/** The letters and digits of the new page are those of the old one, in order. */
export function readsLike(original: string, now: string): boolean {
  const letters = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, '');
  return letters(original) === letters(now);
}

/** Patches touching an ignored box are skipped. `slack` lets a patch sit that many pixels to any side. */
export function worstPatch(a: Pixels, b: Pixels, ignored: Box[] = [], slack = 0): number {
  if (a.width !== b.width || a.height !== b.height) return 255;
  const [one, two, across, high] = [a.data, b.data, a.width, a.height];
  const difference = (left: number, top: number, right: number, down: number) => {
    let sum = 0;
    let count = 0;
    const [from, to] = [Math.max(left, -right), Math.min(left + CELL, across, across - right)];
    for (let y = Math.max(top, -down); y < Math.min(top + CELL, high, high - down); y++) {
      const by = (down * across + right) * 4;
      for (let at = (y * across + from) * 4, end = (y * across + to) * 4; at < end; at += 4) {
        sum += Math.abs(one[at]! - two[at + by]!) + Math.abs(one[at + 1]! - two[at + by + 1]!) + Math.abs(one[at + 2]! - two[at + by + 2]!);
        count += 3;
      }
    }
    return count ? sum / count : 0;
  };
  let worst = 0;
  for (let top = 0; top < a.height; top += CELL) {
    for (let left = 0; left < a.width; left += CELL) {
      if (ignored.some((o) => left <= o.right + 2 && left + CELL >= o.left - 2 && top <= o.bottom + 2 && top + CELL >= o.top - 2)) continue;
      let here = difference(left, top, 0, 0);
      for (let down = -slack; down <= slack && here > worst; down++) {
        for (let right = -slack; right <= slack && here > worst; right++) here = Math.min(here, difference(left, top, right, down));
      }
      worst = Math.max(worst, here);
    }
  }
  return worst;
}

/** Says what is wrong with a page that was copied, or nothing. `scrubbed` when notes that carry files were taken out. */
export function copyFault(source: PdfDocument, index: number, turn: number, file: PdfDocument, position: number, scrubbed: boolean): string | null {
  const from = source.size(index);
  const sideways = turn % 180 !== 0;
  const scale = LOOK_WIDTH / Math.max(from.width, from.height);
  const width = Math.max(CELL, Math.round((sideways ? from.height : from.width) * scale));
  const height = Math.max(CELL, Math.round((sideways ? from.width : from.height) * scale));
  const isGone = (kind: number, has: (key: string) => boolean) => scrubbed && (REMOVED_NOTES.has(kind) || has('State') || has('StateModel'));
  const gone = source.noteBoxes(index, isGone, width, height, turn);
  if (worstPatch(source.render(index, width, height, turn), file.render(position, width, height), gone) > PATCH_LIMIT) return 'does not look like the original.';
  // Letters can pass at a glance and still copy out as nonsense. Form fields become text, so those pages differ by design.
  if (!source.hasFields(index) && !readsLike(source.text(index), file.text(position, (360 - turn) % 360))) return 'does not read like the original.';
  return null;
}

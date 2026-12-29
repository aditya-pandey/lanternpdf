/** Marks belong to words. When the words of a page change, they go along. */
import type { Marked } from '../core/marker.ts';
import type { Layer } from '../engine/lines.ts';
import { rectsOf } from './reading.ts';

/** The same marks on the page as it is now, and those whose words are gone. What somebody wrote is never lost: such a mark stays where it was. */
export function carry(marks: Marked[], index: number, before: Layer, after: Layer): { kept: Marked[]; lost: Marked[] } {
  const [old, now] = [before.text, after.text];
  const most = Math.min(old.length, now.length);
  let same = 0;
  while (same < most && old[same] === now[same]) same++;
  let rest = 0;
  while (rest < most - same && old[old.length - 1 - rest] === now[now.length - 1 - rest]) rest++;
  const [end, by] = [old.length - rest, now.length - old.length];
  const lost: Marked[] = [];
  const kept = marks.flatMap((mark) => {
    if (mark.index !== index) return [mark];
    const from = mark.from <= same ? mark.from : mark.from >= end ? mark.from + by : same;
    const to = mark.to >= end ? mark.to + by : Math.min(mark.to, mark.to <= same ? mark.to : end + by);
    const areas = to > from && now.slice(from, to).trim() ? rectsOf(after, from, to).map(({ x, y, width, height }) => [x, y, width, height].map((v) => Math.round(v * 100) / 100) as Marked['areas'][number]) : [];
    if (areas.length) return [mark.from === from && mark.to === to && old.slice(from, to) === now.slice(from, to) && same >= to ? mark : { ...mark, from, to, areas }];
    if (mark.note) return [{ ...mark, from: Math.min(from, now.length), to: Math.min(from, now.length) }];
    lost.push(mark);
    return [];
  });
  return { kept, lost };
}

/** What the workers are asked to build: one request for each file. */
import { files, willScrub, type Mark, type Table } from '../core/recipe.ts';
import type { Request } from './compile.ts';

/** Every file hears of the black-outs in the others, because pages may share more than anyone sees. */
export function requestsFor(table: Table): Request[] {
  const scrub = willScrub(table);
  // Plain copies, because what the interface watches cannot be sent to a worker.
  const plain = ({ id, x, y, width, height }: Mark): Mark => ({ id, x, y, width, height });
  const outputs = files(table).map((pages) => pages.map(({ source, index, turn, marks }) => ({ source, index, turn, marks: marks.map(plain) })));
  return outputs.map((pages) => ({
    scrub,
    pages,
    elsewhere: outputs.flatMap((other) => (other === pages ? [] : other)).filter((page) => page.marks.length).map(({ source, index, marks }) => ({ source, index, marks })),
  }));
}

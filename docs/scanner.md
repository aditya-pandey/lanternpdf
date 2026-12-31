# The scanner: design and plan

Take a photo, set the corners, clean it up, and the scan lies on the table beside the PDFs. The browser, the Mac app and the Android app use the same code.

## What it does
- **Scan** opens the phone's own camera, or lets people choose photos where there is none. More photos can be dropped in while scanning.
- **Corners.** The app looks for the paper and marks its four corners. They can always be dragged, by mouse, finger or arrow keys. When the edges are not clear, the app says so and does not pretend.
- **Clean-up.** The page is laid flat and lit evenly, in colour, grey or black and white, or left as photographed. It can be turned.
- **Crop** lays a frame over the flat page, so that only a part of it is kept. It works for scans and for photos that were added as they are: right after adding them, one after the other, or later from the bar of a lifted page. The rest is not lost: open Crop again and the frame can be made larger.
- **Next page** puts the page on the table and opens the camera again. The accepted photo is stored before that, with its corners and its look. If a phone closes the browser while its camera is open, that photo is back in the scanner next time. Only the picture just being taken is lost, because the browser never got it.
- A scanned page is an ordinary page: turn, move, black out, read, export to a size.
- **Adjust** in the close-up opens the corners again, for scans and for photos that were added as they are. It is one step of undo.

**Not here:** a live camera view, taking the picture by itself, curved pages, finding words (OCR). Scans have no words to search or copy, and the reader says so already.

## Rules
1. The recipe stays the only record of pages. Until its page is made, an accepted photo is stored beside the recipe as a draft (`keepDraft`), and it goes only once the table is really stored with the page. On a device with no room for the page it stays. The photo in the hand is not stored, like a half-drawn box.
2. The photo itself is kept on this device with the table, so the page can be made again. It never reaches an export: that holds only the finished page. What lay around the paper and the camera's location stay out.
3. A page with a black box cannot be adjusted or cropped, and neither can its copies. The box would no longer lie over what it covers. Take it off first.
4. No new library, no trained model, no network.

## In the recipe
A scanned page is a source of its own with one page and `scan`: which photo, which corners, which look, and which part of the flat page (`crop`, missing when all of it was kept). The corners are not moved for a crop, or nobody could open it wider again. New corners let go of the crop, because it lay on another page. An export holds only the part inside the frame. Pages of one sitting share their letter and count on (`first`), so they read B 1, B 2, B 3. One growing file was the first idea, but undo keeps every version, and twenty pages would have taken 200 MB.

`{ do: 'scan' }` puts a page that was made anew in the place of the old one, on every copy. While a picture is cropped, the screen says that its copies are cropped too. Undo brings the old one back, because its file is still there. The scanner shows a page the way it lies on the table, so its turn moves into the page itself (`turned`), and a copy that was turned differently stays as it was.

## Parts
| File | Job |
|---|---|
| `src/engine/flatten.ts` | corners to a flat page: its shape, its size, and the pixels. Pure |
| `src/engine/paper.ts` | finds the paper in a photo. Pure |
| `src/engine/clean.ts` | even light, white paper, grey, black and white. Pure |
| `src/engine/fax.ts` | packs black and white the way fax machines do (CCITT Group 4). Pure |
| `src/engine/sheet.ts` | writes a PDF of one page that is one picture. Pure |
| `src/engine/scan.worker.ts` | `take`, `seek`, `show` and `page`, in a worker of its own that has no PDF engine and is closed when scanning ends |
| `src/engine/pages.worker.ts` | `photo`: gives back the photo of a page that was added as a file |
| `src/core/session.ts` | `keepDraft`, `dropDraft` and `leftOver`: accepted photos whose page is not on the table yet |
| `src/ui/scan.svelte.ts` | the sitting: photos that wait, the one in the hand, pages on their way |
| `src/ui/Scan.svelte`, `Corners.svelte`, `Crop.svelte` | the screen |
| `src/ui/desk.svelte.ts` | `scan`, `adjust`, `crop`, and how a finished page is stored and put on the table |
| `src/host/*` | `photograph`: the camera or a choice of photos |

```ts
// src/core/recipe.ts
/** A corner of the paper, as fractions of the photo as it is seen upright. */
export interface Corner { x: number; y: number }
/** In the order the finished page has them: top left, top right, bottom right, bottom left. Turning the page turns this list. */
export type Corners = [Corner, Corner, Corner, Corner];
export type Look = 'colour' | 'grey' | 'black' | 'photo';

// src/engine/paper.ts   `photo` is at most 1000 pixels on its longer side
export function findPaper(photo: Pixels): { corners: Corners; sure: boolean };

// src/engine/flatten.ts
export function pageSize(corners: Corners, photo: Size, most: number): { points: Size; pixels: Size };
export function flatten(photo: Pixels, corners: Corners, to: Size): Pixels;
export function usable(corners: Corners, photo: Size): boolean;

// src/engine/clean.ts   both change `page` itself
export function clean(page: Pixels, look: 'colour' | 'grey' | 'black'): void;
/** One bit for each dot, 1 is black, rows start on a whole byte. For a page cleaned as 'black'. */
export function bitsOf(page: Pixels): Uint8Array<ArrayBuffer>;

// src/engine/fax.ts   takes what bitsOf returns
export function faxed(bits: Uint8Array, width: number, height: number): Uint8Array<ArrayBuffer>;
```

## Review focus
1. White paper on a white table, clutter, a shadow over the edge, paper that runs out of the photo: a wrong guess should not be called sure, and the corners can always reach the paper.
2. A page made again, a copy of it, undo, redo, a reload: always the same page, never another one's.
3. A photo that cannot be read, a camera that is closed again, an engine that runs out of memory: nothing that was scanned is lost, and it is said.
4. Files that arrive while somebody scans, and a second window.
5. A whole page of a dark picture, coloured paper, pencil, a receipt that has faded: the clean-up must not eat what is there.

## Known limits
Measured on made-up photos (`fixtures/photos.ts`) only. No real photo of paper has been tried yet.

- **Finding the paper.** In 900 new made-up photos the paper was found in 848. The finder was sure in 718, and 3 of those were wrong: a frame printed on the page, a very small sheet on a white table, and a hard shadow running along the page. The corners are always shown before a page is made.
- **Black and white** fills shaded fields smaller than about 12 x 5 mm with black. Colour and grey keep what is written in them.
- **Hard shadows.** Letters right on the edge of one get thinner, and a few faint dots can stay along it.
- **Blurred photos.** In black and white, words that touch a dark bar can lose parts.

# The reader: design and plan

Goal: a PDF viewer that is simple, smooth and fast, with the few features that matter.

## What it does
Two modes for the same file. **Read** is one smooth scroll through the pages. **Arrange** is the table.

- One PDF opened from outside, or chosen or dropped while the table is empty or while reading, goes straight to Read. Several files, or a photo, go to the table. Adding to a table that has pages adds, as before.
- A file that is only read is not in the recipe. Arrange adds it to the table and shows the page that was being read. Home leads to the home screen. Close is there only when a table lies under the reader, and goes back to it.
- The last PDFs that were opened are listed on the home screen, with a copy of each on this device (`src/core/recent.ts`). Each can be taken off, and Clear list removes all copies.
- Read, pressed on the table, shows the finished document: the table's order, turns and black-outs. A page with a black box is a picture there, as it is in the exported file: none of its words can be found or copied, none of its links pressed, and a chapter that starts on it is called by its page number. Choosing only what the box touches was tried first and gave words away: in text that stands behind the letters (ActualText), in the other half of a web address, in the chapter list.
- Search over the whole file, each match marked, "3 of 12", next and previous. Capitals, accents, line breaks and hyphens at the end of a line do not matter.
- Contents: the file's own chapters, or small pictures of the pages.
- Select and copy text. Links inside the file jump, web and mail links open in the browser. No other kind of link works.
- The pages have the screen. One bar (Home, the file's name, Search, Share, More) and one pill (the page number) lie over them, slide away while somebody reads on, and come back on scrolling up, a tap, or the mouse at the upper edge. More holds Download, Print, Dark pages, Full screen and the zoom; on phones also Arrange.
- The name of the file opens the last files, to go from one to the next. Each opens where it was left.
- A handle at the edge runs through the file and shows a small picture of the page it is at (`Slider.svelte`). It stands in for the browser's own scroll bar.
- Chosen words get a small menu beside them (`Chosen.svelte`): Copy, Highlight, Note, Find, Share.
- Edit text: a press on a line puts the cursor in it, and the page is made anew with each letter (`pen.svelte.ts`, `Layer.svelte`). Letters come from the file, from the fonts of the computer, or from one of the free fonts in `fonts` (`lender.ts` picks it), and then a note says so.
- Remove watermark, in More: what was found is lit on the pages and listed (`Spots.svelte`, `Found.svelte`), and a press on a page picks what is not in the list. Nothing goes by itself, because a letterhead repeats as well.
- Highlights in four colours, with notes (`src/core/marker.ts`). They are kept on this device by the number of the file, and never with its name. The file itself is not changed: Download, Share, Print and Arrange take a copy with the marks written in as real PDF highlights. In such a copy a signature no longer counts, and the app says so.
- Share uses the device's own share sheet (`src/host/send.ts`). Where there is none, Download stands in its place.
- Print draws every page as a picture (`src/ui/print.ts`), so paper shows marks, turns and black boxes. Android is given the PDF itself (`Printing.java`), so locked files and the table cannot be printed there.
- A file grows out of the place where it was pressed, another one slides in, two taps glide closer. All of it is under 300 ms, never delays a press, and is off with reduced motion.
- Fit to width, zoom, go to a page, and back to where you jumped from.
- Dark pages. Photos keep their colours.
- Your place comes back when the same file is opened again. The place is kept with a number made from the file, not with its name.
- Locked PDFs open with their password, for reading only. The password is not kept.

**Not here:** two pages side by side. Scans have no text to search or copy, and the app says so. Text on a layer that is switched off can still be found and copied, though it is not seen.

## Why this way
PDFium draws and reads the text already (11 ms for a typical sharp page). PDF.js would add a second engine that could show a page differently from the export. The browser's own viewer cannot be styled, is missing in the Mac app's window, and differs everywhere.

## Parts
| File | Job |
|---|---|
| `src/engine/pdfium.ts` | raw calls: password, letters with boxes, chapters, links, part of a page, places of pictures |
| `src/engine/lines.ts` | letters to text and lines, pure |
| `src/engine/pages.worker.ts` | `openToRead`, `chapters`, `words`, `plain`, `spot`, `render`, `renderPart` |
| `src/engine/find.ts` | folding and finding, pure |
| `src/engine/night.ts` | turns the picture of a page dark, photos excepted, pure |
| `src/core/places.ts` | where reading stopped, on this device |
| `src/core/edits.ts` | the changes of a file, with undo, on this device |
| `src/engine/draft.ts` | makes the changed pages and the finished file, and compares them with the original |
| `src/ui/pen.svelte.ts` | what happens while words are changed. It and its screens load when somebody starts |
| `src/ui/reading.ts` | the arithmetic of the scroll, selection and chapters, pure |
| `src/ui/book.svelte.ts` | what is being read, search, words of pages |
| `src/ui/Reader.svelte`, `Leaf.svelte`, `Contents.svelte`, `Find.svelte`, `Password.svelte`, `Files.svelte`, `Slider.svelte`, `Chosen.svelte` | the screen |
| `src/host/*`, `src-tauri/src/main.rs` | `openLink`, only http, https and mailto |

## Review focus
1. A page that is turned, cropped or both: words, links and matches still lie on their letters.
2. A file with no text, or only on some pages: said plainly, never "0 matches" alone.
3. A selection that runs over pages which have left the screen still copies whole.
4. A file opened while another is opening, being unlocked, or while the last table is still coming back: the newest wins and nothing is lost. Files that finish opening while the table is read do not move the reader (`Book.renew`).
5. Thousands of pages, one enormous page, and pages of very different sizes: no jump, no blank window, no runaway memory.

## Steps, each test first
1. Engine: password, letters, lines, chapters, links. `tests/reading.test.ts`.
2. Finding and places. `tests/find.test.ts`, `tests/places.test.ts`.
3. The scroll's arithmetic. `tests/flow.test.ts`.
4. The screen, then opening into Read or Arrange. New walks `reads`, `readsRough`, `readsBusy`, `readsTouch`, `locked` in `scripts/walk-reads.mjs`; old walks go through Arrange.
5. Links from the Mac app. `npm run test:rust`.
6. Pace: `scripts/pace.mjs` scrolls long files and counts late frames and blank pages.
7. Home page, `CLAUDE.md`, `ROADMAP.md`, `DESIGN.md`, `README.md`.

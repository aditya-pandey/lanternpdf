# Lantern PDF

Offline PDF reader, scanner and workspace. Read one PDF, photograph papers, or drop in several files, arrange their pages, export once. Zero uploads.
Ships as a web app, a Tauri 2 Mac app and an Android app from one TypeScript codebase. Windows and Linux follow.
The Mac app and the Android app must work with no network at all. The web app may need a connection to load (decided on 2026-12-26). What it can already do offline stays, but do not build install buttons or update prompts for it. Files never leave the device in any of them, unless the person shares them.

## Rules that must not be broken

1. **The recipe is the only state.** UI reads it and dispatches operations. Never store derived page state elsewhere. A file that is only being read is not in the recipe (`desk.book`). Arrange puts it there.
2. **Source files are never modified.** PDFs are compiled only on export, always into a new document.
3. **A redacted page's original never enters the output.** Render it, paint the boxes, place only that image on a blank page.
4. **If the export check fails, nothing is saved.** Never add a way to skip it.
5. **No network calls.** No CDN, telemetry, remote fonts or update checks. A web or mail link in a PDF is handed to the browser when the person presses it, and only http, https and mailto.
6. **Licences:** MIT, Apache-2.0 and equally permissive ones (BSD, ISC, Zlib, Unicode-3.0, CC0); OFL for fonts only. MPL is not agreed: Tauri's `option-ext` is replaced by our own MIT stand-in in `src-tauri/patches`. Never add MuPDF, Ghostscript, iText (AGPL or paid), `tauri-plugin-sharetarget` (GPL) or EmbedPDF's `cloudpdf/server`. The one part that is not free software is `text`, our own engine from Lantern PDF SDK (`text/LICENSE.txt`).
7. **Never use pdf-lib or PDFium's `EPDF_SetEncryption` to encrypt.** pdf-lib's open issue #189 leaves some strings in plain text; PDFium's key reportedly comes from a 32-bit clock value. See "Prove first" in `ROADMAP.md`.
8. **Everything is free.** Every feature that PDF tools usually charge for belongs here, with no accounts, trials, limits or marks on the output. A feature is done only when it works in the web app as well as the Mac app. If it cannot be done honestly offline, say so in the app instead of faking it. The list and its order are in `ROADMAP.md`.

## Architecture

| Folder | Job | May import |
|---|---|---|
| `src/core` | recipe, undo/redo, autosave | nothing else in `src` |
| `src/engine` | PDFium adapter, scrubber, workers | `core` types |
| `src/export` | compile, target size, verify | `core`, `engine` |
| `src/host` | `HostBridge`: open, save, files arriving | `core` types |
| `src/ui` | Svelte components, tokens | all of the above |
| `text` | the engine that reads lines, changes words and takes watermarks off, built in the project of the SDK. Never change it here | |
| `src-tauri` | thin Rust shell for the Mac | |
| `src-android` | thin Java shell for Android, without Gradle or libraries. See `docs/android.md` | |

- `src/engine/pdfium.ts` is the only file that calls raw PDFium functions.
- Changes to the text of a file that is read are a list of steps (`src/core/edits.ts`), kept on the device. `src/engine/draft.ts` makes pages from them and compares each with the original before anything is saved. `src/ui/pen.svelte.ts` and all it needs load when somebody starts to edit.
- Every native call goes through `HostBridge`, so the shell can be swapped.
- Start workers from the main thread only. Nested workers hang in packaged Windows builds.
- WASM is single-threaded. Android WebView has no shared memory by default.
- Reorder with Pointer Events, not HTML5 drag and drop. Tauri swallows it on Windows and Mac.
- Thumbnails are virtualised and held in a byte-capped cache. Close every `ImageBitmap` on eviction.
- Close the export and verify workers after each run. WASM memory never shrinks.
- Size limits are decimal: 200 KB is 200,000 bytes.
- Minimum macOS is 13.3 (OffscreenCanvas in WebKit).

## Design

The app is the logo at work. `brand/DESIGN.md` has the whole system, `src/ui/tokens.css` its values.

- Two ways to have the same pages: Read and Arrange. One PDF opens to be read, several open the table. The design of the reader is in `docs/reader.md`.
- The scanner puts pages on the table one by one, as they are accepted. Its design is in `docs/scanner.md`.
- The table is the finished document, read left to right. No sidebar, no tool grid.
- Violet acts, yellow is the light and the place where things land, white is paper. Yellow never lies on white without violet around it. Use the tokens, not hex values. The exceptions are in `brand/DESIGN.md`.
- Red marks only what is cut or covered. Never decoration, never an error.
- Paper is square. What holds things is crisp (`--corner`), and only the few things that matter most have a cut corner (`.nick`). A shadow means "lies above something" and is small: `--rest`, `--lift`, `--lift-cut`.
- The home screen shows what works today and nothing else. Its twelve pages say in one true sentence each what they do. A new feature gets a page only when it is built.
- A source is always letter + notch pattern + colour. Colour is never the only cue.
- Every drag has a tap route and a keyboard route. Targets are at least 44 px.
- A press only becomes a drag after moving 6 px, however long it is held.
- Lifted is a tilt, a violet ring and a shadow. Keyboard focus is an inverted label. Never let the two look alike.
- Copy is plain and exact. Do not claim redaction "leaves no trace": box width still hints at the length of the text.

## Commands

- `npm run dev` (port 5183), `npm run build`, `npm run check`, `npm test`
- `npm run walk` uses the real app offline in Chrome by mouse, touch and keyboard, and reads the exports back with PDFKit
- `python3 -B brand/source/build.py && node brand/source/export.mjs .` redraws the logo and every app icon in `brand`. Copy the icons on to `public`, `src-tauri/icons` and `src-android/res`, and never edit them by hand
- What people see of a shared link is `SHARED` in `vite.config.ts` and `brand/social/link-preview-1200x630.png`, which the web build copies by itself. The Mac and Android apps do not carry it
- `npm run proof:safari` runs the self-test in Safari's engine, with no window to be seen. Run it after any change to workers or chunks
- `npm run budget` checks sizes and licences. Run it after every build. It needs `cargo`
- `node scripts/heavy.mjs` merges about 300 MB. Build first. Writes about 600 MB under `fixtures/out/heavy`. `node scripts/heavy.mjs 40` also packs the result to 40 MB
- `npm run mac` builds the Mac app, checks its seal, packs a zip to share in `release`, and builds the web app again. `tauri build` alone leaves the Mac version of the page in `dist`
- `node scripts/fonts.mjs` fetches the free fonts anew, checks each against its fingerprint and writes `fonts`, `src/ui/free.ts` and `public/fonts.txt`. Never edit those by hand, and never trim Carlito: its licence keeps the name for the unchanged font
- `npm run test:rust` checks the Mac save code in a second, without building the app
- `node scripts/corpus.mjs [folder]` exports every PDF it finds and lists any the export check refuses. With no folder it uses the PDFs that come with macOS. Run it after any change to `src/engine` or `src/export`: a false refusal blocks real work
- `node scripts/walk.mjs desk rough` runs only the named walks. It needs a build and `node fixtures/samples.mjs`, which `npm run walk` does by itself
- `node scripts/pace.mjs [a.pdf …]` scrolls files in the reader and counts late frames and blank pages. Build first, run `node fixtures/samples.mjs` if you name no files, and run nothing beside it
- `node scripts/keep.mjs` checks keeping, restoring and clearing the table in Chrome. Run it after any change to `src/core/session.ts`
- `npm run proof:open` opens and drops files into the finished Mac app the way macOS does, on a hidden copy with its own storage, and leaves pictures of the real window in `fixtures/out`. Run it after any change to `src-tauri`, `src/host`, `src/core/recent.ts` or the tints in the reader
- `npm run android -- --test` builds the Android test app, `npm run android` the real one, which needs the owner's key. `node scripts/walk-android.mjs [in] [out] [cloud] [guard] [scan] [life]` uses the test app on a phone. Run it after any change to `src-android` or `src/host/android.ts`
- Packaged Mac check: `npm run build:selftest`, then `npm run proof:mac`. It leaves a test build behind, so run `npm run mac` afterwards

## Traps

- The Mac app has no Apple certificate, so `signingIdentity` must stay `"-"`. Without it the bundle has no seal, and macOS calls every downloaded copy damaged, with no way to open it. With it, people can choose Open Anyway (`README.md`).
- Keep `rank: "Alternate"` on every file type. Without it the app competes with Preview for a double click.
- macOS can hand over opened files before the window exists. They wait in `Files.waiting` until the page asks, so never send them with the event itself.
- A drag can carry no file at all: words, links, and pictures from Photos, Mail or a web page. `dropped` in `main.rs` answers that. A drop that does nothing must always say why.
- Tao also takes drops on the window itself and nobody hears of them, so `setup` switches that off. Otherwise a file dropped on the title bar vanishes.
- macOS never offers an app from a temporary folder under "Open with".
- No system lets an app make itself the one that opens PDFs without the person. `HostBridge.opener` hides the difference: macOS changes it and may ask, Windows only opens its Settings (the installer registers the app in `src-tauri/windows/hooks.nsh`), Android asks when a PDF is opened, so one is opened. The page looks again whenever its window is back.
- Files opened from outside are shown (`take` in `App.svelte`): one PDF in the reader, anything else on the table. Dropped or picked files leave the view alone. The newest file wins, so everything in `desk` that waits for one compares `reads` afterwards.
- PDFium alone cannot tell who signed a file: it misses signatures inside a form, counts empty boxes for one, and calls an empty list of fields a form. `factsOf` in `src/engine/layers.ts` reads the file itself.
- Kept tables hold facts from the version that added the file. `restore` looks at each file again (`withFacts`), so a new fact also reaches old tables.
- What the export cannot carry over goes in `LEFT` in `src/core/words.ts`. It stands first in the ticket, is counted on the closed ticket on a phone, and is spoken when a file arrives. A warning that does not apply to the pages in use must not show.
- No static `style="..."` in Svelte templates. The content policy blocks it; `style:` directives are fine.
- Moving a DOM node drops its focus. `Table.svelte` gives it back after every change.
- A picked `File` points at the disk even after IndexedDB has stored it. Copy its bytes on arrival (`src/host/web.ts`), or a changed original breaks the table.
- Only one window keeps its table (a Web Lock in `session.claim`). The others say they are not kept.
- Storing waits its turn behind files that are still being written. So `session.note` and `session.clearing` put the last change and a clear in `localStorage` at once, and `recall` obeys them. Call them before `store()`, never inside it. Chrome writes `localStorage` to disk late, so after a crash it can be the older one: only the numbers tell what came last.
- A message in `desk.problems` stays until someone takes it back. Whatever makes it untrue has to call `takeBack`.
- A worker whose script cannot be loaded says so once, often before the first call. `connect` remembers that, or every later call would wait for ever.
- `save_new` leaves a file with the same name and the same bytes alone, so a second try after a full disk makes no copies.
- Waiting for that lock proves nothing, because a reloaded page can be slow to let go. Another window counts only when it answers.
- A page that depends on a layer that is not plainly shown becomes a picture (`src/engine/layers.ts`). A new file has no layer settings and would show it.
- Pages of one scan or drawing often hold all of it and hide the rest by cropping. When something is blacked out, every page that holds what lies under the box becomes a picture too, also in the other files of the same export (`onlyAsPictures`, `requestsFor`).
- A font can spell covered words: it lists the letters in use, often numbered in the order they first appear (`src/export/spelling.ts`). Cutting single letters out leaves gaps that say which are missing, so the page becomes a picture.
- `verify.ts` works out for itself where a box lies and which names a page uses. Never share that code with `compile.ts` or `scrub.ts`, or one mistake passes both.
- After changing a rule in `src/engine` or `src/export`, switch it off once and see a test fail. Several safeguards cover for each other.
- A JPEG carries colour up to 16 pixels into a black-out. The check is strict further in and tolerant in that rim, with limits measured on real photos in Chrome at quality 0.85 (`LIGHTEST` in `verify.ts`) and down the whole ladder (`BLACK` in `compare.ts`). The JPEG packer in the unit tests is gentler than a browser, so test photos with `node scripts/walk.mjs photo`.
- Target size works on the finished file, after `verify` has passed it, and never sees the originals. So nothing that was covered or left out can come back. Keep it that way.
- After shrinking, `compare.ts` proves that only the packing of pictures changed. It looks at the finished file before and after, never at the sources, so it must run after `verify`, never instead of it. Its limits were measured on several hundred files in both browsers: with the page limits of `verify` it would refuse good files. Strong colours lose much more than light does, so be careful with the colour limits: red text and blue links were refused once. `src/engine/changes.ts` must not share code with `album.ts`.
- Browsers mean different things by the same JPEG quality: 0.60 in Safari's engine is 0.85 in Chrome. `evenly` in `shrink.ts` measures it. Never hand a quality from the ladder straight to a canvas.
- The ladder ends at 80 dots per inch and quality 0.25. Below that a blurred digit looks like another digit. If that misses the limit, say so and let people decide.
- A page of text in 16 greys can weigh more at 130 dots than at 150, because equal letters stop being equal. Only even shares of its dots are used. A shade between two of the 16 greys moves, so a page on pale grey (#F7F7F7) or with shaded rows stays a JPEG (`isPlain`).
- A picture with a mask that hides something stays as it is. The hidden part, often black, would run into the edge of what is seen.
- Safari's engine starts the data of a JPEG anew for every row of blocks. `huffman.ts` has to keep those markers.
- Round the size of a smaller picture up. One dot less in a scan that is stored in thin strips makes it too coarse.
- An export can end while the next one runs. `make()` in `desk.svelte.ts` may only clear `stop` when it is its own, or a change no longer stops the second one and an outdated file is saved.
- Out of memory, PDFium can hand out an all-black picture without an error. `Album.draw` treats it as unreadable.
- The PDFs that come with macOS hold almost no pictures, so `corpus.mjs` proves nothing about target size. Use `node scripts/walk.mjs sizes sizesTouch` and made-up scans.
- PDFium stretches some pictures by one pixel. Compare pictures of pages with one pixel of slack.
- A page's picture is placed a hundredth of a dot inside every edge (`addPicture`). Exactly as large as the page, it came out one dot wider on A4 and on turned pages, and the check refused small print. The check was right: fix the placing, never the limit.
- The home screen can lie over a table with pages (`desk.atHome`). Everything of the table is inert then, the ticket too, and only new pages or the person take it away. `op.do === 'add'` is the one place that does it for new pages.
- Recent files are copies in a database of their own (`src/core/recent.ts`). `session.forget` must never reach them, nor the other way round. At most 10 files and 300 MB, none above 100 MB, and none when the device has little room, because the table needs it more.
- Safari's engine deletes a stored file as soon as another one is stored under its key, also when both are the same. Whoever still reads the old one gets nothing, and PDFium then draws blank pages and wrong letters without an error. So `recentFile` hands out a copy in memory. It only shows after the app was started anew, with a file larger than PDFium reads ahead (`fixtures/long.mjs`).
- While the home screen flies off, the table already lies under it. Keys and clicks are held back until it has gone.
- Copy link actions and comment keys from an allow list, never delete from a block list. One stray reference can bring back a blacked-out page's text.
- Plain keys act on pages only when the table has the keyboard and the page is on screen.
- In `Table.svelte`, keep rendered pages in table order. A pressed page that leaves the document cancels a touch drag.
- Black-out boxes are stored as fractions of the page as its own file shows it, before any turn made here. `loupe.ts` does the turning for the screen.
- The home screen lies over a table that is already alive, and stays 230 ms while it leaves. For that long there are two headings and two sets of buttons, and the old one is inert.
- In `Loupe.svelte`, depend on the page's id and not on the page. Every new box makes a new page object, and the view would jump back.
- A half-drawn box looks like a black-out. It holds the export back, and leaving it is said out loud.
- The loupe works out by geometry which box a press means (`boxAt`). Boxes on neighbouring lines are closer together than a finger is wide.
- The bar for lifted pages can come up under the pointer. `Hand.svelte` ignores the second click of a double click.
- A part that loads later must not take code from the file of a worker. Safari then starts the worker a second time, and that one knows of no open file. What both need goes into the chunk `shared` (`vite.config.ts`), and `npm run budget` checks it.
- Places from the text engine are in the points of the page as PDFium shows it, from the top left corner. `UserUnit` counts for neither.
- Watermarks come off the file before any words are changed (`Draft.clean`), so a change of words that lay in a watermark goes with it (`gone` in `edits.ts`) and comes back with undo.
- The free fonts in `fonts` lend single letters (`src/ui/lender.ts`). They stay out of the first load and off the service worker's list: a font is fetched from our own address when a letter needs it, and a used one is kept through an update (`src/sw.js`). Lent fonts belong to one draft, never to the engine as a whole.
- How bold a letter must be comes from the engine (`need.bold`), never from the name of its font. A font for all weights has one name for them all.
- Vite allows one preview server per project at a time, so never run two walks at once.
- The bars of the reader lie over the pages (`LEAD` in `Reader.svelte`). Whoever moves the scroll from code calls `moved()` afterwards, not `look()`. Otherwise the app's own jump counts as somebody reading on, and the bars go away.
- In the reader, set the height of the long sheet before its scroll position. A sheet that is still short stops the scroll at 0, and 0 then becomes the place where reading stopped.
- A tint with `mix-blend-mode` only reaches the picture when its own layer lies beside the canvas. A parent with a transform or a z-index cuts it off, and the words are painted over. In Safari's engine the layer needs a size too: one of 0 by 0 is painted without blending. A page's canvas knows nothing of this, so look at a picture of the window (`npm run proof:open`).
- Chosen letters are kept by page and letter (`ends` in `Reader.svelte`), not by the browser, because pages leave the document while scrolling. The browser's own selection only mirrors them, for its menu.
- A loop over text has to move on in every branch. `find.ts` once stood still after the first line end, and every real file would have frozen the search. Test finders with text that has line ends.
- A page with a black box is only a picture in the reader, as in the export. `Book.read` and `Book.text` never ask the worker for its words. Do not bring back single words of it: ActualText, half a web address and chapter titles all gave covered words away. Every canvas with a page on it goes through `paint` in `thumbs.ts`, which puts the boxes into the picture: a browser can copy, save and print the picture alone, and lists swap their pictures later than their boxes. Only the loupe lays them over it, because there they still move.
- U+00AD means a word broken at the end of a line only where PDFium says so (`HYPHEN`). Some fonts call every hyphen so, and copying would lose them.
- An optional sign next to a repeated one makes a pattern that never comes to an end. A search for a row of dashes took 43 seconds (`find.ts`).
- Pages can come in while the table is read. `Book` keeps what it knows by page and not by number, and `Book.moves` tells the reader to let go of what points at a number.
- `.middle[inert]` has its own layer while somebody reads. Without it the close-up and the bar for lifted pages lie over the reader.
- Pages slide for 150 ms after a move, and dart in for up to 260 ms when somebody comes back from reading. Only the picture in a cell darts, the button stays where it is. Tests must wait for that before measuring positions.
- A browser opens its camera or a choice of files only inside the press of a button. `Sitting.photograph` and `next` must reach `host.photograph` without waiting for anything first.
- A phone may close the browser while its camera is open. So `next` stores the accepted photo as a draft before it opens the camera (`Around.keep`), past every queue, and the draft goes only after the table is stored with its page. Afterwards the scan engine is closed, because the camera needs the memory.
- A browser that runs out of memory reports it like a broken photo. So a photo that cannot be read gets a fresh engine once, and after that it waits for Try again (`Sitting.aside`). Close and Done ask before they let go of it. Never throw it away unasked.
- Page numbers that are typed (`src/core/pick.ts`) are the labels under the pages, never positions. Whatever cannot be found is said, and then nothing is picked.
- Whoever closes a field that has the keyboard changes `desk.focus` first and waits a `tick`. Otherwise the table takes the keyboard for its page.
- A strong button is `.button.act`. Its colours written again by hand lose them under the pointer.
- A crop (`Scan.crop`) is a part of the flat page, not other corners. It is cut only after the clean-up, so a part is lit as evenly as the whole, and it can be opened wider later.
- A new PDF of the lifted pages (`desk.make(true)`) hears of every black-out on the table (`requestsFor(part, whole)`), also of pages that stay behind. Any other choice of pages throws its result away, so Save never saves an old choice.
- Corners can be dragged anywhere, so they do not tell how a page was turned. `Held.turned` does.
- A scanned page is a source of its own, and several share one letter. Name pages with `numberOf(source, index)`, never with `index + 1`, and count files by letter (`filesOn`).
- `session` also holds the photos behind scans. They are no PDFs: never open them with PDFium (`desk.restore`).
- A whole photo keeps its own shape (`pageSize`). Four by three is so close to Letter that it was once stretched by 3 percent.
- While the home screen lifts off, it swallows presses on purpose. A walk has to wait until `.home` is gone.
- Svelte drops style rules for attributes it does not see in the markup. `inert` on something that is leaving needs `:global([inert])`.
- **Android.** Never give the app a permission. Without INTERNET it cannot go online, and without CAMERA the phone's camera app takes the photo. The build fails if one turns up.
- The address `https://appassets.androidplatform.net`, the name `app.lanternpdf.android` and the signing key can never change. The kept table hangs on the first, every update on the other two.
- Android may close the app behind any window of another app: camera, files, folder. So a finished PDF goes into `Lent` before the window opens, and `Saving` needs neither the page nor the screen. Never go back to writing straight into the person's file from the page.
- What `Saving` is copying stands on the disk (`Job`). At the next start it takes away only a file that is byte for byte the beginning of ours: the person may have put a good one there since.
- Ask other apps only through `Files.loosely`, also to delete or to make a file. The usual resolver ties this app to the other one, and Android closes both when that one stops.
- Hold the client as long as the other app is sending or taking (`Files.Held`). Android freezes an app that nobody holds after seconds, and the copy hangs for ever.
- What nobody can have seen is said again (`Saving.takeNews`), and only something a person does clears a message (`Desk.tell`).
- A photo from the camera exists nowhere but in `Lent` until the page has stored it. Call `Arrived.done` then: not when it is read, and not when its page is on a table that could not be stored.
- An unknown size is not zero. A provider that does not know the size of a file once made `Files` take an old document for an empty new one, which it may delete.
- A broken-off copy ends with `closeWithError`. A plain `close` tells a cloud that the file is complete, and it uploads half of it over the good one.
- `Os.fsync` is where a full phone says so. `close` never does.
- Read and write files of other apps through an unstable provider client (`Files.open`, `Saving.openToWrite`). With a stable one, Android closes this app together with a crashing other one. Some of them never answer, so each save has a thread of its own. But two saves never write into the same file at once (`Saving.turnFor`): the older one would delete or damage the newer one's file.
- The page only names files by numbers and by addresses it got from Java. Whatever it sends is checked again there: a fault in WebView must not reach further than the page.
- Back is asked in the page first (`goBack` in `App.svelte`). It must answer within a moment and close one thing at a time.
- A file that is only read is not on the kept table. `host.reading` tells Android about it, or it would be gone after a phone short of memory closed the app.
- `pm clear` lets Android close the app once more half a second later. A walk has to wait for that.

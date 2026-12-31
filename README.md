<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/logo/png/lantern-pdf-stacked-color-on-dark.png">
  <img src="brand/logo/png/lantern-pdf-stacked-color.png" alt="" width="220">
</picture>

# Lantern PDF

Read a PDF, change its words, or put the pages of many PDFs and photos in order, black out what is private, and export one file that fits. Free, without an account. Your files never leave your device.

**Use it in the browser: [lanternpdf.netlify.app](https://lanternpdf.netlify.app)**

![The home screen: "Everything your PDFs need", two buttons and a small drawing for each thing the app can do](docs/pictures/home.png)

- **Read** with search, chapters, copying and dark pages
- **Edit text** right on the page. New words take the font, size and colour of the old ones, and nothing else moves
- **Remove a watermark** from every page at once
- **Highlight** words and write notes
- **Merge, reorder, split and turn** pages from many files
- **Make a new PDF** from just the pages you pick, by pressing them or typing their numbers, such as 3, 17, 40-42
- **Crop** photos and scans
- **Scan** paper with the phone's camera, or from photos
- **Black out** what is private. What lies under a box stays out of the new file, and that is checked before it is saved
- **Fit a size**: 200 KB, 2 MB or a limit of your own
- **Remove hidden data**: names on comments, camera location, old titles

It runs in the browser, and as an [app](#the-apps) for Mac, Windows and Android. What comes next is in [ROADMAP.md](ROADMAP.md).

![The pages of three PDFs side by side, and the ticket with the export](docs/pictures/table.png)

## The apps

Finished apps lie under [Releases](https://github.com/aditya-pandey/lanternpdf/releases/latest). Each system asks once, the first time you open an app that does not come from its own store:

- **[Mac](#open-it-on-a-mac-the-first-time):** allow it in System Settings
- **Windows:** choose **More info**, then **Run anyway**. Windows 10 or 11. The app installs for you alone and needs no administrator
- **[Android](#android-app):** allow the app you opened the file with to install others

### Open every PDF with it

Press **Set as default PDF app** at the top of the start screen. The button is there until PDFs open with Lantern PDF.

- **Mac:** that is all. macOS may ask you to confirm
- **Windows:** Settings opens. Choose **Set default** there
- **Android:** choose **Lantern PDF**, then **Always**. If another app already opens your PDFs, its settings open first, so you can clear that choice

## Mac app

Needs macOS 13.3 or later.

### Open it on a Mac the first time

macOS stops the app once when it came from the internet or by AirDrop:

1. Move **Lantern PDF** to your **Applications** folder.
2. Open it. macOS says it was not opened. Choose **Done**, not Move to Trash.
3. Open **System Settings**, then **Privacy & Security**, and scroll down to **Security**.
4. Choose **Open Anyway** next to Lantern PDF, and confirm with your password. The button is there for about an hour after step 2.

After that it opens like any other app. A new version may ask again.

On macOS 13 and 14 you can instead Control-click the app and choose **Open**.

### Reading

Open one PDF and it is there to be read: one smooth scroll, with search, contents, links, copying and dark pages. Open it again later and you are back where you stopped. A locked PDF asks for its password, which is not kept. Reading changes nothing and adds nothing to your pages. **Arrange** puts the file among them.

**Home** is always at the top left. It leaves your pages as they are, and lists the PDFs you opened last, so one press opens them again. For that, Lantern PDF keeps a copy of up to 10 files (300 MB together, none above 100 MB) on this device only. Take single files off the list, or clear it, and the copies are gone.

Scans are pictures, so their words cannot be searched or copied. The same goes for a page you put a black box on, here and in the file you export.

### Editing text

Press **Edit text**, then any line, and type. What you see is the real page, made anew with each letter. The new words take the font of the old ones from the file, or the same font from your computer. If neither has a letter, it comes from one of six free fonts that go with the app and look like Arial, Times New Roman, Courier New, Calibri, Cambria and Georgia, and a note says so. Undo works for every change, and **Back to the original** for all of them.

**Download** and **Share** give a finished copy, called "name edited.pdf". Your own file stays as it is. Before a copy is saved, each changed page is compared with the original, and if anything outside the changed lines had moved, nothing is saved. Changes are kept on this device until you come back. Editing does not hide secrets: use **Black out** for that.

Scans hold no words that could be changed, and scripts whose letters join, such as Hindi, cannot be changed yet.

### Removing a watermark

Choose **More**, then **Remove watermark**. The app shows what it found, and on which pages, and you choose what goes. If it is not in the list, press the watermark on the page. It comes off every page, and what lies under it stays. A watermark that is part of a scanned picture cannot be lifted off. This is for files you have the right to change.

### Scanning paper

**Scan** turns photos of paper into flat, evenly lit pages. On a phone it opens the camera. On a computer you choose photos, or drop them in while Scan is open. Lantern PDF looks for the edges of the paper, and you can always drag the corners yourself. White paper on a white table and strong shadows are hard for it, so put the paper on something darker.

Then choose colour, grey, black and white, or the photo's own light, and go on with the next page. Every scan is a page like any other: move it, black things out, merge it, export it under 200 KB. To set the corners again later, open the page and choose **Adjust scan**. **Straighten** does the same for a photo you added as a file.

The photo itself stays on your device with your pages, until you clear it. The exported PDF holds only the finished page: nothing from around the paper, and not where the photo was taken.

### Getting files in

- Drag PDFs, JPEGs and PNGs into the window. They are added at the end. One PDF on its own opens to be read while nothing else is open.
- In Finder, Control-click a file and choose **Open With**, then **Lantern PDF**.
- Drop files on the Lantern PDF icon in the Dock.
- Choose **Add files**, or press Cmd O.

Folders cannot be added. Open the folder and drag the files inside it. A photo dragged straight out of Photos, or a picture from a web page or a mail, is often not a file yet. Save it first.

Lantern PDF does not become the app that opens your PDFs on a double click. If you want that, choose **Get Info** on a PDF in Finder, pick Lantern PDF under **Open with**, and choose **Change All**.

## Android app

For phones and tablets with Android 10 or later. The app has no right to use the internet, so nothing can leave it unless you share it.

It is not in an app store. Tap the APK on the phone, and Android asks once whether the app you opened it with may install others.

- **Open a PDF from another app:** choose **Open with** or **Share**, then Lantern PDF. One PDF opens to be read, several are shown page by page.
- **Scan** opens the phone's own camera. Lantern PDF gets that one photo and has no right to the camera itself.
- **Save** asks where the PDF shall go. **Share** hands it to another app, such as mail or chat.
- **Back** closes one thing at a time, and leaves the app last.

If it says that Android System WebView is too old, update that in your app store.

## Web app

Made for current versions of Chrome, Edge, Safari and Firefox. Files are opened in the browser itself and are never uploaded.

## Building it

You need [Node.js](https://nodejs.org) 22.18 or later, in an even version (22, 24, 26). Get the code and its parts once:

```bash
git clone https://github.com/aditya-pandey/lanternpdf.git
```

```bash
cd lanternpdf && npm install
```

| Command | What it does |
|---|---|
| `npm run dev` | Starts the web app on this computer, at http://localhost:5183 |
| `npm run build` | Builds the web app into `dist`. Any host for plain files can serve it, at the top of its own address. In a subfolder, as on `name.github.io/lanternpdf/`, it does not start |
| `npm run mac` | Builds the Mac app, and a zip to share, into `release`. Needs [Rust](https://rustup.rs) and Apple's command line tools |
| `npm run android` | Builds the Android app into `release`. [docs/android.md](docs/android.md) says what it needs first |
| `npm test` | Runs the unit tests |

How the code is put together, and the rules it keeps, is in [CLAUDE.md](CLAUDE.md).

## Built with

[PDFium](https://pdfium.googlesource.com/pdfium/) through [EmbedPDF](https://www.embedpdf.com), [pdf-lib](https://github.com/cantoo-scribe/pdf-lib), [Svelte](https://svelte.dev) and [Tauri](https://tauri.app). The letters are Bricolage Grotesque, under the SIL Open Font License (`src/ui/bricolage.LICENSE.txt`). So are the fonts that help when text is changed: Arimo, Tinos, Cousine, Carlito, Caladea and Gelasio (`fonts/README.md`).

## Licence

Lantern PDF is free software under the [MIT licence](LICENSE), all but the folder `text`: the engine that changes text belongs to Lantern PDF SDK and has [terms of its own](text/LICENSE.txt). You may use it and pass it on as a part of this app. The fonts and the parts listed above keep their own licences.

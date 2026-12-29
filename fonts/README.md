# Free fonts

These stand in when text in a PDF is changed, the file lacks a letter, and the font itself is not on the device. Each has the widths of a well-known font, so a line keeps its length. A font is loaded only when a letter is needed from it, and then stays on the device.

| Font | Stands in for | From | Here |
|---|---|---|---|
| Arimo | Arial and Helvetica | [googlefonts/arimo](https://github.com/googlefonts/arimo/tree/4a6255f269916ae7ad3fc2706b0935e7621396b8/fonts/ttf) | trimmed |
| Tinos | Times New Roman | [googlefonts/tinos](https://github.com/googlefonts/tinos/tree/3b4482a99b80ea5fc75f187b1be3120a3f5905b3/fonts/ttf) | trimmed |
| Cousine | Courier New | [googlefonts/cousine](https://github.com/googlefonts/cousine/tree/c0fbdb438443968c884a5c13f5f9bee916a7f89b/fonts/ttf) | trimmed |
| Carlito | Calibri | [google/fonts](https://github.com/google/fonts/tree/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/carlito) | as it was made |
| Caladea | Cambria | [googlefonts/caladea](https://github.com/googlefonts/caladea/tree/336a529cfad3d103d6527752686f8331d13e820a/fonts/ttf) | trimmed |
| Gelasio | Georgia | [googlefonts/Gelasio](https://github.com/googlefonts/Gelasio/tree/9228e69b160d79f33950e026293f6e13ba9780d0/fonts/ttf) | trimmed |

Trimmed: every letter is there, with its shape, its width and its room beside others. Fine tuning for old screens and other forms of letters were taken out. Carlito keeps its name for the font as it was made, so nothing was taken out of it.

All six are under the SIL Open Font License 1.1. The owners and the licence are in `public/fonts.txt`, which goes into every app.

`node scripts/fonts.mjs` makes this folder, `src/ui/free.ts` and `public/fonts.txt` anew. It fetches these very versions and stops if a file is any different.

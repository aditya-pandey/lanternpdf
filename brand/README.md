# Lantern PDF logo

Start with `guide.pdf`: one page on which file to use, colours, space and sizes. `board.png` shows the logo in use. `DESIGN.md` says how the app uses all of it.

| Folder | What is in it |
|---|---|
| `logo/svg` | The logo for screens, sharp at any size |
| `logo/png` | The same as pictures, 2000 px on the longer side, see-through background |
| `logo/print` | The same as PDF for printers |
| `icons` | App and browser icons, see below |
| `social` | Profile picture, and what people see of a shared link: 1200 x 630 for the website, 1280 x 640 for GitHub |
| `source` | The drawings as code |

## File names

`lantern-pdf-` + arrangement + version.

| Arrangement | Versions |
|---|---|
| `horizontal`, picture beside the name | `color`, `color-on-dark`, `color-on-violet`, `black`, `white`, `violet` |
| `horizontal-small`, for page headers | `color`, `color-on-dark` |
| `stacked`, picture above the name | `color`, `color-on-dark`, `color-on-violet`, `black`, `white`, `violet` |
| `symbol`, the picture alone | `color` for any ground, `color-on-violet` for violet only, `black`, `white`, `violet` |
| `wordmark`, the name alone | `color`, `color-on-dark` for dark and violet, `black`, `white`, `violet` |

## Icons

| Folder | Where it goes |
|---|---|
| `icons/web` | The top folder of the website |
| `icons/mac/icon.icns` | The Mac app |
| `icons/windows/icon.ico` | The Windows app |
| `icons/desktop` | Single pictures that Tauri asks for beside the Mac and Windows files. Also for Linux |
| `icons/android/res` | The `res` folder of the Android app: front, back and one-colour drawing |
| `icons/android/play-store-512.png` | The listing in the Play Store |
| `icons/ios/icon-1024.png` | The iPhone app and its App Store listing |
| `icons/source` | The drawings behind them, with separate ones for 16, 24 and 32 px |

For the browser tab, put this in the page:

```html
<link rel="icon" href="/favicon.ico" sizes="16x16 24x24 32x32 48x48">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/app.webmanifest">
<meta name="theme-color" content="#5B17F2">
```

If the site lives in a subfolder, as on `name.github.io/project/`, leave out the `/` before each file name. `app.webmanifest` lets people install the web app. It is a small text file of your own that contains at least:

```json
{
  "name": "Lantern PDF",
  "start_url": ".",
  "display": "standalone",
  "theme_color": "#5B17F2",
  "background_color": "#FFFFFF",
  "icons": [
    { "src": "icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "icon-512.png", "sizes": "512x512", "type": "image/png" },
    { "src": "icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ]
}
```

## Drawing everything again

Change `source/shapes.py`, then run these from this folder. They need Python 3, Node, Google Chrome and a folder where `playwright-core` is installed. In this project that is `..`, after `npm install`. Only a Mac can pack the Mac icon.

```bash
python3 -B source/build.py
node source/export.mjs <folder with playwright-core>
node source/pages.mjs <folder with playwright-core>
```

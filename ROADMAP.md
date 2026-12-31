# Every feature others charge for, free

Researched on 2026-12-25 from pricing pages, licence files and source code. Nothing below "Now" is built. Package facts were read; quality claims mostly were not tested here.

**Done means:** works in the web app with no account, limit, upload or mark on the output, and is checked with real files.
**Every heavy part loads on first use, from our own host, and is then kept for offline.** The first load stays under 150 KB.

## Now
| Feature | Who charges | Verdict |
|---|---|---|
| Reading: search, contents, copy, links, dark pages, back to where you stopped, locked files with their password | Not researched | Built. Scans have no words to search or copy until OCR. No highlights, notes, printing or two pages side by side yet |
| Edit text in place, in its own font | Adobe Pro, PDF Expert, Foxit | Built. A longer text stays on its line. No new text on an empty place yet, and no scripts whose letters join |
| New PDF from some pages, pressed or typed as numbers; crop photos and scans | Not researched | Built. The crop really leaves out what is outside the frame |
| Remove watermarks | Not researched | Built. Not where it is part of a scanned picture |
| Scanning: photos of paper become flat, evenly lit pages, in colour, grey or black and white | Not researched | Built. On Android it uses the phone's camera app. HEIC only where the browser reads it, which the Mac app and the Android app do. No live camera view, no curved pages, and no words to search until OCR |
| Target size (200 KB, 2 MB, custom) | Smallpdf, PDF Expert, Foxit | Built. Only pictures get softer. Text, drawings, stencils, pictures that are partly hidden by a mask and inline pictures stay as they are. Black and white scans hardly get smaller yet |
| Black-out | Adobe Pro, PDF Expert, Foxit, Nitro | Built. The page becomes a picture, and so does any page that shares what is under the box or a font that tells of it |
| Hidden-data removal | PDFelement | Built |
| Offline use, no limits | iLovePDF, Sejda | Built as the Mac app, with "Open with" and drag-in, and as the Android app, with "Open with", Share and the camera. The web app may need a connection to load |

## Then: most useful first
The paid features that people use most, without novelty. The order is a judgement. Builds for Windows and Linux are planned too, and are separate from this list.

### 1. Convert and edit
| Feature | How | Limits to state in the app |
|---|---|---|
| PDF to Word | `pdf-to-docx-browser` | Approximate layout |
| Tables to Excel and CSV | own detector, `hucre` | Borderless tables need help by hand |
| Scans to real text (OCR): English, Hindi and more | `tesseract.js` 7, pin core 7.0.0; about 1.2 MB plus 1 to 2 MB a language | No handwriting; Hindi weaker; slow on phones |
| Add text, re-wrap paragraphs, change pictures | our text engine | After text editing in place, which is built |
| Word, PowerPoint and Excel to PDF | `ooxml-pages`, `documonster`, open fonts | Close, not identical |

### 2. Sign, protect, finish
| Feature | How | Limits to state in the app |
|---|---|---|
| Signature, highlights, notes, shapes | `signature_pad`, `perfect-freehand`, PDFium | A picture of a signature is not a digital signature |
| Fill forms, flatten | PDFium | Dynamic XFA forms do not work |
| Password lock and unlock | see "Prove first" | "No printing" is only a request |
| Crop for PDF pages (photos and scans have it), page numbers, watermark, headers, Bates numbers | one stamping tool, pdf-lib | A plain crop only hides; offer to remove what is outside |

### 3. Power tools
| Feature | How | Limits to state in the app |
|---|---|---|
| Batch jobs and saved recipes | own code | Stops if the tab closes |
| Redaction that keeps text, search and redact | PDFium, `re2js`, `libphonenumber-js` | If the proof fails, the page becomes a picture |
| Selectable text on the pages beside a black-out | write a new font for them, with new numbers and only their own letters | Today most pages of a short letter become pictures, because their font lists letters that were covered |
| Compare two PDFs | `diff`, `pixelmatch` | Moved paragraphs confuse it |
| Bookmarks and forms kept on merge, split by bookmark | PDFium, pdf-lib | |
| PDF to pictures, pull out original pictures, plain text | PDFium, `fflate` | No WebP in Safari |
| The same clean-up for scans that are already PDFs | own code (`clean.ts`, `fax.ts`) | Destroys colour in black and white, so never automatic |

### 4. Only if someone asks
Create form fields · sign with your own certificate file and check signatures · PDF/A, marked "not certified" · accessibility check · HTML and Markdown to PDF · add text in Arabic and other complex scripts · measure, pages per sheet, read aloud, repair · JBIG2 and layered scans

## Not wanted
These are novelty. Do not add them or suggest them.
- AI chat, summaries, rewriting and translation
- PDF to PowerPoint, in any form

## Cannot be done honestly offline
| Feature | Nearest honest thing |
|---|---|
| Send for signature, track, remind | Sign here, share the file yourself |
| A signature Acrobat trusts at once; trusted timestamps | Your own certificate file, with an explanation |
| Web address to PDF | A saved page, or the browser's own print |
| Word to PDF identical to Word | Close version, with a preview and a list of differences |
| Certified PDF/A, automatic tagging of any file | A check, and an uncertified file |
| Forgotten passwords, company rights locks | Unlock with the known password |
| Cloud storage, live teamwork | Comments travel inside the PDF |

## Prove first
1. **Passwords.** Both ready-made ways look unsafe. pdf-lib's open issue #189 leaves some strings readable, and PDFium's `EPDF_SetEncryption` was found to make its key from a 32-bit clock value. Before building: confirm both in source, then encrypt in our own last step with the browser's secure random numbers, and test with a second reader that nothing is left in plain text.
2. **Young packages with one author** (`pdf-to-docx-browser`, `ooxml-pages`, `documonster`): keep a copy, pin the version, test on real files.

## Licences
- **Before there are finished downloads:** add a licences screen to the app. PDFium's own licence file leaves out FreeType, Anti-Grain Geometry, OpenJPEG, Little CMS, libjpeg-turbo and zlib, and pdf-lib's password code is Apache-2.0 from PDF.js.
- **Never use:** MuPDF, Ghostscript, `scribe.js-ocr` (AGPL), `satori`, LibreOffice builds (MPL), `libheif-js`, `heic-to`, `@discourse/heic`, `pages-to-pdf`, `vivliostyle-pdf` (LGPL), `@docx-editor.dev/docx-to-pdf`, `@polotno/pdf-import`, `@cloudpdf/server` (paid), `reamkit` (carries LPPL files), `dompdf.js` (undisclosed contents).
- **Pick the permissive side and record it:** `jszip` MIT, `dompurify` Apache-2.0.
- **Not agreed yet:** `lru-cache` inside `@libpdf/core` is BlueOak-1.0.0, permissive but not on our list. Needed only for certificate signing.
- **PDF/A:** use our own CC0 colour profile, not the Hewlett-Packard one inside pdf-lib.

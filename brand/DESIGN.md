# Lantern PDF: the design system

**Idea:** the logo is a paper lantern, and the light in it is a page. Page and fold together hide a D, for दीप (deep), a lamp, and दीप्ति (deepti), its glow. The app is that picture, large enough to work in: a violet night, a page, and yellow where the light falls.

The values are in `src/ui/tokens.css`. Use the names, not a hex value. The exceptions are drawings (the logo, the pages on the home screen) and what lies on paper, because paper is white in every scheme: black-outs, their white outer line, the letters on a page that is dragged, and shadows.

## Three colours, three jobs
| Colour | In the logo | In the app |
|---|---|---|
| Violet `--violet`, `--act` | the tile, the night | What acts: the home screen, the export tile, Done, a chosen size, a lifted page's ring, the focus ring |
| Yellow `--light`, `--land` | the lit paper | Where things land: the drop area, the landing marker, Export and Choose files |
| White `--paper` | the page | Pages, and what lies on the table |

- Yellow only touches violet or ink, never white alone: it is 1.5 to 1 there. Letters on yellow are ink. There are two exceptions. The folded corner of a drawn page is yellow on any ground. And a found word on a page is marked with yellow like with a pen, tinted into the paper; the current one also has a violet ring (`--violet-ring`).
- Orange is the shaded side of the lantern. It belongs to the logo and has no job in the app.
- Red `--pencil` is not in the logo. It marks what is cut or covered, and nothing else.
- The table itself is quiet: a pale violet grey by day, a dark violet by night. People's documents are the brightest thing on it.
- The eight source colours are for telling files apart. They always come with a letter and a notch pattern.

## The name
`Logo.svelte` draws it from the paths in `brand/logo/svg`. "Lantern" has the colour of the text. "PDF" has `--second`: violet by day, yellow at night and on violet. In the headers of the table and the reader it stands beside the small lantern on its tile. On the home screen it stands without the tile.

## Shape
- **Paper is square.** Pages, thumbnails and the drawings on the home screen. A drawn page has the folded corner of the logo's page, and the fold is yellow.
- **What holds things is rounded** like the logo's tile, 22 parts in 100 of its height: `--corner-s` 8, `--corner` 11, `--corner-l` 20.
- **Notches** in the edge are the sign for a source: one to four of them (`Chip.svelte`).
- **15 degrees** (`--tilt`) is the angle of a page that is in the hand: on the home screen and under the pointer while dragging. A page that is lifted but still in its place tilts 2.5 degrees.
- **A shadow means lifted.** Nothing else has one.

## Letters
Bricolage Grotesque for everything, the name included. 700 for the name and the headline of the first screen, 600 for headings and buttons, 400 for the rest. Large sizes are set tight. Numbers are all equally wide.

## Movement
Things move as paper would: up, over, down. On the home screen the lantern unfolds once (under a second), and the whole screen is then lifted off like a page (460 ms). Pages slide in 190 ms. With reduced motion nothing moves or tilts.

## The home screen
A landing page, and a quiet one. The first screen has the lantern, one headline, one sentence and two buttons: **Choose files** in yellow, and **Scan paper** as an outline, because most people come with files. On a phone the lantern hangs above the headline. In a low window it goes, and the words stay.

Below stands what the app can do, each with a small page drawn as what happens to it, a name and one sentence. They explain and are not buttons, as everything starts with files or with paper. A new feature gets a drawing there only when it works.

Once there is something to go on with, a rounded panel of a deeper violet takes the lantern's place: **Back to your pages** in yellow, and the PDFs that were opened last. The lantern then stands small beside the name.

Lantern PDF SDK, the toolkit for programmers, is named twice and nowhere else: **Developers** in the menu above, and a link in the footer. Its address is in `src/core/links.ts`.

In the words people read there are pages and files. "Table" is only a name in the code.

## Icons
`Icon.svelte`: 20 by 20, lines of 2, square ends, one colour. An icon always has its word next to it, except plus and minus, arrows, home, undo, scan and add in the narrow header, and the cross that closes the contents or the search. Where only one of them fits, the word stays, except in the narrow header, where five buttons have to be large enough for a finger.

## High contrast and dark
Violet, yellow and paper are the same by day and by night. The other colours have a night value where they need one. In high contrast the colours come from the system, except paper, what is marked on it, and shadows. There the large lantern has one colour, and the small tile in the headers keeps its own. Text is at least 4.5 to 1 on each ground it is used on, and parts of controls 3 to 1. Measure again after changing a value.

`--ring`, around a chosen black-out, is the same by day and by night (black in high contrast), because paper is always white. Its white outer line is for dark photos. The gap inside it stays clear, so that letters sticking out of a box are seen.

**Dark pages** are the reader's own switch, apart from the system's dark look: some people read at night on a bright system. The class `.night` gives the whole reader the night values. Paper becomes a deep violet grey (`--night-paper`), ink a pale one, colours keep their hue, and photos stay as they are.

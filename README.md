# Embroidery Maker for the bernette Chicago 7

Turns simple SVG / Illustrator / PDF drawings, pictures and existing stitch files (logos, line art) into embroidery files for the bernette Chicago 7.
Runs entirely in the browser, offline. No installation is needed to *use* it.

## Using it

1. Open `EmbroideryMaker.html` in Chrome or Edge (double-click). No installation, no internet needed.
2. Start a design: **File → Open…** (or drop a file on the window; one command opens every supported type), or draw with the toolbox on the left.
3. Choose the hoop in the toolbar (40 × 40, 100 × 100 or 110 × 170 mm; remembered) and check the hoop view. Drag an object to move it, mouse wheel to zoom, right-drag / Shift-drag to pan.
4. Select objects in the list (or click them) and adjust stitch type, density, angle, colour, position and size.
   Objects are stitched from the top of the list down.
5. Press ▶ (or Space) to preview the stitching.
6. **File → Save to USB…** writes `NAME.EXP`, `NAME.inf` and `NAME.bmp` into the `EmbF5` folder
   (pick the USB stick or its `EmbF5` folder). Or **Download ZIP** and copy the contents of `EmbF5` yourself.
   **Save project…** writes an editable `.embproj` file (not for the machine). The app asks before an edited design
   that was not saved as a project is thrown away (opening another file, closing the tab).

### Menus (Creator style)
| Menu | Contents |
|---|---|
| File | New, Open (all file types), Save project, Insert file, Save to USB, Download ZIP |
| Edit | Undo / Redo (60 steps), Duplicate, Delete, Select all, Edit text |
| View | Fit hoop, Zoom, Grid, Show jumps |
| Insert | Rectangle, Ellipse, Polygon / star, Line / free shape, Text, File (drawing, picture, stitches) |
| Design | **Merge same colours**, Merge similar colours, Stitch settings for all objects, set stitch type, Centre, Fit to hoop |
| Arrange | Mirror, Rotate (90° / any angle), stitch order (first / earlier / later / last) |
| Help | Quick guide, Shortcuts, About |

Shortcuts: Ctrl+O/S/E/Z/Y/D/A/N, Delete, arrows (Shift = 5 mm), V R E P L T for the tools, F fit view, Space play.

### Tools
* **Rectangle / Ellipse / Polygon (star)**: drag in the hoop (hold Ctrl for a square / circle). The colour and
  Fill / Outline / Satin selectors at the bottom of the toolbox decide how new shapes are stitched.
* **Line / free shape**: click points; double-click or Enter ends an open line (running stitch);
  click on the first point to close a filled shape; Esc cancels.
* **Text**: click in the hoop. Fonts: Roboto Slab, Roboto, Oswald, Playfair Display, Pacifico, Lobster
  (all bundled, SIL OFL), including Hungarian letters (á é í ó ö ő ú ü ű). Several lines, alignment, letter and line
  spacing, arch / smile curve, outline-only, and **your own fonts** (see below). Text stays editable (select it, Edit → Edit text… or Enter).
  Letters smaller than ~6 mm do not fill neatly; use a larger height, a bold font or "Outline only".

### Your own fonts
*Insert → Load font file…* (or the button in the text dialog) adds any `.ttf`, `.otf` or `.woff` file from your PC
(not `.woff2`). Loaded fonts are stored permanently in the browser (IndexedDB) and appear in the font list from then on.
*Insert → Loaded fonts…* lists and removes them. A project file (`.embproj`) carries the fonts its text uses, so it
opens correctly on any PC. The text dialog warns when a font has no glyph for a letter you typed (a font without
Hungarian ő/ű, for example). Browser storage can be wiped by clearing site data, so keep the font files too.
Check the font's licence: embroidering text with a font is normally fine, but do not redistribute fonts you do not own.

### Outline around fills
Every fill gets an outline stitched after the fill, for a crisp edge and contrast on the fabric (holes get one too).
Select a fill and use **Outline around fill** in the properties: running stitch or narrow satin (0.6–3 mm), same thread
or its own colour (a different colour adds thread changes). *Design → Stitch settings* switches it for all fills at once.

### Satin taper

Open satin columns can change width along the line: tick *Different width at the end* (start and end width) or *Pointed at both ends* (leaf / petal strokes). Closed satin shapes keep a constant width.

### Merging colours
*Design → Merge same colours* reorders the objects so each thread colour is stitched once (fewer thread changes).
Two objects whose areas overlap are never swapped, so the layering stays as designed. If same-coloured objects are
separated by an overlapping object of another colour, they cannot be merged and the message says so.
*Merge similar colours* first unifies near-identical shades (tolerance slider), then merges.

### Supported files (File → Open…)

| Type | What happens |
|---|---|
| `.svg` | Vector drawing → shapes (see below) |
| `.ai`, `.pdf` | First page, vector paths with fills / strokes (RGB, CMYK, Gray, ICC, spot colours); page rotation is applied and hidden layers are skipped. Illustrator files need "Create PDF Compatible File" (default). Text is skipped: use Type → Create Outlines. Pictures, gradients (flat colour) and clipping masks are not supported. Encrypted files are refused. |
| `.dst`, `.exp` | Existing embroidery files, opened as **stitch-level** designs: one running-stitch object per colour block, every needle drop kept as is (thread-trim commands are dropped: the app's EXP files have none). They are **not resized** when too large for the hoop: shrinking packs the stitches closer. You can move, scale, rotate, mirror, recolour, delete, reorder and *Arrange → Break apart*, but not re-edit the shapes (stitch types, density, … are not recoverable from a stitch file). |
| `.embproj` | Your own project: fully editable. *Insert file* adds its objects to the current design. |
| `.png .jpg .webp .gif .bmp` | Trace image dialog |

`.emb` (Bernina) is not supported; DST export is not built (the machine uses EXP).

### Look: dark / light, fabric colour

The 🌙 / ☀ button next to the language selector switches the theme (remembered; the first start follows your system). **Fabric** in the toolbar sets the colour of the embroidery area, so you can preview threads on your real fabric. It is only a preview, it never goes into the machine files, and it is saved in projects.

### What the SVG import understands
Paths, rect, circle, ellipse, line, polyline, polygon; groups and transforms; colours from
attributes, `style` and CSS classes; mm/in/px units; `fill-rule` (non-zero and even-odd). Closed shapes with a fill become
**fill** objects. Strokes become **running stitch** (thin) or **satin** (≥ 0.8 mm wide).
Not supported: text in the SVG (convert to paths, or use the Text tool), embedded images, `<use>`. Gradients use their first colour.
CorelDRAW: export as SVG (File → Export).

### Pictures (Trace image)

**File → Open…** with a PNG / JPG / WEBP / GIF (or drop it onto the window) turns a logo or a drawing into stitches. Everything runs offline in the page, no library needed.

1. The colours are reduced to the number you choose (anti-aliasing and JPEG noise are cleaned up, the background is detected from the border and ignored).
2. **Areas and lines (automatic):** big shapes become filled areas (with an outline), thin strokes become single *centre lines* stitched as running stitch or narrow satin. "Lines thinner than" decides where the border is; "Smallest detail" drops specks and closes gaps too narrow to stitch.
3. Colours reach slightly under the next one (*Overlap*), so no fabric shows through between them, and same-colour objects are put together to save thread changes where the layering allows it.
4. The dialog shows the original next to the live result, with stitch count, jumps and size.

Works best with flat colours or ink drawings. Photos with gradients will not give a good result. For pen / pencil drawings choose 1 colour; for logos the number of colours you see.

### Language

The language selector (🌐, top right) switches the whole interface between **Magyar, English and Deutsch**. The choice is remembered; the first time the language follows the browser. All texts live in `src/i18n-dict.ts` (English text = key). `npm test` fails if a new string has no Hungarian or German translation, so add both when you add a label.

## The Chicago 7 file format (verified on the machine)

* `NAME.EXP` – no header, 0.1 mm units. Stitch = `dx dy` (signed bytes, **+y = up**),
  jump = `80 04 dx dy`, colour change = `80 01 00 00`. Moves are limited to ±127 units, longer ones are split.
  The machine receives no trim commands, so jumps leave threads to cut by hand. The app adds tie-in/tie-off stitches.
* `NAME.inf` (big-endian) – `u32 1, u32 8, u32 (size-8), u32 threadCount`, then per thread
  `u16 recordLength, u16 index(1..), R, G, B, 0x00, paletteByte, "Default\0", "Colour name\0"`.
  Thread count must equal colour changes + 1. The palette byte is not needed (0 works).
* `NAME.bmp` – 100 × 100, 8 bit, standard Windows palette. Optional for the machine; written anyway.
* Everything goes in the `EmbF5` folder of the USB stick.
* Hoop sizes offered: 40 × 40, 100 × 100 and 110 × 170 mm.

## Development (Windows)

1. Install **Node.js LTS** from nodejs.org and **VS Code** (with the ESLint and Prettier extensions if you like).
2. Open this folder in VS Code, then in the terminal (Ctrl+`):

```
npm install
npm run dev      # live development server, http://localhost:5173
npm test         # unit tests (stitch engine + file writers)
npm run build    # produces dist/index.html, the single offline file
```

### Layout

```
src/core/      stitch engine, no browser code, fully unit-tested
  fill.ts        tatami fill (rows, staggered penetrations, hole-safe chains)
  satin.ts       satin columns, running stitch, centre-run underlay
  sequence.ts    objects -> machine commands (colour changes, jumps, lock stitches)
  export.ts      EXP / INF / BMP writers, ZIP packer
  ops.ts         duplicate / mirror / rotate, colour merging (overlap-safe), object boxes
  shapes.ts      rectangle, ellipse, polygon, star outlines
src/text/      layout.ts (opentype.js text -> outlines, bend), fonts.ts (bundled woff fonts)
src/import/*.ts     DST/EXP stitch readers, PDF/AI reader and converter
src/svg/import.ts   SVG -> millimetre paths (uses the browser's own SVG geometry)
src/ui/        stage.ts (hoop view, tools), panels.ts, menu.ts, dialog.ts, actions.ts (all commands)
src/state.ts   shared state, undo/redo, project files; main.ts wiring, style.css
tests/         vitest unit tests
tools/orientation.py   checks the EXP y direction against Bernina's own thumbnails
samples/sample.svg
```

## Known limitations / ideas for later
* Inside one filled shape the app never jumps (no loose threads across holes): it travels with short stitches
  through the solid area (shortest interior path, kept away from the edge) and only uses the outline as a last resort. Jumps remain between separate pieces, e.g. between letters or
  objects, where the machine does not cut: trim those threads by hand.
* Text and shapes are filled or outlined only (no satin text, no per-letter colours).
* No manual point-by-point digitizing of stitches, no appliqué. DST / EXP files cannot be turned back into editable shapes.
* Satin columns wider than 7 mm are not reliable on the machine.

## Licence

MIT, see `LICENSE`. Provided as is, without any warranty or liability. Third-party components: `THIRD-PARTY.md`.

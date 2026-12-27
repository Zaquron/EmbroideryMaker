import { machineFiles, makeZip, sanitizeName } from '../core/export';
import { bbox } from '../core/geometry';
import {
  clone, countColorChanges, duplicateObject, breakApart, mergeColorOrder, mergeSimilarColors, mirror, nextId, objectBoxMm,
  recentreSource, rotateObjects, setObjectBox, toSource, translateObjects,
} from '../core/ops';
import { ellipsePath, polygonPath, rectPath } from '../core/shapes';
import { defaultParams, HOOP, setHoop } from '../core/types';
import type { EmbObject, Path, StitchType, TextSpec } from '../core/types';
import { importSvg } from '../svg/import';
import type { ImportResult } from '../svg/import';
import { openTraceDialog } from './trace';
import { AiError, importAi } from '../import/ai';
import { readDst, readExp, stitchesToObjects } from '../import/stitchfiles';
import type { DecodedStitches } from '../import/stitchfiles';
import { defaultTextSpec, layoutText, missingGlyphs } from '../text/layout';
import { addUserFont, FONT_LIST, getFont, hasBold, removeUserFont, userFontList } from '../text/fonts';
import { forgetFont, persistFont } from '../text/userfonts';
import {
  canRedo, canUndo, checkpoint, clearHistory, emit, loadDesign, loadProject, recomputeNow, redo, refreshBase,
  serializeProject, state, undo, readProject,
} from '../state';
import { closeDialog, showDialog, showInfo } from './dialog';
import { t } from '../i18n';

export function flash(text: string): void {
  state.messages = [text];
  emit('stitches');
}

/** After any change of the geometry: keep the artwork centred on its own origin and refresh sizes. */
export function commit(): void {
  recentreSource(state.design);
  refreshBase();
  emit('structure');
  recomputeNow();
}

export function selectObject(id: number | null): void {
  state.selectedId = id;
  state.selectAll = false;
  emit('structure');
}

const selObj = (): EmbObject | undefined => state.design.objects.find((o) => o.id === state.selectedId);
const hasObjects = (): boolean => state.design.objects.length > 0;

// ------------------------------------------------------------ files
export function newDesign(): void {
  if (hasObjects() && !confirm(t('Start a new design? Unsaved changes are lost.'))) return;
  clearHistory();
  state.design = { objects: [], scale: 1, offset: { x: 0, y: 0 } };
  state.baseW = 0;
  state.baseH = 0;
  state.selectedId = null;
  state.selectAll = false;
  state.name = 'DESIGN1';
  state.messages = [];
  state.playing = false;
  state.dirty = false;
  emit('structure');
  recomputeNow();
  emit('fitview');
}

export function loadImportResult(res: ImportResult, name: string): void {
  loadDesign(res.objects, res.scale, res.width, res.height, sanitizeName(name.replace(/\.[^.]+$/, '')), res.warnings);
  emit('fitview');
}

export function loadSvgText(text: string, fileName: string): void {
  try {
    loadImportResult(importSvg(text), fileName);
  } catch (e) {
    flash(e instanceof Error ? e.message : String(e));
  }
}

/** Add imported objects (SVG or traced picture) to the current design. */
export function insertImportResult(res: ImportResult): void {
  if (!hasObjects()) return loadImportResult(res, state.name);
  checkpoint();
  const k = res.scale / state.design.scale;
  let id = nextId(state.design);
  for (const o of res.objects) {
    o.id = id++;
    for (const p of o.paths) for (const q of p.pts) {
      q.x = q.x * k - state.design.offset.x / state.design.scale;
      q.y = q.y * k - state.design.offset.y / state.design.scale;
    }
    state.design.objects.push(o);
  }
  state.selectedId = res.objects[0]?.id ?? state.selectedId;
  state.messages = res.warnings;
  commit();
}

/** Add the objects of an SVG to the current design (Insert → SVG drawing). */
export function insertSvgText(text: string): void {
  try {
    insertImportResult(importSvg(text));
  } catch (e) {
    flash(e instanceof Error ? e.message : String(e));
  }
}

/** Open the "Trace image" dialog for a picture file (PNG, JPG, WEBP, GIF, BMP). */
export function openImageFile(f: File, insert = false): void {
  // "Insert" already says where the picture goes, so the dialog does not offer to replace the design
  void openTraceDialog(f, !insert && hasObjects(), ({ result, replace }) => {
    if (replace && !insert) loadImportResult(result, f.name);
    else insertImportResult(result);
    state.dirty = true; // a traced picture exists only here until it is saved as a project
  });
}
export const isImageFile = (f: File): boolean => /^image\/(?!svg)/.test(f.type) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name);

function pickFile(accept: string, cb: (f: File) => void): void {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = accept;
  inp.addEventListener('change', () => {
    const f = inp.files?.[0];
    if (f) cb(f);
  });
  inp.click();
}

export const OPEN_ACCEPT = '.svg,.ai,.pdf,.dst,.exp,.embproj,.png,.jpg,.jpeg,.webp,.gif,.bmp,image/*';
const ext = (f: File): string => (/\.([^.]+)$/.exec(f.name)?.[1] ?? '').toLowerCase();

function stitchResult(dec: DecodedStitches): ImportResult {
  const r = stitchesToObjects(dec);
  if (!r.objects.length) throw new Error(t('No stitches were found in this file.'));
  const warnings = [
    t('{0}: {1} stitches, {2} colours. Stitch files keep every needle drop, so shapes cannot be re-edited (move, scale, recolour, delete and break apart work).', dec.format, r.stitches, r.colorBlocks),
  ];
  // never resize machine stitches on our own: shrinking packs them closer, which can jam thread or break needles
  if (r.width > HOOP.width || r.height > HOOP.height) {
    warnings.push(t('The design is {0} × {1} mm and does not fit this hoop. It was not resized. Try rotating it or a larger hoop; shrinking stitches makes them denser.', r.width.toFixed(0), r.height.toFixed(0)));
  }
  return { objects: r.objects, width: r.width, height: r.height, scale: 1, warnings };
}

/** A saved project as something that can be added to the current design (positions relative to the hoop centre, mm). */
function projectResult(text: string): ImportResult {
  const { design } = readProject(text);
  const objects = clone(design.objects);
  for (const o of objects) for (const p of o.paths) for (const q of p.pts) {
    q.x = q.x * design.scale + design.offset.x;
    q.y = q.y * design.scale + design.offset.y;
  }
  return { objects, width: 0, height: 0, scale: 1, warnings: [] };
}

function aiErrorMessage(e: unknown): string {
  if (e instanceof AiError) {
    if (e.code === 'encrypted') return t('This file is password protected and cannot be read.');
    if (e.code === 'nopdf') return t('This file has no PDF content. In Illustrator use "Create PDF Compatible File" when saving, or export as SVG.');
    if (e.code === 'empty') return t('No vector shapes were found on the first page.');
  }
  return t('The file could not be read: {0}', e instanceof Error ? e.message : String(e));
}

/** Read any supported file into an import result (null for files handled elsewhere). */
async function readAny(f: File): Promise<ImportResult | null> {
  const e = ext(f);
  if (e === 'svg') return importSvg(await f.text());
  if (e === 'ai' || e === 'pdf') {
    try {
      return await importAi(new Uint8Array(await f.arrayBuffer()));
    } catch (err) {
      throw new Error(aiErrorMessage(err));
    }
  }
  if (e === 'dst') return stitchResult(readDst(new Uint8Array(await f.arrayBuffer())));
  if (e === 'exp') return stitchResult(readExp(new Uint8Array(await f.arrayBuffer())));
  return null;
}

/** The one entry point for every supported file type: File → Open, the toolbar, Ctrl+O and drag & drop. */
export async function openFile(f: File, insert = false): Promise<void> {
  try {
    const project = ext(f) === 'embproj' || ext(f) === 'json';
    if (project && insert && hasObjects()) return insertImportResult(projectResult(await f.text()));
    // pictures ask "add or replace" in their own dialog
    if (!insert && !isImageFile(f) && state.dirty && hasObjects() && !confirm(t('Open another file? Unsaved changes are lost.'))) return;
    if (project) {
      loadProject(await f.text());
      emit('fitview');
      return;
    }
    if (isImageFile(f)) {
      if (insert) openImageFile(f, true);
      else openImageFile(f);
      return;
    }
    const res = await readAny(f);
    if (!res) return flash(t('This file type is not supported: {0}', f.name));
    if (insert) insertImportResult(res);
    else loadImportResult(res, f.name);
  } catch (e) {
    flash(e instanceof Error ? e.message : String(e));
  }
}

export const openAny = (): void => pickFile(OPEN_ACCEPT, (f) => void openFile(f));
export const insertAny = (): void => pickFile(OPEN_ACCEPT, (f) => void openFile(f, true));

function download(name: string, data: BlobPart, type: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function saveProject(): void {
  if (!hasObjects()) return alert(t('There is nothing to save yet.'));
  download(`${sanitizeName(state.name)}.embproj`, serializeProject(), 'application/json');
  state.dirty = false;
  flash(t('Project saved (editable file, not for the machine).'));
}

function outsideHoop(): boolean {
  const b = state.result.bbox;
  return !!b && (b.x0 < -HOOP.width / 2 || b.x1 > HOOP.width / 2 || b.y0 < -HOOP.height / 2 || b.y1 > HOOP.height / 2);
}

function exportable(): boolean {
  if (!state.result.stitchCount) {
    alert(t('There are no stitches to export.'));
    return false;
  }
  if (outsideHoop()) return confirm(t('The design is larger than the {0} × {1} mm hoop or sticks out of it. Export anyway?', HOOP.width, HOOP.height));
  return true;
}

export function exportZip(): void {
  if (!exportable()) return;
  const files = machineFiles(state.result, state.name).map((f) => ({ ...f, name: `EmbF5/${f.name}` }));
  download(`${sanitizeName(state.name)}-EmbF5.zip`, makeZip(files) as BlobPart, 'application/zip');
  flash(t('ZIP downloaded. Unzip it and copy the EmbF5 folder contents to the USB stick.'));
}

export async function exportUsb(): Promise<void> {
  if (!exportable()) return;
  const w = window as unknown as { showDirectoryPicker?: (o: object) => Promise<any> };
  if (!w.showDirectoryPicker) {
    alert(t('This browser cannot write to folders directly. Use Chrome or Edge, or use "Download ZIP".'));
    return;
  }
  try {
    const dir = await w.showDirectoryPicker({ mode: 'readwrite' });
    const target = dir.name === 'EmbF5' ? dir : await dir.getDirectoryHandle('EmbF5', { create: true });
    for (const f of machineFiles(state.result, state.name)) {
      const fh = await target.getFileHandle(f.name, { create: true });
      const out = await fh.createWritable();
      await out.write(f.data);
      await out.close();
    }
    flash(t('Saved {0}.EXP / .inf / .bmp to {1}.', sanitizeName(state.name), dir.name === 'EmbF5' ? 'EmbF5' : dir.name + '/EmbF5'));
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return;
    alert(t('Could not write the files: {0}', e instanceof Error ? e.message : String(e)) + '\n\n' + t('If the browser refuses the whole USB drive, pick the EmbF5 folder on the stick instead, or use "Download ZIP".'));
  }
}

export function setHoopSize(width: number, height: number): void {
  setHoop(width, height);
  try {
    localStorage.setItem('hoop', `${width}x${height}`);
  } catch {
    /* storage may be unavailable */
  }
  emit('fitview');
  emit('stitches');
}

// ------------------------------------------------------------ edit
export { undo, redo, canUndo, canRedo };

export function deleteSelected(): void {
  if (state.selectAll) {
    if (!hasObjects() || !confirm(t('Delete all objects?'))) return;
    checkpoint();
    state.design.objects = [];
    state.selectedId = null;
    state.selectAll = false;
    return commit();
  }
  const objs = state.design.objects;
  const i = objs.findIndex((o) => o.id === state.selectedId);
  if (i < 0) return;
  checkpoint();
  objs.splice(i, 1);
  state.selectedId = objs[Math.min(i, objs.length - 1)]?.id ?? null;
  commit();
}

export function duplicateSelected(): void {
  const o = selObj();
  if (!o) return;
  checkpoint();
  const c = duplicateObject(state.design, o.id, 4, 4);
  if (c) state.selectedId = c.id;
  commit();
}

export function breakApartSelected(): void {
  const o = selObj();
  if (!o || o.paths.length < 2) return;
  checkpoint();
  const parts = breakApart(state.design, o.id);
  if (!parts.length) return flash(t('This object is a single piece.'));
  state.selectedId = parts[0].id;
  commit();
  flash(t('Split into {0} separate pieces.', parts.length));
}

export function selectAllObjects(): void {
  if (!hasObjects()) return;
  state.selectAll = true;
  emit('structure');
}

export function moveInOrder(where: 'up' | 'down' | 'front' | 'back'): void {
  const objs = state.design.objects;
  const i = objs.findIndex((o) => o.id === state.selectedId);
  if (i < 0) return;
  const j = where === 'up' ? i - 1 : where === 'down' ? i + 1 : where === 'back' ? objs.length - 1 : 0;
  // "up" = stitched earlier. front/back are named after the stitching order: first = bottom layer.
  const target = where === 'front' ? 0 : where === 'back' ? objs.length - 1 : j;
  if (target < 0 || target >= objs.length || target === i) return;
  checkpoint();
  const [o] = objs.splice(i, 1);
  objs.splice(target, 0, o);
  emit('structure');
  recomputeNow();
}

function targets(): number[] | undefined {
  return state.selectAll || !selObj() ? undefined : [state.selectedId!];
}

export function mirrorSel(axis: 'h' | 'v'): void {
  if (!hasObjects()) return;
  checkpoint();
  mirror(state.design, axis, targets());
  commit();
}

export function rotateSel(deg: number): void {
  if (!hasObjects()) return;
  checkpoint();
  rotateObjects(state.design, deg, targets());
  commit();
}

export function rotateDialog(): void {
  if (!hasObjects()) return;
  showDialog({
    title: 'Rotate',
    fields: [{ key: 'deg', label: 'Angle (° clockwise)', type: 'number', value: 15, min: -360, max: 360, step: 1 }],
    onOk: (v) => rotateSel(Number(v.deg)),
  });
}

export function setSelectedType(t: StitchType): void {
  const o = selObj();
  if (!o || o.params.exact) return;
  checkpoint();
  const keep = o.params.satinWidth;
  const rule = o.params.fillRule;
  o.params = { ...defaultParams(t), satinWidth: keep, fillRule: rule };
  o.type = t;
  emit('structure');
  recomputeNow();
}

export function setScale(s: number): void {
  const f = s / state.design.scale;
  for (const o of state.design.objects) {
    if (o.text) {
      o.text.height *= f;
      o.text.letterSpacing *= f;
    }
  }
  state.design.scale = s;
}

export function centreDesign(): void {
  if (!hasObjects()) return;
  checkpoint();
  state.design.offset = { x: 0, y: 0 };
  commit();
}

export function fitDesign(): void {
  if (!hasObjects()) return;
  checkpoint();
  recentreSource(state.design);
  refreshBase();
  setScale(Math.min((HOOP.width - 10) / state.baseW, (HOOP.height - 10) / state.baseH));
  state.design.offset = { x: 0, y: 0 };
  commit();
}

export function nudge(dx: number, dy: number): void {
  if (!hasObjects()) return;
  checkpoint('nudge');
  if (targets()) translateObjects(state.design, targets()!, dx, dy);
  else {
    state.design.offset.x += dx;
    state.design.offset.y += dy;
  }
  recomputeNow();
  emit('structure');
}

export function setSelectedBox(box: { x0: number; y0: number; x1: number; y1: number }): void {
  const o = selObj();
  if (!o) return;
  checkpoint('box' + o.id);
  setObjectBox(state.design, o.id, box);
  refreshBase();
  recomputeNow();
}
export const selectedBox = (): ReturnType<typeof objectBoxMm> => (state.selectedId === null ? null : objectBoxMm(state.design, state.selectedId));

// ------------------------------------------------------------ colours
export function mergeColours(): void {
  if (!hasObjects()) return;
  const before = countColorChanges(state.design.objects);
  checkpoint();
  const saved = mergeColorOrder(state.design);
  emit('structure');
  recomputeNow();
  flash(
    saved > 0
      ? t('Colour merge: {0} thread change(s) saved ({1} → {2}). Objects that overlap kept their order.', saved, before, before - saved)
      : t('Nothing to merge: objects of the same colour overlap other colours in between, or are already together.'),
  );
}

export function mergeSimilarDialog(): void {
  if (!hasObjects()) return;
  showDialog({
    title: 'Merge similar colours',
    fields: [
      { key: 'tol', label: 'Tolerance', type: 'range', value: 40, min: 5, max: 120, step: 5 },
      { key: 'info', label: '', type: 'note', value: 'Colours closer than this are unified (the most frequent one wins). 0 = identical only.' },
    ],
    okText: 'Merge',
    onOk: (v) => {
      checkpoint();
      const n = mergeSimilarColors(state.design, Number(v.tol));
      const saved = mergeColorOrder(state.design);
      emit('structure');
      recomputeNow();
      flash(n || saved ? t('{0} object(s) recoloured, {1} thread change(s) saved. Now {2} thread colour(s).', n, saved, state.result.threads.length) : t('No similar colours found.'));
    },
  });
}

export function stitchSettingsDialog(): void {
  if (!hasObjects()) return;
  const f = state.design.objects.find((o) => o.type === 'fill')?.params ?? defaultParams('fill');
  showDialog({
    title: 'Stitch settings for all fill & satin objects',
    fields: [
      { key: 'density', label: 'Row spacing (mm)', type: 'number', value: f.density, min: 0.2, max: 1.5, step: 0.05 },
      { key: 'stitchLength', label: 'Fill stitch length (mm)', type: 'number', value: f.stitchLength, min: 1, max: 6, step: 0.1 },
      { key: 'pullComp', label: 'Pull compensation (mm)', type: 'number', value: f.pullComp, min: 0, max: 1, step: 0.05 },
      { key: 'underlay', label: 'Underlay', type: 'check', value: f.underlay },
      { key: 'outline', label: 'Outline around fills', type: 'check', value: f.outline !== false },
    ],
    okText: 'Apply to all',
    onOk: (v) => {
      checkpoint();
      for (const o of state.design.objects) {
        if (o.type === 'run') continue;
        o.params.density = Number(v.density);
        o.params.pullComp = Number(v.pullComp);
        o.params.underlay = Boolean(v.underlay);
        if (o.type === 'fill') o.params.outline = Boolean(v.outline);
        if (o.type === 'fill') o.params.stitchLength = Number(v.stitchLength);
      }
      emit('structure');
      recomputeNow();
    },
  });
}

// ------------------------------------------------------------ drawing
function addObject(name: string, paths: Path[], type: StitchType, color: string, mm: boolean): EmbObject {
  const d = state.design;
  const src = mm
    ? paths.map((p) => ({ closed: p.closed, pts: p.pts.map((q) => toSource(d, q.x, q.y)) }))
    : paths;
  const o: EmbObject = { id: nextId(d), name, color, type, paths: src, params: defaultParams(type), enabled: true };
  if (type === 'fill') o.params.fillRule = 'nonzero';
  d.objects.push(o);
  state.selectedId = o.id;
  state.selectAll = false;
  return o;
}

/** Closed shapes become a fill, or an outline when the draw type is satin/run. */
function shapeType(closed: boolean): StitchType {
  return closed ? state.draw.type : state.draw.type === 'fill' ? 'run' : state.draw.type;
}

export function addShape(kind: 'rect' | 'ellipse' | 'polygon', x0: number, y0: number, x1: number, y1: number): void {
  const a = Math.min(x0, x1), b = Math.min(y0, y1), c = Math.max(x0, x1), d = Math.max(y0, y1);
  if (c - a < 1 || d - b < 1) return;
  checkpoint();
  const path =
    kind === 'rect' ? rectPath(a, b, c, d)
    : kind === 'ellipse' ? ellipsePath((a + c) / 2, (b + d) / 2, (c - a) / 2, (d - b) / 2)
    : polygonPath((a + c) / 2, (b + d) / 2, (c - a) / 2, (d - b) / 2, state.draw.sides, state.draw.star);
  const label = kind === 'rect' ? 'Rectangle' : kind === 'ellipse' ? 'Ellipse' : state.draw.star ? 'Star' : 'Polygon';
  const first = !hasObjects();
  addObject(`${t(label)} ${nextId(state.design)}`, [path], shapeType(true), state.draw.color, true);
  if (first) state.design.offset = { x: 0, y: 0 };
  commit();
  state.tool = 'select';
  emit('view');
}

export function addPolyline(points: { x: number; y: number }[], closed: boolean): void {
  if (points.length < 2 || (closed && points.length < 3)) return;
  checkpoint();
  addObject(`${t(closed ? 'Shape' : 'Line')} ${nextId(state.design)}`, [{ closed, pts: points }], shapeType(closed), state.draw.color, true);
  commit();
  state.tool = 'select';
  emit('view');
}

// ------------------------------------------------------------ text
function generateText(o: EmbObject, spec: TextSpec): void {
  const mm = layoutText(spec, getFont(spec.font, spec.bold));
  const s = state.design.scale;
  const old = bbox(o.paths);
  const cx = old ? (old.x0 + old.x1) / 2 : 0;
  const cy = old ? (old.y0 + old.y1) / 2 : 0;
  o.paths = mm.map((p) => ({ closed: true, pts: p.pts.map((q) => ({ x: q.x / s + cx, y: q.y / s + cy })) }));
  o.text = { ...spec };
  o.name = 'Text: ' + (spec.text.split(/\r?\n/)[0].slice(0, 18) || '…');
  if (o.type === 'fill') o.params.fillRule = 'nonzero';
}

/** Let the user pick a .ttf / .otf / .woff file; it is kept permanently in this browser. */
export function pickFontFile(): Promise<{ id: string; name: string } | null> {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.ttf,.otf,.woff,font/ttf,font/otf,font/woff';
    inp.addEventListener('cancel', () => resolve(null));
    inp.addEventListener('change', async () => {
      const f = inp.files?.[0];
      if (!f) return resolve(null);
      try {
        const data = await f.arrayBuffer();
        const r = addUserFont(data, f.name);
        const stored = await persistFont(r.id, r.name, data);
        flash(stored ? t('Font "{0}" added and stored permanently in this browser.', r.name) : t('Font "{0}" added, but the browser refused permanent storage: it is only available until you close the page (it is still saved inside projects that use it).', r.name));
        resolve(r);
      } catch (e) {
        alert(e instanceof Error ? e.message : String(e));
        resolve(null);
      }
    });
    inp.click();
  });
}

export const loadFontFile = (): void => void pickFontFile();

export function manageFontsDialog(): void {
  const list = userFontList();
  const html = list.length
    ? `<p>${t('Fonts you loaded are stored permanently in this browser.')}</p><ul class="fontlist"></ul>`
    : `<p>${t('No fonts loaded yet. Use <b>Insert → Load font file…</b> (.ttf, .otf or .woff).')}</p>`;
  showInfo('Loaded fonts', html);
  const ul = document.querySelector('.dialog .fontlist');
  if (!ul) return;
  for (const f of list) {
    const li = document.createElement('li');
    const span = document.createElement('span');
    span.textContent = f.user!.name;
    const used = state.design.objects.filter((o) => o.text?.font === f.id).length;
    if (used) span.textContent += ' ' + t('(used by {0} text object(s))', used);
    const b = document.createElement('button');
    b.textContent = t('Remove');
    b.addEventListener('click', async () => {
      if (used && !confirm(t('This font is used by text in the current design. The text stays as it is, but editing it will switch to another font. Remove anyway?'))) return;
      removeUserFont(f.id);
      await forgetFont(f.id);
      manageFontsDialog();
    });
    li.append(span, b);
    ul.append(li);
  }
}

export function openTextDialog(at?: { x: number; y: number }): void {
  const editing = at ? undefined : selObj()?.text ? selObj() : undefined;
  if (!at && !editing) {
    flash(t('Select a text object first, or pick the Text tool and click in the hoop.'));
    return;
  }
  checkpoint();
  const spec: TextSpec = editing?.text ? { ...editing.text } : { ...defaultTextSpec(), text: '' };
  let obj: EmbObject;
  if (editing) obj = editing;
  else {
    const centre = toSource(state.design, at!.x, at!.y);
    obj = addObject('Text', [], state.draw.type === 'run' ? 'run' : 'fill', state.draw.color, false);
    obj.paths = [{ closed: true, pts: [centre, centre, centre] }];
    spec.text = 'Text';
  }
  const fonts: [string, string][] = FONT_LIST.map((f) => [f.id, f.label]);
  const knownFont = FONT_LIST.some((f) => f.id === spec.font);
  if (!knownFont) spec.font = FONT_LIST[0].id;
  showDialog({
    title: editing ? 'Edit text' : 'Text',
    okText: 'OK',
    fields: [
      { key: 'text', label: 'Text', type: 'textarea', value: spec.text },
      { key: 'font', label: 'Font', type: 'select', value: spec.font, options: fonts },
      { key: 'loadfont', label: '', type: 'button', text: 'Load font file…', onClick: (box) => void loadIntoDialog(box) },
      { key: 'bold', label: 'Bold', type: 'check', value: spec.bold },
      { key: 'height', label: 'Letter height (mm)', type: 'number', value: Math.round(spec.height * 10) / 10, min: 3, max: 100, step: 0.5 },
      { key: 'align', label: 'Alignment', type: 'select', value: spec.align, options: [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']] },
      { key: 'letterSpacing', label: 'Letter spacing (mm)', type: 'number', value: Math.round(spec.letterSpacing * 100) / 100, min: -3, max: 20, step: 0.1 },
      { key: 'lineSpacing', label: 'Line spacing', type: 'number', value: spec.lineSpacing, min: 0.5, max: 3, step: 0.1 },
      { key: 'bend', label: 'Curve (° arch + / smile −)', type: 'range', value: spec.bend, min: -270, max: 270, step: 5 },
      { key: 'color', label: 'Thread colour', type: 'color', value: obj.color },
      { key: 'outline', label: 'Outline only (running stitch)', type: 'check', value: obj.type === 'run' },
      { key: 'note', label: '', type: 'note', value: '' },
    ],
    onChange: (v, setNote) => {
      const next: TextSpec = {
        text: String(v.text), font: String(v.font), bold: Boolean(v.bold) && hasBold(String(v.font)),
        height: Math.max(3, Number(v.height)), align: v.align as TextSpec['align'],
        letterSpacing: Number(v.letterSpacing), lineSpacing: Number(v.lineSpacing), bend: Number(v.bend),
      };
      obj.color = String(v.color);
      const st: StitchType = v.outline ? 'run' : 'fill';
      if (obj.type !== st) {
        obj.type = st;
        obj.params = { ...defaultParams(st), fillRule: 'nonzero' };
      }
      if (next.text.trim()) generateText(obj, next);
      emit('structure');
      recomputeNow();
      const miss = next.text.trim() ? missingGlyphs(next.text, getFont(next.font, next.bold)) : [];
      const notes: string[] = [];
      if (miss.length) notes.push(t('This font has no letters for: {0}', miss.join(' ')));
      if (next.height < 6 && !v.outline) notes.push(t('Letters under about 6 mm are hard to fill neatly. Try a larger height, a bold font or "Outline only".'));
      if (next.height > HOOP.height) notes.push(t('Text is taller than the hoop.'));
      setNote('note', notes.join(' '));
    },
    onOk: (v) => {
      if (!String(v.text).trim()) {
        undo();
        return;
      }
      commit();
    },
    onCancel: () => undo(),
  });
}

async function loadIntoDialog(box: HTMLElement): Promise<void> {
  const r = await pickFontFile();
  if (!r) return;
  const sel = box.querySelector('[data-key="font"]') as HTMLSelectElement;
  if (![...sel.options].some((o) => o.value === r.id)) sel.add(new Option(`${r.name} (loaded)`, r.id));
  sel.value = r.id;
  sel.dispatchEvent(new Event('input'));
}

// ------------------------------------------------------------ help
export function showGuide(): void {
  showInfo(
    'Quick guide',
    [
      '<b>Make a design:</b> File → Open (SVG, AI, PDF, DST, EXP, project or picture; or drop a file onto the window), or draw with the tools on the left: rectangle, ellipse, polygon/star, line/shape, text.',
      '<b>Move:</b> drag an object. Ctrl+A then drag moves everything. Arrow keys nudge (Shift = 5 mm). Right-drag or Shift-drag pans, the wheel zooms.',
      '<b>Line / shape tool:</b> click points; double-click or Enter ends a line; click on the first point to close a filled shape; Esc cancels.',
      '<b>Colours:</b> Design → Merge same colours reorders objects so every thread colour is stitched once, but never changes the order of objects that overlap. “Merge similar colours” unifies near-identical shades first.',
      '<b>Pictures:</b> File → Open… with a PNG / JPG / WEBP (or drop it onto the window) turns a logo or drawing into stitches. Choose the number of colours you see, check the live preview, then Create. Thin strokes become single stitched lines, bigger shapes become filled areas.',
      '<b>Output:</b> File → Save to USB… writes NAME.EXP, .inf and .bmp into the EmbF5 folder.',
    ]
      .map((x) => `<p>${t(x)}</p>`)
      .join(''),
  );
}

export function showShortcuts(): void {
  const rows: [string, string][] = [
    ['Ctrl+O', 'Open…'], ['Ctrl+S', 'Save project'], ['Ctrl+E', 'Save to USB'], ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
    ['Ctrl+D', 'Duplicate'], ['Ctrl+A', 'Select all'], ['Delete', 'Delete object'], ['Arrows', 'Move (Shift = 5 mm)'],
    ['V R E P L T', 'Select, rectangle, ellipse, polygon, line, text tool'], ['F', 'Fit hoop in view'], ['Space', 'Play / pause preview'],
  ];
  showInfo('Keyboard shortcuts', `<table class="keys">${rows.map(([k, d]) => `<tr><td>${k}</td><td>${t(d)}</td></tr>`).join('')}</table>`);
}

export function showAbout(): void {
  showInfo(
    'About',
    `<p>${t("<b>Embroidery Maker</b> for the bernette Chicago 7.<br>Works offline. Writes .EXP + .inf + .bmp for the machine's USB port.")}</p>` +
      `<p>${t('Fonts: Roboto, Roboto Slab, Oswald, Playfair Display, Pacifico, Lobster (SIL Open Font License).')}</p>`,
  );
}

export { closeDialog };

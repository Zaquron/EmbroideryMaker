import { bbox } from './core/geometry';
import { buildStitches } from './core/sequence';
import { clone } from './core/ops';
import { HOOP, HOOPS, setHoop } from './core/types';
import { addUserFont, userFontData } from './text/fonts';
import { persistFont } from './text/userfonts';
import type { Design, EmbObject, StitchResult } from './core/types';
import { t } from './i18n';

/** 'structure': object list / selection changed. 'stitches': stitches were rebuilt. 'view': only redraw. */
export type ChangeKind = 'structure' | 'stitches' | 'view' | 'fitview' | 'zoomin' | 'zoomout';

export type Tool = 'select' | 'rect' | 'ellipse' | 'polygon' | 'draw' | 'text';

export const state = {
  design: { objects: [], scale: 1, offset: { x: 0, y: 0 } } as Design,
  /** Artwork size at scale 1 (mm). */
  baseW: 0,
  baseH: 0,
  selectedId: null as number | null,
  result: { cmds: [], threads: [], stitchCount: 0, jumpCount: 0, bbox: null } as StitchResult,
  /** Number of commands shown by the stitch player. */
  playPos: 0,
  playing: false,
  showJumps: false,
  showGrid: true,
  /** All objects selected (Ctrl+A): dragging moves the whole design. */
  selectAll: false,
  tool: 'select' as Tool,
  /** Settings for newly drawn objects. */
  draw: { color: '#1565c0', type: 'fill' as 'fill' | 'satin' | 'run', sides: 6, star: false },
  name: 'DESIGN1',
  /** Fabric colour of the preview (not part of the machine files). */
  fabric: '#fdfdfb',
  messages: [] as string[],
  /** Edited since the design was opened or saved as a project. */
  dirty: false,
};

const subs = new Set<(k: ChangeKind) => void>();
export function subscribe(fn: (k: ChangeKind) => void): void {
  subs.add(fn);
}
export function emit(k: ChangeKind): void {
  subs.forEach((f) => f(k));
}

let pending = false;
/** Rebuild the stitches on the next animation frame (cheap to call repeatedly). */
export function recomputeSoon(): void {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    recomputeNow();
  });
}

export function recomputeNow(): void {
  state.result = buildStitches(state.design);
  if (!state.playing) state.playPos = state.result.cmds.length;
  else state.playPos = Math.min(state.playPos, state.result.cmds.length);
  emit('stitches');
}

export function selected(): EmbObject | undefined {
  return state.design.objects.find((o) => o.id === state.selectedId);
}

export function designSize(): { w: number; h: number } {
  return { w: state.baseW * state.design.scale, h: state.baseH * state.design.scale };
}

/** Replace the whole design (after importing an SVG). */
export function loadDesign(objects: EmbObject[], scale: number, w: number, h: number, name: string, messages: string[]): void {
  clearHistory();
  state.design = { objects, scale, offset: { x: 0, y: 0 } };
  state.baseW = w;
  state.baseH = h;
  state.selectedId = objects[0]?.id ?? null;
  state.name = name;
  state.messages = messages;
  state.playing = false;
  state.selectAll = false;
  state.dirty = false;
  emit('structure');
  recomputeNow();
}

export function sourceBox(): { w: number; h: number } {
  const b = bbox(state.design.objects.flatMap((o) => o.paths));
  return b ? { w: b.x1 - b.x0, h: b.y1 - b.y0 } : { w: 0, h: 0 };
}

/** Recompute the artwork size from the geometry (after drawing, text, transforms, deleting). */
export function refreshBase(): void {
  const b = sourceBox();
  state.baseW = b.w;
  state.baseH = b.h;
}

// ------------------------------------------------------------ undo / redo
interface Snap {
  design: Design;
  baseW: number;
  baseH: number;
  selectedId: number | null;
  name: string;
}
const undoStack: Snap[] = [];
const redoStack: Snap[] = [];
let lastTag = '';
let lastTagAt = 0;

const snap = (): Snap => ({ design: clone(state.design), baseW: state.baseW, baseH: state.baseH, selectedId: state.selectedId, name: state.name });

/** Remember the current state so the next change can be undone. Calls with the same tag within 1.5 s count as one step. */
export function checkpoint(tag = ''): void {
  state.dirty = true;
  const now = Date.now();
  if (tag && tag === lastTag && now - lastTagAt < 1500) {
    lastTagAt = now;
    return;
  }
  lastTag = tag;
  lastTagAt = now;
  undoStack.push(snap());
  if (undoStack.length > 60) undoStack.shift();
  redoStack.length = 0;
  emit('view');
}

function restore(s: Snap): void {
  state.design = clone(s.design);
  state.baseW = s.baseW;
  state.baseH = s.baseH;
  state.selectedId = s.selectedId;
  state.name = s.name;
  lastTag = '';
  emit('structure');
  recomputeNow();
}

export function undo(): void {
  const s = undoStack.pop();
  if (!s) return;
  redoStack.push(snap());
  restore(s);
}
export function redo(): void {
  const s = redoStack.pop();
  if (!s) return;
  undoStack.push(snap());
  restore(s);
}
export const canUndo = (): boolean => undoStack.length > 0;
export const canRedo = (): boolean => redoStack.length > 0;
export function clearHistory(): void {
  undoStack.length = 0;
  redoStack.length = 0;
  lastTag = '';
}

// ------------------------------------------------------------ project files
function toBase64(buf: ArrayBuffer): string {
  const u = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

export function serializeProject(): string {
  // fonts loaded by the user travel inside the project so it opens anywhere
  const fonts: Record<string, { name: string; data: string }> = {};
  for (const o of state.design.objects) {
    const id = o.text?.font;
    const f = id ? userFontData(id) : undefined;
    if (id && f && !fonts[id]) fonts[id] = { name: f.name, data: toBase64(f.data) };
  }
  return JSON.stringify({ format: 'bernette-embroidery-maker', version: 1, name: state.name, hoop: { ...HOOP }, fabric: state.fabric, fonts, design: state.design });
}

export interface ProjectFile {
  design: Design;
  name: string;
  hoop?: { width: number; height: number };
  fabric?: string;
}

/** Check a project file and register the fonts it carries, without touching the current design. */
export function readProject(text: string): ProjectFile {
  const j = JSON.parse(text);
  if (j?.format !== 'bernette-embroidery-maker' || !j.design?.objects) throw new Error(t('This is not an Embroidery Maker project file.'));
  for (const f of Object.values((j.fonts ?? {}) as Record<string, { name: string; data: string }>)) {
    try {
      const bin = atob(f.data);
      const buf = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      const r = addUserFont(buf.buffer, f.name);
      void persistFont(r.id, r.name, buf.buffer);
    } catch {
      /* a damaged font in the file: the text keeps its outlines anyway */
    }
  }
  return { design: j.design as Design, name: String(j.name ?? 'DESIGN1'), hoop: j.hoop, fabric: j.fabric };
}

export function loadProject(text: string): void {
  const j = readProject(text);
  clearHistory();
  const hp = HOOPS.find((h) => h.width === j.hoop?.width && h.height === j.hoop?.height);
  if (hp) setHoop(hp.width, hp.height);
  state.design = j.design;
  state.name = j.name;
  state.selectAll = false;
  state.dirty = false;
  if (typeof j.fabric === 'string' && /^#[0-9a-f]{6}$/i.test(j.fabric)) {
    state.fabric = j.fabric;
    const fi = document.getElementById('fabric') as HTMLInputElement | null;
    if (fi) fi.value = j.fabric;
  }
  state.selectedId = state.design.objects[0]?.id ?? null;
  state.messages = [];
  state.playing = false;
  refreshBase();
  emit('structure');
  recomputeNow();
}

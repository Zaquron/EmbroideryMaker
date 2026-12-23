import { bbox, pathLength, pointInRings } from './geometry';
import { hexToRgb } from './sequence';
import type { Design, EmbObject, Path } from './types';

export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export function nextId(design: Design): number {
  return design.objects.reduce((m, o) => Math.max(m, o.id), 0) + 1;
}

export function sourceBounds(design: Design) {
  return bbox(design.objects.flatMap((o) => o.paths));
}

function mapPaths(paths: Path[], f: (x: number, y: number) => [number, number]): Path[] {
  return paths.map((p) => ({ closed: p.closed, pts: p.pts.map((q) => { const [x, y] = f(q.x, q.y); return { x, y }; }) }));
}

export function duplicateObject(design: Design, id: number, dx = 4, dy = 4): EmbObject | null {
  const o = design.objects.find((q) => q.id === id);
  if (!o) return null;
  const c = clone(o);
  c.id = nextId(design);
  c.name = o.name;
  c.paths = mapPaths(c.paths, (x, y) => [x + dx / design.scale, y + dy / design.scale]);
  design.objects.splice(design.objects.indexOf(o) + 1, 0, c);
  return c;
}

/** Centre of the given objects (or of everything) in source coordinates. */
function centreOf(design: Design, ids?: number[]): { x: number; y: number } {
  const objs = ids ? design.objects.filter((o) => ids.includes(o.id)) : design.objects;
  const b = bbox(objs.flatMap((o) => o.paths));
  return b ? { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 } : { x: 0, y: 0 };
}

/** Mirror objects (default: all) about the vertical (horizontal flip) or horizontal axis through their centre. */
export function mirror(design: Design, axis: 'h' | 'v', ids?: number[]): void {
  const c = centreOf(design, ids);
  for (const o of design.objects) {
    if (ids && !ids.includes(o.id)) continue;
    o.paths = mapPaths(o.paths, (x, y) => (axis === 'h' ? [2 * c.x - x, y] : [x, 2 * c.y - y]));
    if (o.type === 'fill') o.params.angle = -o.params.angle;
    // keep winding sign irrelevant for the fill rules used, nothing else to do
  }
}

/** Rotate objects (default: all) by deg degrees (clockwise on screen) about their common centre. */
export function rotateObjects(design: Design, deg: number, ids?: number[]): void {
  const c = centreOf(design, ids);
  const r = (deg * Math.PI) / 180;
  const cs = Math.cos(r);
  const sn = Math.sin(r);
  for (const o of design.objects) {
    if (ids && !ids.includes(o.id)) continue;
    o.paths = mapPaths(o.paths, (x, y) => [c.x + (x - c.x) * cs - (y - c.y) * sn, c.y + (x - c.x) * sn + (y - c.y) * cs]);
    if (o.type === 'fill') o.params.angle += deg;
  }
}

/** Move the given objects (source units = mm / scale). */
export function translateObjects(design: Design, ids: number[], dxMm: number, dyMm: number): void {
  for (const o of design.objects) {
    if (!ids.includes(o.id)) continue;
    o.paths = mapPaths(o.paths, (x, y) => [x + dxMm / design.scale, y + dyMm / design.scale]);
  }
}

/** Shift all source geometry so that its bounding-box centre is the origin, keeping positions on the hoop. */
export function recentreSource(design: Design): void {
  const b = bbox(design.objects.flatMap((o) => o.paths));
  if (!b) return;
  const cx = (b.x0 + b.x1) / 2;
  const cy = (b.y0 + b.y1) / 2;
  for (const o of design.objects) o.paths = mapPaths(o.paths, (x, y) => [x - cx, y - cy]);
  design.offset.x += cx * design.scale;
  design.offset.y += cy * design.scale;
}

// ------------------------------------------------------------------ colour merging

const CELL = 0.5; // mm

/** Set of grid cells (in mm units, cell index) that the object's stitches may cover. */
export function footprint(o: EmbObject, scale: number): Set<number> {
  const cells = new Set<number>();
  const cs = CELL / scale;
  const key = (i: number, j: number) => i * 100003 + j;
  const mark = (x: number, y: number, r: number) => {
    const i0 = Math.floor((x - r) / cs);
    const i1 = Math.floor((x + r) / cs);
    const j0 = Math.floor((y - r) / cs);
    const j1 = Math.floor((y + r) / cs);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) cells.add(key(i, j));
  };
  if (o.type === 'fill') {
    const rings = o.paths.filter((p) => p.pts.length >= 3).map((p) => p.pts);
    const b = bbox(o.paths);
    if (!b) return cells;
    const rule = o.params.fillRule ?? 'evenodd';
    for (let i = Math.floor(b.x0 / cs) - 1; i <= Math.ceil(b.x1 / cs) + 1; i++) {
      for (let j = Math.floor(b.y0 / cs) - 1; j <= Math.ceil(b.y1 / cs) + 1; j++) {
        if (pointInRings({ x: (i + 0.5) * cs, y: (j + 0.5) * cs }, rings, rule)) cells.add(key(i, j));
      }
    }
    // outlines too (thin shapes and pull compensation)
    for (const p of o.paths) for (const q of p.pts) mark(q.x, q.y, cs * 0.5);
  } else {
    const r = (o.type === 'satin' ? o.params.satinWidth / 2 : 0.3) / scale;
    for (const p of o.paths) {
      const n = p.pts.length;
      for (let k = 0; k < n - (p.closed ? 0 : 1); k++) {
        const a = p.pts[k];
        const b = p.pts[(k + 1) % n];
        const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (cs * 0.5)));
        for (let s = 0; s <= steps; s++) mark(a.x + ((b.x - a.x) * s) / steps, a.y + ((b.y - a.y) * s) / steps, r);
      }
    }
  }
  return cells;
}

function overlaps(a: Set<number>, b: Set<number>): boolean {
  const [s, l] = a.size <= b.size ? [a, b] : [b, a];
  for (const k of s) if (l.has(k)) return true;
  return false;
}

export function countColorChanges(objs: EmbObject[]): number {
  let n = 0;
  let last = '';
  for (const o of objs) {
    if (!o.enabled) continue;
    const c = o.color.toLowerCase();
    if (last && c !== last) n++;
    last = c;
  }
  return n;
}

/**
 * Reorder objects so that the same colours are stitched together, without ever changing the
 * relative order of two objects whose areas overlap (so the layering stays as designed).
 * Returns the number of colour changes saved.
 */
export function mergeColorOrder(design: Design): number {
  const objs = design.objects;
  const before = countColorChanges(objs);
  const fps = objs.map((o) => footprint(o, design.scale));
  const n = objs.length;
  const preds: number[][] = objs.map(() => []);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (!objs[i].enabled || !objs[j].enabled) continue;
      if (overlaps(fps[i], fps[j])) preds[j].push(i);
    }
  }
  const placed = new Array<boolean>(n).fill(false);
  const order: number[] = [];
  const ready = (i: number) => !placed[i] && preds[i].every((p) => placed[p]);
  let lastColor = '';
  while (order.length < n) {
    const avail: number[] = [];
    for (let i = 0; i < n; i++) if (ready(i)) avail.push(i);
    // prefer same colour as before; otherwise the colour that has the most objects available now
    let pick = avail.find((i) => objs[i].color.toLowerCase() === lastColor);
    if (pick === undefined) {
      const count = new Map<string, number>();
      for (const i of avail) count.set(objs[i].color.toLowerCase(), (count.get(objs[i].color.toLowerCase()) ?? 0) + 1);
      let bestC = '';
      let bestN = -1;
      for (const i of avail) {
        const c = objs[i].color.toLowerCase();
        if (count.get(c)! > bestN) {
          bestN = count.get(c)!;
          bestC = c;
        }
      }
      pick = avail.find((i) => objs[i].color.toLowerCase() === bestC)!;
    }
    placed[pick] = true;
    order.push(pick);
    lastColor = objs[pick].color.toLowerCase();
  }
  const sorted = order.map((i) => objs[i]);
  const after = countColorChanges(sorted);
  if (after < before) design.objects = sorted;
  return Math.max(0, before - after);
}

const rgbDist = (a: string, b: string) => {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  return Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);
};

/** Unify colours that are closer than `tol` (0-441 RGB distance) to the more frequent / earlier one. Returns objects changed. */
export function mergeSimilarColors(design: Design, tol: number): number {
  const freq = new Map<string, number>();
  for (const o of design.objects) {
    const c = o.color.toLowerCase();
    freq.set(c, (freq.get(c) ?? 0) + Math.max(1, pathLength(o.paths[0]?.pts ?? [], false)));
  }
  const colors = [...freq.keys()].sort((a, b) => freq.get(b)! - freq.get(a)!);
  const rep = new Map<string, string>();
  const reps: string[] = [];
  for (const c of colors) {
    const r = reps.find((x) => rgbDist(x, c) <= tol);
    if (r) rep.set(c, r);
    else {
      reps.push(c);
      rep.set(c, c);
    }
  }
  let n = 0;
  for (const o of design.objects) {
    const t = rep.get(o.color.toLowerCase())!;
    if (t !== o.color.toLowerCase()) {
      o.color = t;
      n++;
    }
  }
  return n;
}

// ------------------------------------------------------------------ object boxes (hoop millimetres)

export function objectBoxMm(design: Design, id: number): { x0: number; y0: number; x1: number; y1: number } | null {
  const o = design.objects.find((q) => q.id === id);
  const b = o && bbox(o.paths);
  if (!b) return null;
  const s = design.scale;
  return { x0: b.x0 * s + design.offset.x, y0: b.y0 * s + design.offset.y, x1: b.x1 * s + design.offset.x, y1: b.y1 * s + design.offset.y };
}

/** Move / resize one object so that its bounding box becomes the given box (hoop millimetres). */
export function setObjectBox(design: Design, id: number, box: { x0: number; y0: number; x1: number; y1: number }): void {
  const o = design.objects.find((q) => q.id === id);
  const b = o && bbox(o.paths);
  if (!o || !b) return;
  const s = design.scale;
  const sx = b.x1 - b.x0 > 1e-9 ? (box.x1 - box.x0) / s / (b.x1 - b.x0) : 1;
  const sy = b.y1 - b.y0 > 1e-9 ? (box.y1 - box.y0) / s / (b.y1 - b.y0) : 1;
  const tx = (box.x0 - design.offset.x) / s;
  const ty = (box.y0 - design.offset.y) / s;
  o.paths = mapPaths(o.paths, (x, y) => [tx + (x - b.x0) * sx, ty + (y - b.y0) * sy]);
}

/** Convert hoop millimetres to source coordinates. */
export function toSource(design: Design, x: number, y: number): { x: number; y: number } {
  return { x: (x - design.offset.x) / design.scale, y: (y - design.offset.y) / design.scale };
}

/**
 * Split an object with several separate paths (imported stitch sequences, traced pieces) into one object per path,
 * so the pieces can be moved, recoloured or deleted on their own. Returns the new objects (the original is removed).
 */
export function breakApart(design: Design, id: number): EmbObject[] {
  const i = design.objects.findIndex((q) => q.id === id);
  if (i < 0) return [];
  const o = design.objects[i];
  if (o.paths.length < 2) return [];
  let next = nextId(design);
  const parts = o.paths.map((p, k) => {
    const c = clone(o);
    c.id = next++;
    c.name = `${o.name} ${k + 1}`;
    c.paths = [{ closed: p.closed, pts: p.pts.map((q) => ({ x: q.x, y: q.y })) }];
    return c;
  });
  design.objects.splice(i, 1, ...parts);
  return parts;
}

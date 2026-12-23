import { pathLength, ringArea, simplify } from '../core/geometry';
import { defaultParams } from '../core/types';
import type { EmbObject, Path, Pt, StitchType } from '../core/types';
import { contours } from './contour';
import { close, components, countOn, dilate, fillSmallHoles, open, removeSmall } from './morph';
import { quantize } from './quantize';
import type { Quantized } from './quantize';
import { skeletonLines, thin } from './skeleton';
import type { RGBAImage } from './types';

export interface TraceOptions {
  /** Maximum number of ink colours (the background is extra). */
  colors: number;
  removeBackground: boolean;
  /** Width of the picture on the fabric (mm). */
  widthMm: number;
  /** Details smaller than this are dropped / gaps narrower than this are closed (mm). */
  minFeatureMm: number;
  /** Strokes thinner than this become single stitched lines (mm). */
  lineMaxMm: number;
  mode: 'auto' | 'areas' | 'lines';
  lineStyle: 'auto' | 'run' | 'satin';
  satinWidthMm: number;
  /** Outline simplification tolerance (mm). */
  smoothMm: number;
  /** Lower colours reach this far under the next colour so no fabric shows through (mm). */
  overlapMm: number;
  /** Stitch a running outline around filled areas. */
  outline: boolean;
}

export const DEFAULT_TRACE: TraceOptions = {
  colors: 3,
  removeBackground: true,
  widthMm: 80,
  minFeatureMm: 0.6,
  lineMaxMm: 2.4,
  mode: 'auto',
  lineStyle: 'auto',
  satinWidthMm: 1.2,
  smoothMm: 0.12,
  overlapMm: 0.25,
  outline: true,
};

export interface TraceNote {
  text: string;
  args: (string | number)[];
}

export interface TraceResult {
  /** Objects in mm, origin = top-left corner of the picture. */
  objects: EmbObject[];
  widthMm: number;
  heightMm: number;
  areas: number;
  lines: number;
  colors: number;
  notes: TraceNote[];
}

export interface TraceCache {
  key?: string;
  q?: Quantized;
}

const toMm = (rings: { x: number; y: number }[][] | { x: number; y: number }[], s: number): Pt[] =>
  (rings as { x: number; y: number }[]).map((p) => ({ x: p.x * s, y: p.y * s }));

/** Chaikin corner cutting on an open polyline (keeps the end points). */
function chaikinOpen(p: Pt[], times: number): Pt[] {
  let a = p;
  for (let t = 0; t < times; t++) {
    if (a.length < 3) break;
    const o: Pt[] = [a[0]];
    for (let i = 0; i < a.length - 1; i++) {
      const p0 = a[i];
      const p1 = a[i + 1];
      o.push({ x: 0.75 * p0.x + 0.25 * p1.x, y: 0.75 * p0.y + 0.25 * p1.y }, { x: 0.25 * p0.x + 0.75 * p1.x, y: 0.25 * p0.y + 0.75 * p1.y });
    }
    o.push(a[a.length - 1]);
    a = o;
  }
  return a;
}

function chaikinClosed(p: Pt[], times: number): Pt[] {
  let a = p;
  for (let t = 0; t < times; t++) {
    if (a.length < 3) break;
    const o: Pt[] = [];
    for (let i = 0; i < a.length; i++) {
      const p0 = a[i];
      const p1 = a[(i + 1) % a.length];
      o.push({ x: 0.75 * p0.x + 0.25 * p1.x, y: 0.75 * p0.y + 0.25 * p1.y }, { x: 0.25 * p0.x + 0.75 * p1.x, y: 0.25 * p0.y + 0.75 * p1.y });
    }
    a = o;
  }
  return a;
}

/** Greedy nearest-neighbour order of open polylines (reversing them when that is shorter), to keep jumps short. */
function orderLines(lines: Path[]): Path[] {
  const left = lines.slice();
  if (!left.length) return left;
  const out: Path[] = [];
  let cur = left.splice(0, 1)[0];
  out.push(cur);
  for (;;) {
    const end = cur.closed ? cur.pts[0] : cur.pts[cur.pts.length - 1];
    let bi = -1;
    let bd = Infinity;
    let rev = false;
    for (let i = 0; i < left.length; i++) {
      const l = left[i];
      const d0 = Math.hypot(l.pts[0].x - end.x, l.pts[0].y - end.y);
      if (d0 < bd) {
        bd = d0;
        bi = i;
        rev = false;
      }
      if (!l.closed) {
        const l1 = l.pts[l.pts.length - 1];
        const d1 = Math.hypot(l1.x - end.x, l1.y - end.y);
        if (d1 < bd) {
          bd = d1;
          bi = i;
          rev = true;
        }
      }
    }
    if (bi < 0) break;
    cur = left.splice(bi, 1)[0];
    if (rev) cur = { pts: [...cur.pts].reverse(), closed: false };
    out.push(cur);
  }
  return out;
}

/** Bounding box (pixels) of everything that is not background, using the same colour reduction as the trace. */
export function inkBounds(img: RGBAImage, o: Pick<TraceOptions, 'colors' | 'removeBackground'>, cache: TraceCache = {}): { x0: number; y0: number; x1: number; y1: number } | null {
  const key = `${o.colors}|${o.removeBackground}`;
  if (cache.key !== key || !cache.q) {
    cache.q = quantize(img, { colors: o.colors, removeBackground: o.removeBackground });
    cache.key = key;
  }
  const { width: w, height: h } = img;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  const L = cache.q.labels;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (L[y * w + x] === 255) continue;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

/** Trace a picture into fill / line objects. Pure: no DOM needed. */
export function traceImage(img: RGBAImage, o: TraceOptions, cache: TraceCache = {}): TraceResult {
  const { width: w, height: h } = img;
  const s = o.widthMm / w; // mm per pixel
  const pxMm = 1 / s;
  const notes: TraceNote[] = [];

  const key = `${o.colors}|${o.removeBackground}`;
  if (cache.key !== key || !cache.q) {
    cache.q = quantize(img, { colors: o.colors, removeBackground: o.removeBackground });
    cache.key = key;
  }
  const q = cache.q;

  const minFeaturePx = Math.max(2, o.minFeatureMm * pxMm);
  const minAreaPx = Math.PI * (minFeaturePx / 2) ** 2;
  const rGap = minFeaturePx / 2;
  const rLine = Math.max(1.5, (o.lineMaxMm * pxMm) / 2);
  const tolMm = Math.max(0.02, o.smoothMm);
  const minLineLen = Math.max(minFeaturePx * 3, 8);

  interface Part {
    color: string;
    fill?: Uint8Array;
    fillCount: number;
    thin?: Uint8Array;
    /** Every pixel of this colour after clean-up. */
    all: Uint8Array;
    ink: number;
  }
  const parts: Part[] = [];
  q.ink.forEach((ink, k) => {
    let m: Uint8Array = new Uint8Array(w * h);
    for (let i = 0; i < m.length; i++) if (q.labels[i] === k) m[i] = 1;
    m = removeSmall(m, w, h, o.mode === 'lines' ? 2 : minAreaPx * 0.5);
    m = fillSmallHoles(m, w, h, minAreaPx);
    if (rGap >= 1) m = close(m, w, h, rGap);
    if (!countOn(m)) return;
    let thick: Uint8Array | undefined;
    let thinM: Uint8Array | undefined;
    if (o.mode === 'areas') thick = m;
    else if (o.mode === 'lines') thinM = m;
    else {
      thick = open(m, w, h, rLine);
      // strokes = what the opening removed, minus a 1.5 px margin around the areas (rounding slivers along their rim)
      const rim = dilate(thick, w, h, 1.5);
      thinM = new Uint8Array(m.length);
      for (let i = 0; i < m.length; i++) thinM[i] = m[i] && !rim[i] ? 1 : 0;
    }
    if (thick) thick = removeSmall(thick, w, h, minAreaPx);
    parts.push({ color: ink.color, fill: thick, fillCount: thick ? countOn(thick) : 0, thin: thinM, all: m, ink: ink.count });
  });

  const objects: EmbObject[] = [];
  let id = 1;
  let areas = 0;
  let lineCount = 0;

  // ---- areas, biggest first; every colour but the last one reaches slightly under the next
  const fills = parts.filter((p) => p.fill && p.fillCount > 0).sort((a, b) => b.fillCount - a.fillCount);
  // ink that ends up as thin lines or dropped specks must not leave bare fabric inside the areas next to it:
  // every area also covers such leftovers within reach (the lines are stitched on top afterwards)
  const covered = new Uint8Array(w * h);
  for (const p of parts) if (p.fill) for (let i = 0; i < covered.length; i++) if (p.fill[i]) covered[i] = 1;
  const leftover = new Uint8Array(w * h);
  let anyLeft = false;
  for (const p of parts) for (let i = 0; i < leftover.length; i++) if (p.all[i] && !covered[i]) {
    leftover[i] = 1;
    anyLeft = true;
  }
  if (anyLeft) {
    for (const p of fills) {
      const near = dilate(p.fill!, w, h, rLine + 1);
      const f: Uint8Array = p.fill!.slice();
      for (let i = 0; i < f.length; i++) if (leftover[i] && near[i]) f[i] = 1;
      p.fill = f;
    }
  }
  fills.forEach((p, idx) => {
    let m: Uint8Array = p.fill!;
    if (o.overlapMm > 0 && idx < fills.length - 1) m = dilate(m, w, h, o.overlapMm * pxMm);
    const rings: Path[] = [];
    for (const ring of contours(m, w, h)) {
      const mm = toMm(ring, s);
      const simp = simplify([...mm, mm[0]], tolMm).slice(0, -1);
      if (simp.length < 3) continue;
      if (Math.abs(ringArea(simp)) < Math.PI * (o.minFeatureMm / 2) ** 2 * 0.5) continue;
      rings.push({ pts: simp, closed: true });
    }
    if (!rings.length) return;
    const ob: EmbObject = { id: id++, name: `trace ${p.color} fill`, color: p.color, type: 'fill', paths: rings, params: defaultParams('fill'), enabled: true };
    ob.params.fillRule = 'evenodd';
    ob.params.outline = o.outline;
    objects.push(ob);
    areas++;
  });

  // ---- centre lines, after all areas
  for (const p of parts) {
    if (!p.thin || !countOn(p.thin)) continue;
    const skel = thin(p.thin, w, h);
    const ls = skeletonLines(skel, p.thin, w, h, Math.max(minFeaturePx, 4), minLineLen);
    if (!ls.length) continue;
    const runs: Path[] = [];
    const satins: Path[] = [];
    let satinThick = 0;
    for (const l of ls) {
      let pts = toMm(l.pts, s);
      pts = l.closed ? chaikinClosed(pts, 2) : chaikinOpen(pts, 2);
      pts = l.closed ? simplify([...pts, pts[0]], tolMm).slice(0, -1) : simplify(pts, tolMm);
      if (pts.length < 2 || pathLength(pts, l.closed) < 1) continue;
      const thickMm = l.thickness * s;
      const path: Path = { pts, closed: l.closed };
      const asSatin = o.lineStyle === 'satin' || (o.lineStyle === 'auto' && thickMm >= 0.9);
      if (asSatin) {
        satins.push(path);
        satinThick += thickMm * pathLength(pts, l.closed);
      } else runs.push(path);
    }
    const mk = (type: StitchType, paths: Path[], width?: number): void => {
      if (!paths.length) return;
      const ob: EmbObject = { id: id++, name: `trace ${p.color} lines`, color: p.color, type, paths: orderLines(paths), params: defaultParams(type), enabled: true };
      if (width) ob.params.satinWidth = width;
      if (type === 'run') ob.params.stitchLength = 2;
      objects.push(ob);
      lineCount += paths.length;
    };
    mk('run', runs);
    let sw = o.satinWidthMm;
    if (o.lineStyle === 'auto' && satins.length) {
      const L = satins.reduce((a, b) => a + pathLength(b.pts, b.closed), 0);
      sw = Math.max(1, Math.min(o.lineMaxMm + 0.5, satinThick / Math.max(1e-6, L)));
    }
    mk('satin', satins, Math.round(Math.max(0.8, Math.min(7, sw)) * 10) / 10);
  }

  if (!objects.length) notes.push({ text: 'Nothing to stitch was found. Try more colours, a smaller "Smallest detail" or switch off "Ignore background colour".', args: [] });
  void components;
  return { objects, widthMm: o.widthMm, heightMm: h * s, areas, lines: lineCount, colors: q.ink.length, notes };
}

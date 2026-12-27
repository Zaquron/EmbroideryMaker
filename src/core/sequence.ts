import { generateFill } from './fill';
import { routeAlongOutline, routeGrid, routeInside, routeViaOutline } from './route';
import { generateRun, generateSatin, satinUnderlay } from './satin';
import { pathLength } from './geometry';
import { dist } from './geometry';
import type { Cmd, Design, EmbObject, Path, Pt, StitchResult, Thread } from './types';

/** Straight stitches are used instead of jumps for gaps up to this size (mm). */
const TRAVEL_MAX = 2.0;
/** Length of tie-in / tie-off stitches (mm). */
const LOCK = 0.5;

const COLOR_NAMES: [string, string][] = [
  ['Black', '#000000'], ['White', '#ffffff'], ['Red', '#e00000'], ['Dark Red', '#800000'],
  ['Orange', '#ff8000'], ['Yellow', '#ffe000'], ['Green', '#00a000'], ['Dark Green', '#006000'],
  ['Light Green', '#80e060'], ['Cyan', '#00c0e0'], ['Blue', '#0000e0'], ['Dark Blue', '#000080'],
  ['Light Blue', '#80c0ff'], ['Purple', '#8000c0'], ['Magenta', '#e000a0'], ['Pink', '#ffa0c0'],
  ['Brown', '#804000'], ['Beige', '#e0c090'], ['Grey', '#808080'], ['Light Grey', '#c0c0c0'],
];

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function colorName(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  let best = COLOR_NAMES[0][0];
  let bd = Infinity;
  for (const [name, c] of COLOR_NAMES) {
    const [r2, g2, b2] = hexToRgb(c);
    const d = (r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2;
    if (d < bd) {
      bd = d;
      best = name;
    }
  }
  return best;
}

function transformPaths(paths: Path[], scale: number, ox: number, oy: number): Path[] {
  return paths.map((p) => ({ closed: p.closed, pts: p.pts.map((q) => ({ x: q.x * scale + ox, y: q.y * scale + oy })) }));
}

/** All continuous runs (needle penetration sequences) for one object, in stitching order. */
export function objectRuns(obj: EmbObject, paths: Path[]): Pt[][] {
  const p = obj.params;
  const runs: Pt[][] = [];
  if (obj.type === 'fill') {
    if (p.underlay) runs.push(...generateFill(paths, p.angle + 90, 2.5, 3.5, -0.6, undefined, p.fillRule));
    const tail = runs.length ? runs[runs.length - 1] : undefined;
    // start the top layer next to where the underlay ended
    runs.push(...generateFill(paths, p.angle, p.density, p.stitchLength, p.pullComp, tail?.[tail.length - 1], p.fillRule));
  } else if (obj.type === 'satin') {
    for (const path of paths) {
      if (path.pts.length < 2) continue;
      if (p.underlay) runs.push(satinUnderlay(path, 2.5));
      runs.push(generateSatin(path, p.satinWidth, p.density, p.pullComp, p.satinWidthEnd, p.satinPointed));
    }
  } else {
    for (const path of paths) if (path.pts.length >= 2) runs.push(p.exact ? path.pts : generateRun(path, p.stitchLength));
  }
  return runs.filter((r) => r.length >= 2);
}

/** Does this object get an outline stitched around its fill? */
export const hasOutline = (obj: EmbObject): boolean => obj.type === 'fill' && obj.params.outline !== false;

/**
 * Outline stitching for a fill: every contour (outer edge and holes) once, starting at the point
 * nearest to `from`, nearest contour first, so the needle does not travel far between them.
 */
export function outlineRuns(obj: EmbObject, paths: Path[], from: Pt): Pt[][] {
  const p = obj.params;
  const rings = paths.filter((q) => q.pts.length >= 3 && pathLength(q.pts, true) >= 3);
  const out: Pt[][] = [];
  let cur = from;
  while (rings.length) {
    let bi = 0;
    let bk = 0;
    let bd = Infinity;
    rings.forEach((r, i) =>
      r.pts.forEach((q, k) => {
        const d = dist(q, cur);
        if (d < bd) {
          bd = d;
          bi = i;
          bk = k;
        }
      }),
    );
    const r = rings.splice(bi, 1)[0];
    const rot = [...r.pts.slice(bk), ...r.pts.slice(0, bk)];
    const run =
      p.outlineType === 'satin'
        ? generateSatin({ pts: rot, closed: true }, p.outlineWidth ?? 1.2, 0.35, 0)
        : generateRun({ pts: rot, closed: true }, 2.5);
    if (run.length >= 2) {
      out.push(run);
      cur = run[run.length - 1];
    }
  }
  return out;
}

/** Turn the whole design into a flat list of machine commands (mm, y down, hoop-centre origin). */
export function buildStitches(design: Design): StitchResult {
  const cmds: Cmd[] = [];
  const threads: Thread[] = [];
  let cx = 0;
  let cy = 0;
  let dirX = 0;
  let dirY = 0;
  let thread = -1;
  let started = false; // has any needle penetration happened yet
  let lastWasStitch = false;
  let stitchCount = 0;
  let jumpCount = 0;

  const move = (kind: 'stitch' | 'jump', x: number, y: number, obj: number) => {
    if (kind === 'stitch') {
      const d = Math.hypot(x - cx, y - cy);
      if (d > 0.05) {
        dirX = (x - cx) / d;
        dirY = (y - cy) / d;
      }
      stitchCount++;
      lastWasStitch = true;
    } else {
      jumpCount++;
      lastWasStitch = false;
    }
    cx = x;
    cy = y;
    cmds.push({ kind, x, y, thread, obj });
  };

  /** `skip`: imported machine stitches already carry their own tie stitches. */
  const lockOut = (obj: number, skip = false) => {
    if (!lastWasStitch || skip) return;
    move('stitch', cx - dirX * LOCK, cy - dirY * LOCK, obj);
    move('stitch', cx + dirX * LOCK, cy + dirY * LOCK, obj);
  };

  const lockIn = (next: Pt, obj: number) => {
    const d = dist({ x: cx, y: cy }, next);
    if (d < 0.05) return;
    const ux = (next.x - cx) / d;
    const uy = (next.y - cy) / d;
    const sx = cx;
    const sy = cy;
    move('stitch', sx + ux * LOCK, sy + uy * LOCK, obj);
    move('stitch', sx, sy, obj);
  };

  let prevExact = false;
  for (const obj of design.objects) {
    if (!obj.enabled) continue;
    const exact = !!obj.params.exact;
    const paths = transformPaths(obj.paths, design.scale, design.offset.x, design.offset.y);
    const parts: { color: string; runs: (from: Pt) => Pt[][]; route: boolean; outline: boolean }[] = [
      { color: obj.color, runs: () => objectRuns(obj, paths), route: obj.type === 'fill', outline: false },
    ];
    if (hasOutline(obj)) {
      parts.push({ color: obj.params.outlineColor || obj.color, runs: (from) => outlineRuns(obj, paths, from), route: false, outline: true });
    }

    for (const part of parts) {
      const runs = part.runs({ x: cx, y: cy });
      if (!runs.length) continue;

      const newThread = thread < 0 || threads[thread].color.toLowerCase() !== part.color.toLowerCase();
      if (newThread) {
        if (thread >= 0) {
          lockOut(obj.id, prevExact);
          threads.push({ color: part.color, name: colorName(part.color) });
          thread = threads.length - 1;
          cmds.push({ kind: 'color', x: cx, y: cy, thread, obj: obj.id });
          lastWasStitch = false;
        } else {
          threads.push({ color: part.color, name: colorName(part.color) });
          thread = 0;
        }
      }

      runs.forEach((run, i) => {
        const start = run[0];
        const gap = dist({ x: cx, y: cy }, start);
        const sameObjectFollow = started && !(newThread && i === 0) && lastWasStitch;
        const connect = sameObjectFollow && gap <= TRAVEL_MAX && !exact;
        // inside one filled shape, travel through the solid area instead of jumping across holes/gaps
        const here = { x: cx, y: cy };
        const rule = obj.params.fillRule;
        const route =
          !connect && !exact && sameObjectFollow && part.route
            ? (routeInside(paths, here, start, rule) ?? routeGrid(paths, here, start, rule) ?? routeAlongOutline(paths, here, start) ?? routeViaOutline(paths, here, start, rule))
            : !connect && !exact && sameObjectFollow && part.outline && !obj.params.outlineColor
              ? routeGrid(paths, here, start, rule, 40) // same-colour outline: hop through the fill (barely visible) instead of a loose thread
              : null;
        if (connect) {
          move('stitch', start.x, start.y, obj.id);
        } else if (route) {
          for (const q of route) move('stitch', q.x, q.y, obj.id);
        } else {
          lockOut(obj.id, exact);
          move('jump', start.x, start.y, obj.id);
          if (!exact) lockIn(run[1], obj.id);
        }
        started = true;
        for (let k = 1; k < run.length; k++) {
          move('stitch', run[k].x, run[k].y, obj.id);
          if (exact && dist(run[k - 1], run[k]) < 1e-6) cmds[cmds.length - 1].keep = true;
        }
      });
    }
    prevExact = exact;
  }
  lockOut(-1, prevExact);

  let bb: StitchResult['bbox'] = null;
  for (const c of cmds) {
    if (c.kind !== 'stitch') continue;
    if (!bb) bb = { x0: c.x, y0: c.y, x1: c.x, y1: c.y };
    else {
      bb.x0 = Math.min(bb.x0, c.x);
      bb.y0 = Math.min(bb.y0, c.y);
      bb.x1 = Math.max(bb.x1, c.x);
      bb.y1 = Math.max(bb.y1, c.y);
    }
  }
  return { cmds, threads, stitchCount, jumpCount, bbox: bb };
}

import { pointInRings, rotate } from './geometry';
import type { FillRule, Path, Pt } from './types';

interface Seg {
  xa: number;
  xb: number;
  y: number;
}

interface Chain {
  /** Segments, each already oriented in stitching direction (start = first point). */
  rows: { a: Pt; b: Pt; y: number; lo: number; hi: number }[];
  lastRow: number;
}

const MAX_LINK = 3; // mm: longest link always allowed between two consecutive rows of one run
const MAX_LINK_FAR = 14; // mm: longer links are allowed too, as long as they stay inside the shape

/** True if the straight line a-b stays inside the shape (ends excluded) - so it cannot bridge a hole or gap. */
function linkInside(rings: Pt[][], a: Pt, b: Pt, rule: FillRule): boolean {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const margin = 0.5;
  for (let s = margin; s < len - margin; s += 0.35) {
    const t = s / len;
    if (!pointInRings({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, rings, rule)) return false;
  }
  return true;
}

/**
 * Tatami fill. Rows run along `angle`. Needle penetrations lie on a grid shifted by a third of the
 * stitch length from row to row so the stitches do not line up into visible ladders.
 * Shapes with holes or several lobes are split into separate "chains" (continuous runs) so
 * no stitch ever bridges a gap.
 *
 * @param extend  mm added to both ends of every row (negative = shrink, used for underlay)
 * @returns list of runs; each run is a continuous sequence of needle penetrations
 */
export function generateFill(
  paths: Path[],
  angle: number,
  spacing: number,
  stitchLength: number,
  extend: number,
  from?: Pt,
  rule: FillRule = 'evenodd',
): Pt[][] {
  const rings = paths.filter((p) => p.pts.length >= 3).map((p) => p.pts.map((q) => rotate(q, -angle)));
  if (!rings.length) return [];
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const r of rings) for (const p of r) {
    yMin = Math.min(yMin, p.y);
    yMax = Math.max(yMax, p.y);
  }

  const done: Chain[] = [];
  let active: Chain[] = [];
  let rowIndex = 0;
  // tiny offset keeps scanlines away from exact vertex heights
  for (let y = yMin + spacing / 2 + 1e-4; y < yMax; y += spacing, rowIndex++) {
    const cr: { x: number; w: number }[] = [];
    for (const r of rings) {
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const a = r[i];
        const b = r[j];
        if (a.y <= y !== b.y <= y) cr.push({ x: a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x), w: b.y > a.y ? 1 : -1 });
      }
    }
    cr.sort((p, q) => p.x - q.x);
    const segs: Seg[] = [];
    const add = (x0: number, x1: number) => {
      const xa = x0 - extend;
      const xb = x1 + extend;
      if (xb - xa > 0.3) segs.push({ xa, xb, y });
    };
    if (rule === 'nonzero') {
      // union of all spans with non-zero winding; merge touching spans
      let wind = 0;
      let start = 0;
      let open = false;
      let pend: [number, number] | null = null;
      for (const c of cr) {
        const was = wind !== 0;
        wind += c.w;
        const now = wind !== 0;
        if (!was && now) {
          start = c.x;
          open = true;
        } else if (was && !now && open) {
          open = false;
          if (pend && start - pend[1] < 0.05) pend[1] = c.x;
          else {
            if (pend) add(pend[0], pend[1]);
            pend = [start, c.x];
          }
        }
      }
      if (pend) add(pend[0], pend[1]);
    } else {
      for (let i = 0; i + 1 < cr.length; i += 2) add(cr[i].x, cr[i + 1].x);
    }

    const nextActive: Chain[] = [];
    const used = new Set<Chain>();
    for (const s of segs) {
      // find an unused chain whose previous row overlaps this segment
      let chain: Chain | undefined;
      for (const c of active) {
        if (used.has(c)) continue;
        const last = c.rows[c.rows.length - 1];
        if (last.lo <= s.xb && last.hi >= s.xa) {
          chain = c;
          break;
        }
      }
      let a: Pt = { x: s.xa, y: s.y };
      let b: Pt = { x: s.xb, y: s.y };
      if (chain) {
        const e = chain.rows[chain.rows.length - 1].b;
        const dA = Math.hypot(a.x - e.x, a.y - e.y);
        const dB = Math.hypot(b.x - e.x, b.y - e.y);
        if (dB < dA) [a, b] = [b, a];
        const gap = Math.min(dA, dB);
        if (gap > MAX_LINK && (gap > MAX_LINK_FAR || !linkInside(rings, e, a, rule))) chain = undefined; // would bridge a gap: start a new run
      }
      const row = { a, b, y: s.y, lo: s.xa, hi: s.xb };
      if (chain) {
        chain.rows.push(row);
        chain.lastRow = rowIndex;
      } else {
        chain = { rows: [row], lastRow: rowIndex };
        done.push(chain);
      }
      used.add(chain);
      nextActive.push(chain);
    }
    active = nextActive;
  }

  const runs: Pt[][] = [];
  let k = 0;
  for (const chain of done) {
    const pts: Pt[] = [];
    for (const r of chain.rows) {
      const shift = ((k++ % 3) / 3) * stitchLength;
      pushRow(pts, r.a, r.b, stitchLength, shift);
    }
    runs.push(pts.map((p) => rotate(p, angle)));
  }
  return nearestOrder(runs, from);
}

/** Visit runs nearest-first; a run may be walked backwards when its far end is closer. */
function nearestOrder(runs: Pt[][], from?: Pt): Pt[][] {
  if (runs.length < 2) return runs;
  const left = runs.slice();
  const nearest = (e: Pt): { i: number; rev: boolean } => {
    let bi = 0;
    let rev = false;
    let bd = Infinity;
    left.forEach((r, i) => {
      const s = r[0];
      const t = r[r.length - 1];
      const ds = Math.hypot(s.x - e.x, s.y - e.y);
      const dt = Math.hypot(t.x - e.x, t.y - e.y);
      if (ds < bd) {
        bd = ds;
        bi = i;
        rev = false;
      }
      if (dt < bd - 1e-9) {
        bd = dt;
        bi = i;
        rev = true;
      }
    });
    return { i: bi, rev };
  };
  const take = (e: Pt | undefined): Pt[] => {
    if (!e) return left.splice(0, 1)[0];
    const n = nearest(e);
    const r = left.splice(n.i, 1)[0];
    return n.rev ? r.slice().reverse() : r;
  };
  const out: Pt[][] = [take(from)];
  while (left.length) {
    const last = out[out.length - 1];
    out.push(take(last[last.length - 1]));
  }
  return out;
}

/** Add the needle penetrations of one row. Penetrations sit on a global grid (period = stitchLength). */
function pushRow(out: Pt[], a: Pt, b: Pt, len: number, shift: number): void {
  const dir = b.x >= a.x ? 1 : -1;
  const x0 = Math.min(a.x, b.x);
  const x1 = Math.max(a.x, b.x);
  const inner: number[] = [];
  let g = Math.ceil((x0 - shift) / len) * len + shift;
  for (; g < x1; g += len) {
    if (g - x0 > 0.4 && x1 - g > 0.4) inner.push(g);
  }
  if (dir < 0) inner.reverse();
  out.push(a);
  for (const x of inner) out.push({ x, y: a.y });
  out.push(b);
}

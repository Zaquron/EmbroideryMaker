import { dist, pointInRings, subdivide } from './geometry';
import type { FillRule, Path, Pt } from './types';

interface Hit {
  ring: Pt[];
  cum: number[];
  total: number;
  s: number; // arc-length position of the nearest point
  d: number; // distance from the query point to the ring
  pt: Pt;
}

function nearestOnRing(ring: Pt[], p: Pt): Hit {
  const n = ring.length;
  const cum = new Array<number>(n);
  let acc = 0;
  let best = { d: Infinity, s: 0, pt: ring[0] };
  for (let i = 0; i < n; i++) {
    cum[i] = acc;
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    const q = { x: a.x + t * dx, y: a.y + t * dy };
    const d = dist(p, q);
    if (d < best.d) best = { d, s: acc + t * Math.sqrt(l2), pt: q };
    acc += Math.sqrt(l2);
  }
  return { ring, cum, total: acc, ...best };
}

/** Vertices strictly between arc positions sa and sb when walking in direction dir (+1 / -1). */
function walk(h: Hit, sa: number, sb: number, dir: 1 | -1): Pt[] {
  const L = h.total;
  const span = dir > 0 ? (sb - sa + L) % L : (sa - sb + L) % L;
  const found: { off: number; p: Pt }[] = [];
  for (let i = 0; i < h.ring.length; i++) {
    const off = dir > 0 ? (h.cum[i] - sa + L) % L : (sa - h.cum[i] + L) % L;
    if (off > 1e-9 && off < span) found.push({ off, p: h.ring[i] });
  }
  found.sort((x, y) => x.off - y.off);
  return found.map((f) => f.p);
}

const MAX_ATTACH = 1.5; // mm: both ends must be this close to the same outline
const MAX_ROUTE = 160; // mm: longest edge walk we accept instead of a jump

/**
 * A hidden travel path along the outline of a filled shape from `a` to `b`, so the machine does not
 * have to jump across holes or gaps (a jump leaves a loose thread that must be cut by hand).
 * Returns the intermediate points (excluding a, including b), or null when no outline fits.
 */
export function routeAlongOutline(paths: Path[], a: Pt, b: Pt): Pt[] | null {
  let best: { pts: Pt[]; len: number } | null = null;
  for (const path of paths) {
    if (path.pts.length < 3) continue;
    const ha = nearestOnRing(path.pts, a);
    if (ha.d > MAX_ATTACH) continue;
    const hb = nearestOnRing(path.pts, b);
    if (hb.d > MAX_ATTACH) continue;
    const L = ha.total;
    const fwd = (hb.s - ha.s + L) % L;
    const dir: 1 | -1 = fwd <= L - fwd ? 1 : -1;
    const len = dir > 0 ? fwd : L - fwd;
    if (len > MAX_ROUTE) continue;
    if (!best || len < best.len) {
      const mid = walk(ha, ha.s, hb.s, dir);
      best = { len, pts: [ha.pt, ...mid, hb.pt] };
    }
  }
  if (!best) return null;
  const dense = subdivide(best.pts, false, 3);
  dense.push(b);
  return dense;
}

function insideLine(rings: Pt[][], a: Pt, b: Pt, rule: FillRule): boolean {
  const len = dist(a, b);
  const margin = 0.8; // endpoints sit on the outline, so ignore the first and last bit
  for (let along = 0; along <= len; along += 0.4) {
    if (along < margin || len - along < margin) continue;
    const t = along / len;
    if (!pointInRings({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, rings, rule)) return false;
  }
  return true;
}

const ringsOf = (paths: Path[]): Pt[][] => paths.filter((p) => p.pts.length >= 3).map((p) => p.pts);

/**
 * A straight travel path from a to b if it stays inside the filled shape (so it ends up hidden
 * in the fill), otherwise null.
 */
export function routeInside(paths: Path[], a: Pt, b: Pt, rule: FillRule = 'evenodd'): Pt[] | null {
  if (dist(a, b) > MAX_ROUTE || !insideLine(ringsOf(paths), a, b, rule)) return null;
  return subdivide([a, b], false, 3).slice(1);
}

function pointAtArc(h: Hit, s: number): Pt {
  const L = h.total;
  const ss = ((s % L) + L) % L;
  let i = 0;
  for (let k = 0; k < h.cum.length; k++) {
    if (h.cum[k] <= ss) i = k;
    else break;
  }
  const a = h.ring[i];
  const b = h.ring[(i + 1) % h.ring.length];
  const end = i + 1 < h.cum.length ? h.cum[i + 1] : L;
  const seg = end - h.cum[i];
  const t = seg === 0 ? 0 : (ss - h.cum[i]) / seg;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/**
 * Walk along the outline next to one end until a straight hop through the solid area reaches the
 * other end. Handles the case where the two ends lie on different outlines (outer edge vs. hole).
 */
export function routeViaOutline(paths: Path[], a: Pt, b: Pt, rule: FillRule = 'evenodd'): Pt[] | null {
  const rings = ringsOf(paths);
  let best: { len: number; pts: Pt[] } | null = null;
  const attempt = (from: Pt, to: Pt, reversed: boolean) => {
    for (const path of paths) {
      if (path.pts.length < 3) continue;
      const h = nearestOnRing(path.pts, from);
      if (h.d > MAX_ATTACH) continue;
      for (let off = 2; off <= h.total / 2 + 2 && off <= MAX_ROUTE; off += 2) {
        for (const dir of [1, -1] as const) {
          const sc = (((h.s + dir * off) % h.total) + h.total) % h.total;
          const c = pointAtArc(h, sc);
          const total = off + dist(c, to);
          if (best && total >= best.len) continue;
          if (total > MAX_ROUTE || !insideLine(rings, c, to, rule)) continue;
          const mid = walk(h, h.s, sc, dir);
          best = {
            len: total,
            pts: reversed ? [c, ...mid.reverse(), h.pt, b] : [h.pt, ...mid, c, b],
          };
        }
      }
    }
  };
  attempt(a, b, false); // walk next to a, then cross to b
  attempt(b, a, true); // cross from a, then walk next to b
  if (!best) return null;
  return subdivide([a, ...(best as { pts: Pt[] }).pts], false, 3).slice(1);
}

// ---------------------------------------------------------------------------------------------
// Interior route: shortest path through the solid area, kept away from the outline, so travel
// stitches stay inside the fill instead of running around the edge.

interface Grid {
  x0: number;
  y0: number;
  cs: number;
  w: number;
  h: number;
  /** distance to the outline in mm for cells inside the shape, 0 outside */
  dist: Float32Array;
}

const gridCache = new WeakMap<Path[], Map<string, Grid>>();

function buildGrid(paths: Path[], rule: FillRule): Grid | null {
  const rings = ringsOf(paths);
  if (!rings.length) return null;
  let xa = Infinity, ya = Infinity, xb = -Infinity, yb = -Infinity;
  for (const r of rings) for (const p of r) {
    xa = Math.min(xa, p.x); xb = Math.max(xb, p.x);
    ya = Math.min(ya, p.y); yb = Math.max(yb, p.y);
  }
  let cs = 0.4;
  while (((xb - xa) / cs + 6) * ((yb - ya) / cs + 6) > 700_000) cs *= 1.25;
  const x0 = xa - 2 * cs;
  const y0 = ya - 2 * cs;
  const w = Math.ceil((xb - xa) / cs) + 5;
  const h = Math.ceil((yb - ya) / cs) + 5;
  const inside = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) {
    const y = y0 + (j + 0.5) * cs;
    const cr: { x: number; w: number }[] = [];
    for (const r of rings) {
      for (let i = 0, k = r.length - 1; i < r.length; k = i++) {
        const a = r[i];
        const b = r[k];
        if (a.y <= y !== b.y <= y) cr.push({ x: a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x), w: b.y > a.y ? 1 : -1 });
      }
    }
    cr.sort((p, q) => p.x - q.x);
    let wind = 0;
    for (let n = 0; n + 1 < cr.length; n++) {
      wind += cr[n].w;
      const on = rule === 'nonzero' ? wind !== 0 : (n & 1) === 0;
      if (!on) continue;
      const i0 = Math.max(0, Math.ceil((cr[n].x - x0) / cs - 0.5));
      const i1 = Math.min(w - 1, Math.floor((cr[n + 1].x - x0) / cs - 0.5));
      for (let i = i0; i <= i1; i++) inside[j * w + i] = 1;
    }
  }
  // chamfer distance transform (3-4), cells outside = 0
  const big = 1e6;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = inside[i] ? big : 0;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const k = j * w + i;
    if (!d[k]) continue;
    let v = d[k];
    if (i > 0) v = Math.min(v, d[k - 1] + 3);
    if (j > 0) {
      v = Math.min(v, d[k - w] + 3);
      if (i > 0) v = Math.min(v, d[k - w - 1] + 4);
      if (i < w - 1) v = Math.min(v, d[k - w + 1] + 4);
    }
    d[k] = v;
  }
  for (let j = h - 1; j >= 0; j--) for (let i = w - 1; i >= 0; i--) {
    const k = j * w + i;
    if (!d[k]) continue;
    let v = d[k];
    if (i < w - 1) v = Math.min(v, d[k + 1] + 3);
    if (j < h - 1) {
      v = Math.min(v, d[k + w] + 3);
      if (i < w - 1) v = Math.min(v, d[k + w + 1] + 4);
      if (i > 0) v = Math.min(v, d[k + w - 1] + 4);
    }
    d[k] = v;
  }
  for (let i = 0; i < d.length; i++) d[i] = d[i] ? ((d[i] - 1.5) / 3) * cs : 0; // ≈ mm to the nearest outside cell centre
  return { x0, y0, cs, w, h, dist: d };
}

class MinHeap {
  private k: number[] = [];
  private v: number[] = [];
  get size(): number { return this.k.length; }
  push(key: number, val: number): void {
    let i = this.k.length;
    this.k.push(key);
    this.v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.k[p] <= key) break;
      this.k[i] = this.k[p]; this.v[i] = this.v[p];
      i = p;
    }
    this.k[i] = key; this.v[i] = val;
  }
  pop(): number {
    const top = this.v[0];
    const key = this.k.pop()!;
    const val = this.v.pop()!;
    const n = this.k.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && this.k[c + 1] < this.k[c]) c++;
        if (this.k[c] >= key) break;
        this.k[i] = this.k[c]; this.v[i] = this.v[c];
        i = c;
      }
      this.k[i] = key; this.v[i] = val;
    }
    return top;
  }
}

/**
 * Shortest path from a to b through the solid area, preferring cells away from the outline.
 * Returns intermediate points (excluding a, including b) or null when a and b are not connected.
 */
export function routeGrid(paths: Path[], a: Pt, b: Pt, rule: FillRule = 'evenodd', maxLen = 160): Pt[] | null {
  let per = gridCache.get(paths);
  if (!per) gridCache.set(paths, (per = new Map()));
  let g = per.get(rule);
  if (g === undefined) {
    g = buildGrid(paths, rule) ?? undefined;
    if (g) per.set(rule, g);
  }
  if (!g) return null;
  const { x0, y0, cs, w, h, dist } = g;
  for (const minD of [0.55, 0.3, 0.12]) {
    const snap = (p: Pt): number => {
      const ci = Math.round((p.x - x0) / cs - 0.5);
      const cj = Math.round((p.y - y0) / cs - 0.5);
      let best = -1;
      let bd = Infinity;
      const R = Math.ceil(3 / cs);
      for (let j = Math.max(0, cj - R); j <= Math.min(h - 1, cj + R); j++) {
        for (let i = Math.max(0, ci - R); i <= Math.min(w - 1, ci + R); i++) {
          const k = j * w + i;
          if (dist[k] < minD) continue;
          const dd = (i - ci) ** 2 + (j - cj) ** 2;
          if (dd < bd) { bd = dd; best = k; }
        }
      }
      return best;
    };
    const s = snap(a);
    const t = snap(b);
    if (s < 0 || t < 0) continue;
    const gs = new Float64Array(w * h).fill(Infinity);
    const closed = new Uint8Array(w * h);
    const prev = new Int32Array(w * h).fill(-1);
    const heap = new MinHeap();
    const tx = t % w, ty = (t / w) | 0;
    const hfun = (k: number) => Math.hypot((k % w) - tx, ((k / w) | 0) - ty);
    gs[s] = 0;
    heap.push(hfun(s), s);
    let found = false;
    const limit = maxLen / cs;
    while (heap.size) {
      const k = heap.pop();
      if (closed[k]) continue; // stale heap entry
      closed[k] = 1;
      if (k === t) { found = true; break; }
      const ki = k % w, kj = (k / w) | 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ni = ki + di, nj = kj + dj;
        if (ni < 0 || nj < 0 || ni >= w || nj >= h) continue;
        const nk = nj * w + ni;
        if (dist[nk] < minD || closed[nk]) continue;
        // keep to the middle of narrow bands, but do not detour for it
        const pen = dist[nk] < 1.6 ? 0.6 * (1 - dist[nk] / 1.6) : 0;
        const c = gs[k] + (di && dj ? 1.4142 : 1) * (1 + pen);
        if (c < gs[nk] && c < limit * 1.5) {
          gs[nk] = c;
          prev[nk] = k;
          heap.push(c + hfun(nk), nk);
        }
      }
    }
    if (!found) continue;
    const cells: Pt[] = [];
    for (let k = t; k >= 0; k = prev[k]) cells.push({ x: x0 + ((k % w) + 0.5) * cs, y: y0 + (((k / w) | 0) + 0.5) * cs });
    cells.reverse();
    // string pulling: skip cells while the straight line stays inside the allowed area
    const ok = (p: Pt, q: Pt): boolean => {
      const len = dist2(p, q);
      for (let u = 0; u <= len; u += cs * 0.5) {
        const f = len ? u / len : 0;
        const ci = Math.floor((p.x + (q.x - p.x) * f - x0) / cs);
        const cj = Math.floor((p.y + (q.y - p.y) * f - y0) / cs);
        if (ci < 0 || cj < 0 || ci >= w || cj >= h || dist[cj * w + ci] < minD) return false;
      }
      return true;
    };
    const simp: Pt[] = [cells[0]];
    let i = 0;
    while (i < cells.length - 1) {
      let j = Math.min(cells.length - 1, i + 60);
      while (j > i + 1 && !ok(cells[i], cells[j])) j--;
      simp.push(cells[j]);
      i = j;
    }
    // a and b sit on the outline: the first and last hop are short and not tested
    const pts: Pt[] = [a, ...simp, b];
    let len = 0;
    for (let n = 1; n < pts.length; n++) len += dist2(pts[n - 1], pts[n]);
    if (len > maxLen) continue;
    return subdivide(pts, false, 3).slice(1);
  }
  return null;
}

const dist2 = (p: Pt, q: Pt): number => Math.hypot(q.x - p.x, q.y - p.y);

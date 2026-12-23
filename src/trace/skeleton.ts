import { edt2 } from './morph';

export interface Line {
  /** Centre-line in pixel coordinates (pixel centres are at +0.5). */
  pts: { x: number; y: number }[];
  closed: boolean;
  /** Typical stroke thickness in pixels. */
  thickness: number;
}

/** Zhang-Suen thinning. Returns a 1-pixel wide skeleton. */
export function thin(mask: Uint8Array, w: number, h: number): Uint8Array {
  const W = w + 2;
  const g = new Uint8Array(W * (h + 2));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[(y + 1) * W + x + 1] = mask[y * w + x];
  const offs = [-W, -W + 1, 1, W + 1, W, W - 1, -1, -W - 1]; // N NE E SE S SW W NW
  const stamp = new Int32Array(g.length);
  let round = 0;
  let cand: number[] = [];
  for (let y = 1; y <= h; y++) for (let x = 1; x <= w; x++) {
    const p = y * W + x;
    if (!g[p]) continue;
    for (const o of offs) if (!g[p + o]) {
      cand.push(p);
      break;
    }
  }
  for (;;) {
    let changed = false;
    for (let sub = 0; sub < 2; sub++) {
      round++;
      const del: number[] = [];
      for (const p of cand) {
        if (!g[p]) continue;
        const n = offs.map((o) => g[p + o]);
        const B = n[0] + n[1] + n[2] + n[3] + n[4] + n[5] + n[6] + n[7];
        if (B < 2 || B > 6) continue;
        let A = 0;
        for (let i = 0; i < 8; i++) if (!n[i] && n[(i + 1) & 7]) A++;
        if (A !== 1) continue;
        if (sub === 0) {
          if (n[0] && n[2] && n[4]) continue;
          if (n[2] && n[4] && n[6]) continue;
        } else {
          if (n[0] && n[2] && n[6]) continue;
          if (n[0] && n[4] && n[6]) continue;
        }
        del.push(p);
      }
      if (!del.length) continue;
      changed = true;
      for (const p of del) g[p] = 0;
      const next: number[] = [];
      for (const p of cand) if (g[p] && stamp[p] !== round) {
        stamp[p] = round;
        next.push(p);
      }
      for (const p of del) for (const o of offs) {
        const q = p + o;
        if (g[q] && stamp[q] !== round) {
          stamp[q] = round;
          next.push(q);
        }
      }
      cand = next;
    }
    if (!changed) break;
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = g[(y + 1) * W + x + 1];
  return out;
}

interface Chain {
  pts: { x: number; y: number }[];
  a: number;
  b: number;
  alive: boolean;
}

const N8: [number, number][] = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];

/**
 * Turn a skeleton into centre-line polylines.
 * `mask` is the (thin) shape the skeleton came from, used to measure thickness.
 * Spurs shorter than `spur` px are pruned, lines shorter than `minLen` px dropped.
 */
export function skeletonLines(skel: Uint8Array, mask: Uint8Array, w: number, h: number, spur: number, minLen: number): Line[] {
  const deg = new Uint8Array(w * h);
  const nb = (p: number): number[] => {
    const x = p % w;
    const y = (p / w) | 0;
    const r: number[] = [];
    for (const [dx, dy] of N8) {
      const xx = x + dx;
      const yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < w && yy < h && skel[yy * w + xx]) r.push(yy * w + xx);
    }
    return r;
  };
  // crossing number: 1 = end point, 2 = ordinary line pixel (also on stair steps), >= 3 = branch point
  for (let p = 0; p < skel.length; p++) {
    if (!skel[p]) continue;
    const x = p % w;
    const y = (p / w) | 0;
    const v = N8.map(([dx, dy]) => {
      const xx = x + dx;
      const yy = y + dy;
      return xx >= 0 && yy >= 0 && xx < w && yy < h && skel[yy * w + xx] ? 1 : 0;
    });
    let c = 0;
    for (let i = 0; i < 8; i++) if (!v[i] && v[(i + 1) & 7]) c++;
    deg[p] = v.some((q) => q) ? Math.max(1, c) : 0; // 0 = isolated pixel
  }

  // node clusters: pixels with degree != 2, 8-connected ones are one node
  const cluster = new Int32Array(w * h).fill(-1);
  const nodes: { x: number; y: number; n: number }[] = [];
  for (let p = 0; p < skel.length; p++) {
    if (!skel[p] || deg[p] === 2 || deg[p] === 0 || cluster[p] >= 0) continue;
    const id = nodes.length;
    const nd = { x: 0, y: 0, n: 0 };
    const st = [p];
    cluster[p] = id;
    while (st.length) {
      const q = st.pop()!;
      nd.x += (q % w) + 0.5;
      nd.y += ((q / w) | 0) + 0.5;
      nd.n++;
      for (const r of nb(q)) if (deg[r] !== 2 && deg[r] !== 0 && cluster[r] < 0) {
        cluster[r] = id;
        st.push(r);
      }
    }
    nd.x /= nd.n;
    nd.y /= nd.n;
    nodes.push(nd);
  }

  const visited = new Uint8Array(w * h);
  const adjacent = (a: number, b: number): boolean => Math.abs((a % w) - (b % w)) <= 1 && Math.abs(((a / w) | 0) - ((b / w) | 0)) <= 1;
  /**
   * Next pixel when walking along the skeleton. Neighbours that touch the previous pixel are stair-step
   * duplicates and are skipped (marked as used) when a pixel further ahead exists.
   */
  const stepFrom = (cur: number, prev: number): number => {
    const cand = nb(cur).filter((r) => r !== prev && !visited[r]);
    if (!cand.length) return -1;
    const ahead = cand.filter((r) => !adjacent(r, prev));
    if (ahead.length) {
      for (const r of cand) if (adjacent(r, prev) && cluster[r] < 0) visited[r] = 1;
      return ahead[0];
    }
    return cand[0];
  };
  const chains: Chain[] = [];
  const pt = (p: number) => ({ x: (p % w) + 0.5, y: ((p / w) | 0) + 0.5 });
  const loops: { x: number; y: number }[][] = [];

  for (let p = 0; p < skel.length; p++) {
    if (!skel[p] || cluster[p] < 0) continue;
    for (const q0 of nb(p)) {
      if (cluster[q0] >= 0) continue; // node-to-node, inside the cluster
      if (visited[q0]) continue;
      const pts = [{ x: nodes[cluster[p]].x, y: nodes[cluster[p]].y }];
      let prev = p;
      let cur = q0;
      let end = -1;
      while (cur >= 0) {
        if (cluster[cur] >= 0) {
          end = cluster[cur];
          break;
        }
        if (visited[cur]) break;
        visited[cur] = 1;
        pts.push(pt(cur));
        const next = stepFrom(cur, prev);
        prev = cur;
        cur = next;
      }
      if (end >= 0) {
        pts.push({ x: nodes[end].x, y: nodes[end].y });
        chains.push({ pts, a: cluster[p], b: end, alive: true });
      }
    }
  }
  // closed loops without any node
  for (let p = 0; p < skel.length; p++) {
    if (!skel[p] || visited[p] || cluster[p] >= 0) continue;
    const pts: { x: number; y: number }[] = [];
    let prev = -1;
    let cur = p;
    while (cur >= 0 && !visited[cur]) {
      visited[cur] = 1;
      pts.push(pt(cur));
      const next = stepFrom(cur, prev);
      prev = cur;
      cur = next < 0 || visited[next] ? -1 : next;
    }
    if (pts.length >= 4) loops.push(pts);
  }

  const len = (pts: { x: number; y: number }[]): number => {
    let s = 0;
    for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    return s;
  };

  // prune spurs (end -> junction, short) until stable
  for (let guard = 0; guard < 8; guard++) {
    const degOf = new Map<number, number>();
    for (const c of chains) if (c.alive) {
      degOf.set(c.a, (degOf.get(c.a) ?? 0) + 1);
      degOf.set(c.b, (degOf.get(c.b) ?? 0) + 1);
    }
    let removed = false;
    for (const c of chains) {
      if (!c.alive) continue;
      const da = degOf.get(c.a) ?? 0;
      const db = degOf.get(c.b) ?? 0;
      if (((da === 1 && db >= 3) || (db === 1 && da >= 3)) && len(c.pts) < spur) {
        c.alive = false;
        removed = true;
      }
    }
    if (!removed) break;
  }

  // join chains through nodes of degree 2
  const closedChains: Chain[] = [];
  for (let guard = 0; guard < 64; guard++) {
    const ends = new Map<number, { c: Chain; end: 'a' | 'b' }[]>();
    for (const c of chains) if (c.alive) {
      (ends.get(c.a) ?? ends.set(c.a, []).get(c.a)!).push({ c, end: 'a' });
      (ends.get(c.b) ?? ends.set(c.b, []).get(c.b)!).push({ c, end: 'b' });
    }
    const touched = new Set<Chain>();
    let joined = false;
    for (const [node, list] of ends) {
      if (list.length !== 2) continue;
      const [e1, e2] = list;
      if (e1.c === e2.c) {
        if (!touched.has(e1.c)) {
          e1.c.alive = false;
          closedChains.push(e1.c);
          touched.add(e1.c);
        }
        continue;
      }
      if (touched.has(e1.c) || touched.has(e2.c)) continue;
      const orient = (c: Chain, endsAt: 'a' | 'b') => (endsAt === 'b' ? { pts: c.pts, other: c.a } : { pts: [...c.pts].reverse(), other: c.b });
      const A = orient(e1.c, e1.end); // ends at node
      const B = orient(e2.c, e2.end === 'a' ? 'b' : 'a'); // starts at node
      e1.c.pts = [...A.pts, ...B.pts.slice(1)];
      e1.c.a = A.other;
      e1.c.b = B.other;
      e2.c.alive = false;
      touched.add(e1.c);
      touched.add(e2.c);
      joined = true;
      void node;
    }
    if (!joined) break;
  }

  // thickness from the distance transform of the source shape
  const d2 = edt2(mask.map((v) => (v ? 0 : 1)) as Uint8Array, w, h);
  const thick = (pts: { x: number; y: number }[]): number => {
    const v: number[] = [];
    for (const q of pts) {
      const i = Math.min(h - 1, Math.max(0, Math.floor(q.y))) * w + Math.min(w - 1, Math.max(0, Math.floor(q.x)));
      v.push(Math.sqrt(d2[i]) * 2 - 1);
    }
    v.sort((a, b) => a - b);
    return Math.max(1, v[Math.floor(v.length / 2)] ?? 1);
  };

  const out: Line[] = [];
  for (const c of chains) if (c.alive && len(c.pts) >= minLen) out.push({ pts: c.pts, closed: false, thickness: thick(c.pts) });
  for (const c of closedChains) if (len(c.pts) >= minLen) out.push({ pts: c.pts.slice(0, -1), closed: true, thickness: thick(c.pts) });
  for (const l of loops) if (len(l) >= minLen) out.push({ pts: l, closed: true, thickness: thick(l) });
  return out;
}

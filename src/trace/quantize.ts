import { rgbHex, srgbToLab } from './color';
import type { RGBAImage } from './types';

export interface InkColor {
  color: string;
  /** Pixel count of this colour. */
  count: number;
}

export interface Quantized {
  /** Per pixel: 0..n-1 = ink colour (sorted by size, biggest first), 255 = background. */
  labels: Uint8Array;
  ink: InkColor[];
  background: string | null;
}

export interface QuantizeOptions {
  /** Maximum number of ink colours (background excluded). */
  colors: number;
  removeBackground: boolean;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const d2 = (a: ArrayLike<number>, ao: number, b: ArrayLike<number>, bo: number): number => {
  const x = a[ao] - b[bo];
  const y = a[ao + 1] - b[bo + 1];
  const z = a[ao + 2] - b[bo + 2];
  return x * x + y * y + z * z;
};

/** Distance from point p to segment ab (Lab), plus the position t along it. */
function segDist(p: number[], a: number[], b: number[]): { d: number; t: number } {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const L = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
  const t = L > 0 ? Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / L)) : 0;
  const q = [a[0] + ab[0] * t - p[0], a[1] + ab[1] * t - p[1], a[2] + ab[2] * t - p[2]];
  return { d: Math.hypot(q[0], q[1], q[2]), t };
}

const MERGE_DE = 9;
const MIXTURE_DE = 10;

/**
 * Reduce the picture to a few flat colours.
 * k-means in Lab, then: near-identical clusters are merged, anti-aliasing / blend clusters (colours that only
 * occur on the border between two other colours) are dropped, the background is detected from the image border.
 */
export function quantize(img: RGBAImage, opt: QuantizeOptions): Quantized {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const rgb = new Uint8Array(n * 3);
  const lab = new Float32Array(n * 3);
  const tmp = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const a = data[i * 4 + 3] / 255;
    const r = data[i * 4] * a + 255 * (1 - a);
    const g = data[i * 4 + 1] * a + 255 * (1 - a);
    const b = data[i * 4 + 2] * a + 255 * (1 - a);
    rgb[i * 3] = r;
    rgb[i * 3 + 1] = g;
    rgb[i * 3 + 2] = b;
    srgbToLab(r, g, b, tmp);
    lab[i * 3] = tmp[0];
    lab[i * 3 + 1] = tmp[1];
    lab[i * 3 + 2] = tmp[2];
  }

  // ---- k-means on a sample
  const K = Math.max(2, Math.min(12, Math.round(opt.colors) + (opt.removeBackground ? 1 : 0) + 2));
  const step = Math.max(1, Math.floor(n / 60000));
  const sample: number[] = [];
  for (let i = 0; i < n; i += step) sample.push(i);
  const rand = rng(12345);
  const cent = new Float32Array(K * 3);
  const first = sample[Math.floor(rand() * sample.length)];
  cent.set(lab.subarray(first * 3, first * 3 + 3), 0);
  const best = new Float32Array(sample.length).fill(Infinity);
  let kk = 1;
  for (; kk < K; kk++) {
    let sum = 0;
    for (let s = 0; s < sample.length; s++) {
      const dd = d2(lab, sample[s] * 3, cent, (kk - 1) * 3);
      if (dd < best[s]) best[s] = dd;
      sum += best[s];
    }
    if (sum <= 1e-6) break;
    let r = rand() * sum;
    let pick = sample.length - 1;
    for (let s = 0; s < sample.length; s++) {
      r -= best[s];
      if (r <= 0) {
        pick = s;
        break;
      }
    }
    cent.set(lab.subarray(sample[pick] * 3, sample[pick] * 3 + 3), kk * 3);
  }
  const k0 = kk;
  const assign = new Int32Array(sample.length);
  for (let it = 0; it < 16; it++) {
    const sums = new Float64Array(k0 * 3);
    const cnt = new Int32Array(k0);
    let moved = 0;
    for (let s = 0; s < sample.length; s++) {
      let bi = 0;
      let bd = Infinity;
      for (let c = 0; c < k0; c++) {
        const dd = d2(lab, sample[s] * 3, cent, c * 3);
        if (dd < bd) {
          bd = dd;
          bi = c;
        }
      }
      if (assign[s] !== bi) moved++;
      assign[s] = bi;
      cnt[bi]++;
      sums[bi * 3] += lab[sample[s] * 3];
      sums[bi * 3 + 1] += lab[sample[s] * 3 + 1];
      sums[bi * 3 + 2] += lab[sample[s] * 3 + 2];
    }
    for (let c = 0; c < k0; c++) if (cnt[c]) for (let j = 0; j < 3; j++) cent[c * 3 + j] = sums[c * 3 + j] / cnt[c];
    if (!moved && it > 0) break;
  }

  // ---- label every pixel
  const raw = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let bi = 0;
    let bd = Infinity;
    for (let c = 0; c < k0; c++) {
      const dd = d2(lab, i * 3, cent, c * 3);
      if (dd < bd) {
        bd = dd;
        bi = c;
      }
    }
    raw[i] = bi;
  }

  // ---- cluster bookkeeping (merging is done on a mapping table, pixels are relabelled once at the end)
  const cl: { lab: number[]; count: number; alive: boolean }[] = [];
  for (let c = 0; c < k0; c++) cl.push({ lab: [cent[c * 3], cent[c * 3 + 1], cent[c * 3 + 2]], count: 0, alive: true });
  for (let i = 0; i < n; i++) cl[raw[i]].count++;
  const map = Array.from({ length: k0 }, (_, i) => i); // original cluster -> current cluster
  for (const c of cl) if (!c.count) c.alive = false;

  const find = (c: number): number => {
    while (map[c] !== c) c = map[c];
    return c;
  };
  const merge = (a: number, b: number): void => {
    const A = cl[a];
    const B = cl[b];
    const tot = A.count + B.count;
    for (let j = 0; j < 3; j++) A.lab[j] = (A.lab[j] * A.count + B.lab[j] * B.count) / Math.max(1, tot);
    A.count = tot;
    B.alive = false;
    map[b] = a;
  };
  const alive = (): number[] => cl.map((_, i) => i).filter((i) => cl[i].alive);
  const dist = (a: number, b: number): number => Math.hypot(cl[a].lab[0] - cl[b].lab[0], cl[a].lab[1] - cl[b].lab[1], cl[a].lab[2] - cl[b].lab[2]);

  // 1) merge near-identical clusters
  for (;;) {
    const al = alive();
    let ba = -1;
    let bb = -1;
    let bd = MERGE_DE;
    for (let i = 0; i < al.length; i++) for (let j = i + 1; j < al.length; j++) {
      const dd = dist(al[i], al[j]);
      if (dd < bd) {
        bd = dd;
        ba = al[i];
        bb = al[j];
      }
    }
    if (ba < 0) break;
    if (cl[ba].count < cl[bb].count) [ba, bb] = [bb, ba];
    merge(ba, bb);
  }

  // 2) drop anti-aliasing clusters: lie between two other colours and sit next to both
  const dropped = new Set<number>();
  const W5 = (c: number): number => {
    // fraction of this cluster's pixels whose 7x7 window shows both i and j, for the best candidate pair
    const al = alive().filter((x) => x !== c && !dropped.has(x));
    if (al.length < 2) return 0;
    const cand: [number, number][] = [];
    for (let i = 0; i < al.length; i++) for (let j = i + 1; j < al.length; j++) {
      const s = segDist(cl[c].lab, cl[al[i]].lab, cl[al[j]].lab);
      if (s.d < MIXTURE_DE && s.t > 0.1 && s.t < 0.9) cand.push([al[i], al[j]]);
    }
    if (!cand.length) return 0;
    const masks = new Map<number, number>();
    let total = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (find(raw[p]) !== c) continue;
      total++;
      let mk = 0;
      for (let dy = -3; dy <= 3; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -3; dx <= 3; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          mk |= 1 << find(raw[yy * w + xx]);
        }
      }
      masks.set(mk, (masks.get(mk) ?? 0) + 1);
    }
    let bestF = 0;
    for (const [i, j] of cand) {
      const need = (1 << i) | (1 << j);
      let c2 = 0;
      for (const [mk, cnt] of masks) if ((mk & need) === need) c2 += cnt;
      bestF = Math.max(bestF, c2 / Math.max(1, total));
    }
    return bestF;
  };
  const order = alive().sort((a, b) => cl[a].count - cl[b].count);
  for (const c of order) {
    if (alive().length <= 2) break;
    if (W5(c) > 0.6) {
      dropped.add(c);
      cl[c].alive = false;
    }
  }

  // ---- final relabel: dropped clusters go to the nearest living colour
  const living = alive();
  const labelOf = new Int32Array(k0).fill(-1);
  for (let c = 0; c < k0; c++) {
    const r = find(c);
    if (cl[r].alive) labelOf[c] = r;
  }
  const pixelLab = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    let r = labelOf[raw[i]];
    if (r < 0) {
      let bd = Infinity;
      for (const c of living) {
        const dd = d2(lab, i * 3, cl[c].lab, 0);
        if (dd < bd) {
          bd = dd;
          r = c;
        }
      }
    }
    pixelLab[i] = r;
  }

  // ---- background = the colour that dominates the image border
  let bg = -1;
  if (opt.removeBackground) {
    const hist = new Map<number, number>();
    let tot = 0;
    const B = 3;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (x >= B && y >= B && x < w - B && y < h - B) continue;
      tot++;
      hist.set(pixelLab[y * w + x], (hist.get(pixelLab[y * w + x]) ?? 0) + 1);
    }
    let bc = 0;
    for (const [c, v] of hist) if (v > bc) {
      bc = v;
      bg = c;
    }
    if (bc < tot * 0.3) bg = -1;
  }

  // ---- keep at most `colors` ink colours: merge the closest pairs
  const counts = new Map<number, number>();
  for (let i = 0; i < n; i++) counts.set(pixelLab[i], (counts.get(pixelLab[i]) ?? 0) + 1);
  const inkIds = (): number[] => living.filter((c) => c !== bg && (counts.get(c) ?? 0) > 0);
  const remap = new Map<number, number>();
  const finalOf = (c: number): number => {
    while (remap.has(c)) c = remap.get(c)!;
    return c;
  };
  for (;;) {
    const ids = inkIds().filter((c) => !remap.has(c));
    if (ids.length <= Math.max(1, Math.round(opt.colors))) break;
    let ba = -1;
    let bb = -1;
    let bd = Infinity;
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const dd = dist(ids[i], ids[j]);
      if (dd < bd) {
        bd = dd;
        ba = ids[i];
        bb = ids[j];
      }
    }
    if ((counts.get(ba) ?? 0) < (counts.get(bb) ?? 0)) [ba, bb] = [bb, ba];
    const A = cl[ba];
    const B = cl[bb];
    const tot = (counts.get(ba) ?? 0) + (counts.get(bb) ?? 0);
    for (let j = 0; j < 3; j++) A.lab[j] = (A.lab[j] * (counts.get(ba) ?? 0) + B.lab[j] * (counts.get(bb) ?? 0)) / Math.max(1, tot);
    counts.set(ba, tot);
    counts.set(bb, 0);
    remap.set(bb, ba);
  }

  const ids = inkIds().filter((c) => !remap.has(c)).sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0));
  const slot = new Map<number, number>();
  ids.forEach((c, i) => slot.set(c, i));

  // ---- thin strokes only half cover their pixels: pixels that are at least ~1/3 ink (on the line between the
  // background and an ink colour) count as ink, otherwise pen lines break up
  if (bg >= 0 && ids.length) {
    const bl = cl[bg].lab;
    const pl = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      if (pixelLab[i] !== bg) continue;
      pl[0] = lab[i * 3];
      pl[1] = lab[i * 3 + 1];
      pl[2] = lab[i * 3 + 2];
      if (Math.hypot(pl[0] - bl[0], pl[1] - bl[1], pl[2] - bl[2]) < 6) continue;
      let bc = -1;
      let bd = 9;
      for (const c of ids) {
        const sd = segDist(pl, bl, cl[c].lab);
        if (sd.t >= 0.35 && sd.d < bd) {
          bd = sd.d;
          bc = c;
        }
      }
      if (bc >= 0) pixelLab[i] = bc;
    }
  }
  const labels = new Uint8Array(n);
  const sum = ids.map(() => [0, 0, 0]);
  const num = ids.map(() => 0);
  const bgSum = [0, 0, 0];
  let bgNum = 0;
  for (let i = 0; i < n; i++) {
    const c = pixelLab[i];
    if (c === bg) {
      labels[i] = 255;
      bgSum[0] += rgb[i * 3];
      bgSum[1] += rgb[i * 3 + 1];
      bgSum[2] += rgb[i * 3 + 2];
      bgNum++;
      continue;
    }
    const s = slot.get(finalOf(c))!;
    labels[i] = s;
    sum[s][0] += rgb[i * 3];
    sum[s][1] += rgb[i * 3 + 1];
    sum[s][2] += rgb[i * 3 + 2];
    num[s]++;
  }
  const ink: InkColor[] = ids.map((_, s) => ({ color: rgbHex(sum[s][0] / num[s], sum[s][1] / num[s], sum[s][2] / num[s]), count: num[s] }));
  return { labels, ink, background: bgNum ? rgbHex(bgSum[0] / bgNum, bgSum[1] / bgNum, bgSum[2] / bgNum) : null };
}

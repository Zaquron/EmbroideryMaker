/** Binary-mask helpers (mask: Uint8Array of 0/1, row-major). */

const INF = 1e20;

function edt1d(f: Float32Array, n: number, d: Float32Array, v: Int32Array, z: Float32Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

/** Squared Euclidean distance of every pixel to the nearest seed pixel (seed = 1). INF when there is no seed. */
export function edt2(seed: Uint8Array, w: number, h: number): Float32Array {
  const g = new Float32Array(w * h);
  for (let i = 0; i < g.length; i++) g[i] = seed[i] ? 0 : INF;
  const m = Math.max(w, h);
  const f = new Float32Array(m);
  const d = new Float32Array(m);
  const v = new Int32Array(m);
  const z = new Float32Array(m + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = g[y * w + x];
    edt1d(f, h, d, v, z);
    for (let y = 0; y < h; y++) g[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = g[y * w + x];
    edt1d(f, w, d, v, z);
    for (let x = 0; x < w; x++) g[y * w + x] = d[x];
  }
  return g;
}

const inv = (m: Uint8Array): Uint8Array => {
  const o = new Uint8Array(m.length);
  for (let i = 0; i < m.length; i++) o[i] = m[i] ? 0 : 1;
  return o;
};

/** Keep pixels whose nearest background pixel is at least r away (the image border counts as foreground). */
export function erode(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return m.slice();
  const d = edt2(inv(m), w, h);
  const o = new Uint8Array(m.length);
  const r2 = r * r - 1e-6;
  for (let i = 0; i < m.length; i++) o[i] = m[i] && d[i] >= r2 ? 1 : 0;
  return o;
}

/** Grow the mask by r pixels. */
export function dilate(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return m.slice();
  const d = edt2(m, w, h);
  const o = new Uint8Array(m.length);
  const r2 = r * r + 1e-6;
  for (let i = 0; i < m.length; i++) o[i] = d[i] <= r2 ? 1 : 0;
  return o;
}

/** Removes everything thinner than 2r (thin lines, spikes). */
export const open = (m: Uint8Array, w: number, h: number, r: number): Uint8Array => dilate(erode(m, w, h, r), w, h, r);
/** Fills gaps and slits narrower than 2r. */
export const close = (m: Uint8Array, w: number, h: number, r: number): Uint8Array => erode(dilate(m, w, h, r), w, h, r);

export interface Components {
  label: Int32Array;
  areas: number[];
  touchesBorder: boolean[];
}

/** Connected components of the foreground (conn 8 or 4). Label 0 = background, components are 1-based. */
export function components(m: Uint8Array, w: number, h: number, conn: 4 | 8 = 8): Components {
  const label = new Int32Array(m.length);
  const areas: number[] = [0];
  const touchesBorder: boolean[] = [false];
  const stack = new Int32Array(m.length);
  let n = 0;
  for (let s = 0; s < m.length; s++) {
    if (!m[s] || label[s]) continue;
    n++;
    let sp = 0;
    stack[sp++] = s;
    label[s] = n;
    let area = 0;
    let border = false;
    while (sp) {
      const p = stack[--sp];
      area++;
      const x = p % w;
      const y = (p / w) | 0;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border = true;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          if (conn === 4 && dx && dy) continue;
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (m[q] && !label[q]) {
            label[q] = n;
            stack[sp++] = q;
          }
        }
      }
    }
    areas.push(area);
    touchesBorder.push(border);
  }
  return { label, areas, touchesBorder };
}

/** Remove foreground components smaller than minArea pixels. */
export function removeSmall(m: Uint8Array, w: number, h: number, minArea: number, conn: 4 | 8 = 8): Uint8Array {
  const c = components(m, w, h, conn);
  const o = new Uint8Array(m.length);
  for (let i = 0; i < m.length; i++) if (m[i] && c.areas[c.label[i]] >= minArea) o[i] = 1;
  return o;
}

/** Fill enclosed background holes smaller than minArea pixels. */
export function fillSmallHoles(m: Uint8Array, w: number, h: number, minArea: number): Uint8Array {
  const c = components(inv(m), w, h, 4);
  const o = m.slice();
  for (let i = 0; i < m.length; i++) {
    if (m[i]) continue;
    const l = c.label[i];
    if (!c.touchesBorder[l] && c.areas[l] < minArea) o[i] = 1;
  }
  return o;
}

export const countOn = (m: Uint8Array): number => {
  let n = 0;
  for (let i = 0; i < m.length; i++) n += m[i];
  return n;
};

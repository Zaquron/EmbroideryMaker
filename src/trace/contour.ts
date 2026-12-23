export interface P {
  x: number;
  y: number;
}

/**
 * Sub-pixel outlines of a binary mask: the mask is lightly blurred and cut at 0.5 with marching squares.
 * Returns closed rings in pixel coordinates (pixel centre = +0.5). Use even-odd fill: holes are separate rings.
 */
export function contours(mask: Uint8Array, w: number, h: number, blurPasses = 2): P[][] {
  const Wp = w + 2;
  const Hp = h + 2;
  let f = new Float32Array(Wp * Hp);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) f[(y + 1) * Wp + x + 1] = mask[y * w + x];
  for (let pass = 0; pass < blurPasses; pass++) {
    const t = new Float32Array(f.length);
    for (let y = 0; y < Hp; y++) for (let x = 1; x < Wp - 1; x++) {
      const i = y * Wp + x;
      t[i] = (f[i - 1] + f[i] + f[i + 1]) / 3;
    }
    const u = new Float32Array(f.length);
    for (let y = 1; y < Hp - 1; y++) for (let x = 0; x < Wp; x++) {
      const i = y * Wp + x;
      u[i] = (t[i - Wp] + t[i] + t[i + Wp]) / 3;
    }
    f = u;
  }
  const T = 0.5;
  const n = Wp * Hp * 2;
  const adj1 = new Int32Array(n).fill(-1);
  const adj2 = new Int32Array(n).fill(-1);
  const link = (a: number, b: number): void => {
    if (adj1[a] < 0) adj1[a] = b;
    else adj2[a] = b;
    if (adj1[b] < 0) adj1[b] = a;
    else adj2[b] = a;
  };
  const H = (i: number, j: number): number => (j * Wp + i) * 2; // edge (i,j)-(i+1,j)
  const V = (i: number, j: number): number => (j * Wp + i) * 2 + 1; // edge (i,j)-(i,j+1)
  for (let j = 0; j < Hp - 1; j++) for (let i = 0; i < Wp - 1; i++) {
    const tl = f[j * Wp + i] >= T ? 1 : 0;
    const tr = f[j * Wp + i + 1] >= T ? 1 : 0;
    const br = f[(j + 1) * Wp + i + 1] >= T ? 1 : 0;
    const bl = f[(j + 1) * Wp + i] >= T ? 1 : 0;
    const c = tl * 8 + tr * 4 + br * 2 + bl;
    if (c === 0 || c === 15) continue;
    const top = H(i, j);
    const bottom = H(i, j + 1);
    const left = V(i, j);
    const right = V(i + 1, j);
    switch (c) {
      case 1: case 14: link(left, bottom); break;
      case 2: case 13: link(bottom, right); break;
      case 3: case 12: link(left, right); break;
      case 4: case 11: link(top, right); break;
      case 6: case 9: link(top, bottom); break;
      case 7: case 8: link(left, top); break;
      case 5: case 10: {
        const centre = (f[j * Wp + i] + f[j * Wp + i + 1] + f[(j + 1) * Wp + i + 1] + f[(j + 1) * Wp + i]) / 4 >= T;
        const insideConnected = centre;
        if (c === 5) {
          if (insideConnected) { link(left, top); link(bottom, right); } else { link(top, right); link(left, bottom); }
        } else if (insideConnected) { link(top, right); link(left, bottom); } else { link(left, top); link(bottom, right); }
        break;
      }
    }
  }
  const pos = (id: number): P => {
    const horiz = (id & 1) === 0;
    const cell = id >> 1;
    const i = cell % Wp;
    const j = (cell / Wp) | 0;
    if (horiz) {
      const v0 = f[j * Wp + i];
      const v1 = f[j * Wp + i + 1];
      return { x: i + (T - v0) / (v1 - v0) - 1 + 0.5, y: j - 1 + 0.5 };
    }
    const v0 = f[j * Wp + i];
    const v1 = f[(j + 1) * Wp + i];
    return { x: i - 1 + 0.5, y: j + (T - v0) / (v1 - v0) - 1 + 0.5 };
  };
  const seen = new Uint8Array(n);
  const rings: P[][] = [];
  for (let s = 0; s < n; s++) {
    if (adj1[s] < 0 || seen[s]) continue;
    const ring: P[] = [];
    let prev = -1;
    let cur = s;
    for (let guard = 0; guard < n; guard++) {
      seen[cur] = 1;
      ring.push(pos(cur));
      const nx = adj1[cur] !== prev ? adj1[cur] : adj2[cur];
      prev = cur;
      cur = nx;
      if (cur === s || cur < 0 || seen[cur]) break;
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

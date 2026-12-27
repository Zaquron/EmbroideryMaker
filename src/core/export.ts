import { WIN_PALETTE_B64 } from './winpalette';
import { hexToRgb } from './sequence';
import type { StitchResult } from './types';

/**
 * EXP orientation: the sample files were checked against their thumbnails (see tests/orientation).
 * true  -> positive y in the file means "up" on the fabric (model y is flipped on export)
 */
export const EXP_Y_UP = true;

// ---------------------------------------------------------------- EXP
/** .EXP: no header, 0.1 mm units. stitch = dx dy (signed bytes), jump = 80 04 dx dy, colour change = 80 01 00 00. */
export function writeExp(res: StitchResult): Uint8Array {
  const out: number[] = [];
  let x = 0;
  let y = 0; // current position in 0.1 mm file units
  const step = (tx: number, ty: number, emit: (dx: number, dy: number) => void) => {
    let dx = tx - x;
    let dy = ty - y;
    while (dx !== 0 || dy !== 0) {
      const sx = Math.max(-127, Math.min(127, dx));
      const sy = Math.max(-127, Math.min(127, dy));
      emit(sx, sy);
      x += sx;
      y += sy;
      dx -= sx;
      dy -= sy;
    }
  };
  for (const c of res.cmds) {
    const tx = Math.round(c.x * 10);
    const ty = Math.round((EXP_Y_UP ? -c.y : c.y) * 10);
    if (c.kind === 'color') out.push(0x80, 0x01, 0x00, 0x00);
    else if (c.kind === 'jump') step(tx, ty, (dx, dy) => out.push(0x80, 0x04, dx & 0xff, dy & 0xff));
    else if (c.keep && tx === x && ty === y) out.push(0, 0);
    else step(tx, ty, (dx, dy) => out.push(dx & 0xff, dy & 0xff));
  }
  step(0, 0, (dx, dy) => out.push(0x80, 0x04, dx & 0xff, dy & 0xff)); // return to the hoop centre
  return Uint8Array.from(out);
}

// ---------------------------------------------------------------- INF
const enc = new TextEncoder();

/** .inf thread list the Chicago needs next to every .EXP (big-endian, see README). */
export function writeInf(res: StitchResult): Uint8Array {
  const recs: Uint8Array[] = res.threads.map((t, i) => {
    const text = enc.encode(`Default\0${t.name}\0`);
    const len = 9 + text.length;
    const b = new Uint8Array(len);
    const dv = new DataView(b.buffer);
    dv.setUint16(0, len);
    dv.setUint16(2, i + 1);
    const [r, g, bl] = hexToRgb(t.color);
    b[4] = r;
    b[5] = g;
    b[6] = bl;
    b[7] = 0;
    b[8] = 0; // palette index byte: not needed by the machine (tested)
    b.set(text, 9);
    return b;
  });
  const bodyLen = recs.reduce((s, r) => s + r.length, 0);
  const out = new Uint8Array(16 + bodyLen);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 1);
  dv.setUint32(4, 8);
  dv.setUint32(8, 16 + bodyLen - 8);
  dv.setUint32(12, res.threads.length);
  let o = 16;
  for (const r of recs) {
    out.set(r, o);
    o += r.length;
  }
  return out;
}

// ---------------------------------------------------------------- BMP thumbnail
function palette(): Uint8Array {
  const bin = atob(WIN_PALETTE_B64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function nearestIndex(pal: Uint8Array, r: number, g: number, b: number): number {
  let best = 255;
  let bd = Infinity;
  for (let i = 0; i < 256; i++) {
    const d = (pal[4 * i + 2] - r) ** 2 + (pal[4 * i + 1] - g) ** 2 + (pal[4 * i] - b) ** 2;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

/** 100x100, 8 bit, standard Windows palette: the same layout as the Bernina thumbnails (11078 bytes). */
export function writeBmp(res: StitchResult): Uint8Array {
  const W = 100;
  const H = 100;
  const pal = palette();
  const img = new Uint8Array(W * H).fill(255);
  if (res.bbox) {
    const { x0, y0, x1, y1 } = res.bbox;
    const w = Math.max(x1 - x0, 1);
    const h = Math.max(y1 - y0, 1);
    const sc = Math.min(90 / w, 90 / h);
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const toPx = (x: number, y: number): [number, number] => [Math.round(W / 2 + (x - cx) * sc), Math.round(H / 2 + (y - cy) * sc)];
    const idxFor = res.threads.map((t) => {
      const [r, g, b] = hexToRgb(t.color);
      return nearestIndex(pal, r, g, b);
    });
    let prev: [number, number] | null = null;
    for (const c of res.cmds) {
      if (c.kind !== 'stitch') {
        prev = c.kind === 'jump' ? toPx(c.x, c.y) : prev;
        continue;
      }
      const p = toPx(c.x, c.y);
      if (prev) line(img, W, H, prev, p, idxFor[c.thread]);
      prev = p;
    }
  }
  const out = new Uint8Array(54 + 1024 + W * H);
  const dv = new DataView(out.buffer);
  out[0] = 0x42;
  out[1] = 0x4d;
  dv.setUint32(2, out.length, true);
  dv.setUint32(10, 1078, true);
  dv.setUint32(14, 40, true);
  dv.setInt32(18, W, true);
  dv.setInt32(22, H, true);
  dv.setUint16(26, 1, true);
  dv.setUint16(28, 8, true);
  dv.setUint32(34, W * H, true);
  out.set(pal, 54);
  for (let row = 0; row < H; row++) out.set(img.subarray(row * W, row * W + W), 1078 + (H - 1 - row) * W); // bottom-up
  return out;
}

function line(img: Uint8Array, W: number, H: number, a: [number, number], b: [number, number], idx: number): void {
  let [x0, y0] = a;
  const [x1, y1] = b;
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    for (const [ox, oy] of [[0, 0], [1, 0], [0, 1]]) {
      const px = x0 + ox;
      const py = y0 + oy;
      if (px >= 0 && px < W && py >= 0 && py < H) img[py * W + px] = idx; // 2 px thick so fills look solid
    }
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
  }
}

// ---------------------------------------------------------------- ZIP (store only)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export interface OutFile {
  name: string;
  data: Uint8Array;
}

export function makeZip(files: OutFile[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const lh = new Uint8Array(30 + name.length);
    const l = new DataView(lh.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true);
    l.setUint16(6, 0x0800, true); // UTF-8 names
    l.setUint16(8, 0, true); // stored
    l.setUint16(10, 0, true);
    l.setUint16(12, 0x21, true); // 1980-01-01
    l.setUint32(14, crc, true);
    l.setUint32(18, f.data.length, true);
    l.setUint32(22, f.data.length, true);
    l.setUint16(26, name.length, true);
    lh.set(name, 30);
    chunks.push(lh, f.data);

    const ch = new Uint8Array(46 + name.length);
    const c = new DataView(ch.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(14, 0x21, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, f.data.length, true);
    c.setUint32(24, f.data.length, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    ch.set(name, 46);
    central.push(ch);
    offset += lh.length + f.data.length;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, files.length, true);
  e.setUint16(10, files.length, true);
  e.setUint32(12, cdSize, true);
  e.setUint32(16, offset, true);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let o = 0;
  for (const c of all) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

// ---------------------------------------------------------------- packaging
export function sanitizeName(raw: string): string {
  const s = raw.replace(/[^A-Za-z0-9 _-]/g, '').trim().slice(0, 16).trim();
  return s || 'DESIGN1';
}

/** The three files the Chicago 7 wants inside the EmbF5 folder on the USB stick. */
export function machineFiles(res: StitchResult, rawName: string): OutFile[] {
  const name = sanitizeName(rawName);
  return [
    { name: `${name}.EXP`, data: writeExp(res) },
    { name: `${name}.inf`, data: writeInf(res) },
    { name: `${name}.bmp`, data: writeBmp(res) },
  ];
}

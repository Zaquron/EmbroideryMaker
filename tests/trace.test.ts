import { describe, expect, it } from 'vitest';
import { contours } from '../src/trace/contour';
import { erode, dilate, open, close, edt2 } from '../src/trace/morph';
import { skeletonLines, thin } from '../src/trace/skeleton';
import { quantize } from '../src/trace/quantize';
import { DEFAULT_TRACE, inkBounds, traceImage } from '../src/trace/trace';
import type { RGBAImage } from '../src/trace/types';
import { buildStitches } from '../src/core/sequence';
import { ringArea } from '../src/core/geometry';

/** Paint helper: white canvas + shapes given as (x,y)->colour functions. */
function canvas(w: number, h: number, paint: (x: number, y: number) => [number, number, number] | null): RGBAImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = paint(x, y) ?? [255, 255, 255];
    data.set([c[0], c[1], c[2], 255], (y * w + x) * 4);
  }
  return { width: w, height: h, data };
}
const BLACK: [number, number, number] = [10, 10, 10];
const RED: [number, number, number] = [220, 20, 30];
const GREEN: [number, number, number] = [20, 150, 70];

describe('morphology', () => {
  it('edt gives exact squared distances', () => {
    const m = new Uint8Array(25);
    m[12] = 1; // centre of 5x5
    const d = edt2(m, 5, 5);
    expect(d[12]).toBe(0);
    expect(d[13]).toBe(1);
    expect(d[0]).toBe(8);
  });
  it('opening removes thin lines, closing fills narrow slits', () => {
    const w = 40;
    const h = 40;
    const m = new Uint8Array(w * h);
    for (let y = 5; y < 35; y++) for (let x = 5; x < 25; x++) m[y * w + x] = 1; // block
    for (let x = 25; x < 38; x++) m[20 * w + x] = 1; // 1px line
    const o = open(m, w, h, 2);
    expect(o[20 * w + 30]).toBe(0);
    expect(o[20 * w + 15]).toBe(1);
    const s = m.slice();
    for (let y = 5; y < 35; y++) s[y * w + 15] = 0; // slit
    const c = close(s, w, h, 2);
    expect(c[20 * w + 15]).toBe(1);
    expect(erode(m, w, h, 3)[20 * w + 15]).toBe(1);
    expect(dilate(m, w, h, 2)[20 * w + 3]).toBe(1);
  });
});

describe('contours', () => {
  it('traces a disc with a hole as two rings', () => {
    const w = 100;
    const h = 100;
    const m = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const r = Math.hypot(x - 50, y - 50);
      if (r < 40 && r > 18) m[y * w + x] = 1;
    }
    const rings = contours(m, w, h);
    expect(rings.length).toBe(2);
    const areas = rings.map((r) => Math.abs(ringArea(r))).sort((a, b) => b - a);
    expect(areas[0]).toBeGreaterThan(Math.PI * 38 * 38);
    expect(areas[0]).toBeLessThan(Math.PI * 41 * 41);
    expect(areas[1]).toBeGreaterThan(Math.PI * 17 * 17);
    expect(areas[1]).toBeLessThan(Math.PI * 19.5 * 19.5);
  });
});

describe('skeleton', () => {
  it('turns a thick stroke into one centre line', () => {
    const w = 80;
    const h = 40;
    const m = new Uint8Array(w * h);
    for (let y = 18; y < 23; y++) for (let x = 5; x < 75; x++) m[y * w + x] = 1;
    const sk = thin(m, w, h);
    const lines = skeletonLines(sk, m, w, h, 4, 10);
    expect(lines.length).toBe(1);
    const l = lines[0];
    expect(l.closed).toBe(false);
    expect(Math.abs(l.pts[0].y - 20.5)).toBeLessThan(1.2);
    expect(l.thickness).toBeGreaterThan(3.5);
    expect(l.thickness).toBeLessThan(6);
  });
  it('prunes tiny spurs and keeps a ring closed', () => {
    const w = 80;
    const h = 80;
    const m = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const r = Math.hypot(x - 40, y - 40);
      if (r < 30 && r > 26) m[y * w + x] = 1;
    }
    for (let x = 69; x < 73; x++) m[40 * w + x] = 1; // little bump on the ring
    const lines = skeletonLines(thin(m, w, h), m, w, h, 8, 10);
    expect(lines.length).toBe(1);
    expect(lines[0].closed).toBe(true);
  });
});

describe('quantize', () => {
  it('finds black on white, ignoring anti-aliasing greys', () => {
    const img = canvas(120, 120, (x, y) => {
      const r = Math.hypot(x - 60, y - 60);
      if (r < 30) return BLACK;
      if (r < 32) { const t = (r - 30) / 2; const v = 10 + 245 * t; return [v, v, v]; } // soft edge
      return null;
    });
    const q = quantize(img, { colors: 4, removeBackground: true });
    expect(q.ink.length).toBe(1);
    expect(q.background).toMatch(/^#f[c-f]/);
    expect(q.labels[0]).toBe(255);
    expect(q.labels[60 * 120 + 60]).toBe(0);
  });
  it('keeps three real colours', () => {
    const img = canvas(150, 60, (x) => (x < 40 ? RED : x < 80 ? GREEN : x < 120 ? BLACK : null));
    const q = quantize(img, { colors: 5, removeBackground: true });
    expect(q.ink.length).toBe(3);
  });
  it('limits the number of colours', () => {
    const img = canvas(150, 60, (x) => (x < 40 ? RED : x < 80 ? GREEN : x < 120 ? BLACK : null));
    expect(quantize(img, { colors: 2, removeBackground: true }).ink.length).toBe(2);
  });
});

describe('traceImage', () => {
  const opt = { ...DEFAULT_TRACE, widthMm: 60 };
  it('ring + dot logo becomes two fills with correct holes and size', () => {
    const img = canvas(200, 200, (x, y) => {
      const r = Math.hypot(x - 100, y - 100);
      if (r < 80 && r > 50) return RED;
      if (r < 20) return BLACK;
      return null;
    });
    const r = traceImage(img, opt);
    expect(r.areas).toBe(2);
    expect(r.lines).toBe(0);
    const red = r.objects.find((o) => o.color.startsWith('#d') || o.color.startsWith('#e'))!;
    expect(red.type).toBe('fill');
    expect(red.paths.length).toBe(2);
    const areas = red.paths.map((p) => Math.abs(ringArea(p.pts))).sort((a, b) => b - a);
    const k = 60 / 200;
    expect(areas[0] / (k * k)).toBeGreaterThan(Math.PI * 78 * 78 * 0.97);
    // result must stitch
    const st = buildStitches({ objects: r.objects, scale: 1, offset: { x: -30, y: -30 } });
    expect(st.stitchCount).toBeGreaterThan(500);
  });
  it('thin lines become centre lines, thick blobs stay areas (auto mode)', () => {
    const img = canvas(300, 200, (x, y) => {
      if (Math.hypot(x - 80, y - 100) < 45) return BLACK; // blob
      if (x > 150 && x < 290 && Math.abs(y - 100 - 30 * Math.sin((x - 150) / 25)) < 1.6) return BLACK; // wavy 3px line
      return null;
    });
    const r = traceImage(img, { ...opt, widthMm: 100 });
    expect(r.areas).toBe(1);
    expect(r.lines).toBe(1);
    const line = r.objects.find((o) => o.type !== 'fill')!;
    expect(line.paths[0].pts.length).toBeGreaterThan(5);
    // the line is ~140px of the 300px (100 mm) = ~47 mm long
    const len = line.paths[0].pts.reduce((a, p, i, arr) => (i ? a + Math.hypot(p.x - arr[i - 1].x, p.y - arr[i - 1].y) : 0), 0);
    expect(len).toBeGreaterThan(45);
    expect(len).toBeLessThan(75);
  });
  it('areas mode keeps lines as filled shapes, lines mode skips area fills', () => {
    const img = canvas(200, 100, (x, y) => (x > 20 && x < 180 && y > 48 && y < 53 ? BLACK : null));
    expect(traceImage(img, { ...opt, mode: 'areas' }).lines).toBe(0);
    expect(traceImage(img, { ...opt, mode: 'lines' }).areas).toBe(0);
    expect(traceImage(img, { ...opt, mode: 'lines' }).lines).toBe(1);
  });
  it('reports an empty picture', () => {
    const r = traceImage(canvas(50, 50, () => null), opt);
    expect(r.objects.length).toBe(0);
    expect(r.notes.length).toBe(1);
  });
  it('drops specks smaller than the smallest detail', () => {
    const img = canvas(200, 200, (x, y) => (Math.hypot(x - 100, y - 100) < 50 || (x > 10 && x < 13 && y > 10 && y < 13) ? BLACK : null));
    const r = traceImage(img, opt);
    expect(r.objects[0].paths.length).toBe(1);
  });
});

describe('inkBounds', () => {
  it('finds the drawing inside a white margin', () => {
    const img = canvas(200, 100, (x, y) => (x >= 50 && x < 120 && y >= 20 && y < 60 ? BLACK : null));
    const b = inkBounds(img, { colors: 3, removeBackground: true })!;
    expect(b.x0).toBeGreaterThanOrEqual(49);
    expect(b.x0).toBeLessThanOrEqual(51);
    expect(b.x1).toBeGreaterThanOrEqual(119);
    expect(b.x1).toBeLessThanOrEqual(121);
    expect(b.y1 - b.y0).toBeGreaterThanOrEqual(39);
  });
  it('returns null for an empty picture', () => {
    expect(inkBounds(canvas(40, 40, () => null), { colors: 3, removeBackground: true })).toBeNull();
  });
});

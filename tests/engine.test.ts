import { describe, expect, it } from 'vitest';
import { generateFill } from '../src/core/fill';
import { generateSatin } from '../src/core/satin';
import { pointInRings } from '../src/core/geometry';
import { buildStitches } from '../src/core/sequence';
import { machineFiles, makeZip, writeBmp, writeExp, writeInf } from '../src/core/export';
import { defaultParams } from '../src/core/types';
import type { Design, EmbObject, Path, Pt } from '../src/core/types';

const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [
  { x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 },
];
const ring = (r: number, n = 90): Pt[] =>
  Array.from({ length: n }, (_, i) => ({ x: r * Math.cos((2 * Math.PI * i) / n), y: r * Math.sin((2 * Math.PI * i) / n) }));

function obj(id: number, color: string, type: EmbObject['type'], paths: Path[]): EmbObject {
  return { id, name: 'o' + id, color, type, paths, params: defaultParams(type), enabled: true };
}
const design = (objects: EmbObject[]): Design => ({ objects, scale: 1, offset: { x: 0, y: 0 } });

/** Minimal independent EXP decoder used to check the writer. */
function decodeExp(b: Uint8Array) {
  const out: { kind: string; x: number; y: number }[] = [];
  let x = 0;
  let y = 0;
  const s8 = (v: number) => (v > 127 ? v - 256 : v);
  for (let i = 0; i < b.length; ) {
    if (b[i] === 0x80) {
      if (b[i + 1] === 1) out.push({ kind: 'color', x, y });
      else {
        x += s8(b[i + 2]);
        y += s8(b[i + 3]);
        out.push({ kind: 'jump', x, y });
      }
      i += b[i + 1] === 1 ? 4 : 4;
    } else {
      x += s8(b[i]);
      y += s8(b[i + 1]);
      out.push({ kind: 'stitch', x, y });
      i += 2;
    }
  }
  return out;
}

describe('fill', () => {
  it('covers a square, stays inside it and respects the stitch length', () => {
    const runs = generateFill([{ pts: rect(-10, -10, 10, 10), closed: true }], 0, 0.4, 3.5, 0);
    expect(runs.length).toBe(1);
    const pts = runs[0];
    for (const p of pts) {
      expect(Math.abs(p.x)).toBeLessThanOrEqual(10.001);
      expect(Math.abs(p.y)).toBeLessThanOrEqual(10.001);
    }
    for (let i = 1; i < pts.length; i++) expect(Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)).toBeLessThan(3.6);
    expect(pts.length).toBeGreaterThan(20 / 0.4); // at least one point per row
  });

  it('never bridges the hole of a ring shape', () => {
    const outer = ring(20);
    const hole = ring(8);
    const runs = generateFill([{ pts: outer, closed: true }, { pts: hole, closed: true }], 45, 0.4, 3.5, 0);
    expect(runs.length).toBeGreaterThan(1);
    const core = ring(7);
    let bad = 0;
    for (const run of runs) {
      for (let i = 1; i < run.length; i++) {
        const m = { x: (run[i].x + run[i - 1].x) / 2, y: (run[i].y + run[i - 1].y) / 2 };
        if (pointInRings(m, [core])) bad++;
      }
    }
    expect(bad).toBe(0);
  });

  it('rotates rows with the angle', () => {
    const runs = generateFill([{ pts: rect(-10, -10, 10, 10), closed: true }], 90, 0.4, 3.5, 0);
    const p = runs[0];
    // first row of a 90 degree fill is vertical
    expect(Math.abs(p[0].x - p[1].x)).toBeLessThan(1e-6);
  });
});

describe('satin', () => {
  it('alternates sides at the requested width', () => {
    const pts = generateSatin({ pts: [{ x: 0, y: 0 }, { x: 20, y: 0 }], closed: false }, 4, 0.4, 0);
    expect(pts.length).toBeGreaterThan(40);
    pts.forEach((p) => expect(Math.abs(Math.abs(p.y) - 2)).toBeLessThan(1e-9));
    expect(Math.sign(pts[0].y)).not.toBe(Math.sign(pts[1].y));
  });
});

describe('sequencing and export', () => {
  const d = design([
    obj(1, '#ff0000', 'fill', [{ pts: rect(-15, -10, 5, 10), closed: true }]),
    obj(2, '#0000ff', 'run', [{ pts: rect(-5, -5, 15, 5), closed: true }]),
    obj(3, '#0000ff', 'satin', [{ pts: [{ x: -20, y: 20 }, { x: 20, y: 20 }], closed: false }]),
  ]);
  const res = buildStitches(d);

  it('inserts exactly one colour change between differently coloured objects', () => {
    expect(res.threads.map((t) => t.color)).toEqual(['#ff0000', '#0000ff']);
    expect(res.cmds.filter((c) => c.kind === 'color').length).toBe(1);
  });

  it('EXP round-trips and finishes at the hoop centre', () => {
    const bytes = writeExp(res);
    const dec = decodeExp(bytes);
    const last = dec[dec.length - 1];
    expect(last).toMatchObject({ x: 0, y: 0 });
    // stitch positions (file units, y up) equal the commands rounded to 0.1 mm
    const stitchesIn = res.cmds.filter((c) => c.kind === 'stitch');
    const stitchesOut = dec.filter((c) => c.kind === 'stitch');
    expect(stitchesOut.length).toBe(stitchesIn.length);
    stitchesIn.forEach((c, i) => {
      expect(stitchesOut[i].x).toBe(Math.round(c.x * 10) + 0);
      expect(stitchesOut[i].y).toBe(-Math.round(c.y * 10) + 0);
    });
    expect(dec.filter((c) => c.kind === 'color').length).toBe(1);
  });

  it('splits long jumps into <=12.7 mm records', () => {
    const far = buildStitches(design([obj(1, '#000000', 'run', [{ pts: [{ x: 60, y: 40 }, { x: 62, y: 40 }], closed: false }])]));
    const dec = decodeExp(writeExp(far));
    expect(dec.filter((c) => c.kind === 'jump').length).toBeGreaterThanOrEqual(5);
  });

  it('writes an .inf the Chicago layout expects', () => {
    const b = writeInf(res);
    const dv = new DataView(b.buffer);
    expect(dv.getUint32(0)).toBe(1);
    expect(dv.getUint32(4)).toBe(8);
    expect(dv.getUint32(8)).toBe(b.length - 8);
    expect(dv.getUint32(12)).toBe(res.threads.length);
    // first record: length, index 1, rgb
    expect(dv.getUint16(18)).toBe(1);
    expect([b[20], b[21], b[22]]).toEqual([255, 0, 0]);
  });

  it('writes a 100x100 8-bit bmp of 11078 bytes', () => {
    const b = writeBmp(res);
    expect(b.length).toBe(11078);
    expect(String.fromCharCode(b[0], b[1])).toBe('BM');
    expect(new DataView(b.buffer).getUint16(28, true)).toBe(8);
  });

  it('packs files into a valid store-only zip', () => {
    const zip = makeZip(machineFiles(res, 'My Test!').map((f) => ({ ...f, name: 'EmbF5/' + f.name })));
    const dv = new DataView(zip.buffer);
    expect(dv.getUint32(0, true)).toBe(0x04034b50);
    expect(dv.getUint16(zip.length - 22 + 10, true)).toBe(3);
    expect(new TextDecoder().decode(zip)).toContain('EmbF5/My Test.EXP');
  });
});

describe('no thread across holes', () => {
  it('never jumps or stitches over the hole of a ring', () => {
    const d = design([obj(1, '#0000ff', 'fill', [{ pts: ring(20), closed: true }, { pts: ring(8), closed: true }])]);
    const res = buildStitches(d);
    const core = [ring(7)];
    let px = 0;
    let py = 0;
    let first = true;
    let bad = 0;
    for (const c of res.cmds) {
      if (c.kind === 'color') continue;
      if (!first) {
        for (let k = 0; k <= 20; k++) {
          const p = { x: px + ((c.x - px) * k) / 20, y: py + ((c.y - py) * k) / 20 };
          if (pointInRings(p, core)) bad++;
        }
      }
      first = false;
      px = c.x;
      py = c.y;
    }
    expect(bad).toBe(0);
    expect(res.jumpCount).toBeLessThanOrEqual(2); // the initial jump, at most one more
  });
});

describe('nonzero fill rule', () => {
  const sq = (x: number, y: number, s: number) => ({
    closed: true,
    pts: [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }],
  });
  const area = (runs: { x: number; y: number }[][]) => {
    let n = 0;
    for (const r of runs) for (let i = 1; i < r.length; i++) n += Math.hypot(r[i].x - r[i - 1].x, r[i].y - r[i - 1].y);
    return n;
  };
  it('unions overlapping same-direction squares but cancels them with even-odd', () => {
    const paths = [sq(0, 0, 10), sq(5, 5, 10)];
    const nz = area(generateFill(paths, 0, 0.4, 3.5, 0, undefined, 'nonzero'));
    const eo = area(generateFill(paths, 0, 0.4, 3.5, 0, undefined, 'evenodd'));
    expect(nz).toBeGreaterThan(eo + 20);
  });
  it('keeps a reversed inner ring as a hole with nonzero', () => {
    const hole = { closed: true, pts: sq(3, 3, 4).pts.slice().reverse() };
    const withHole = area(generateFill([sq(0, 0, 10), hole], 0, 0.4, 3.5, 0, undefined, 'nonzero'));
    const solid = area(generateFill([sq(0, 0, 10)], 0, 0.4, 3.5, 0, undefined, 'nonzero'));
    expect(withHole).toBeLessThan(solid - 20);
  });
});

describe('thin curved shapes (crescent logo)', () => {
  it('does not walk around the outline to connect fill pieces', async () => {
    const { readFileSync } = await import('node:fs');
    const { design } = JSON.parse(readFileSync('tests/fixtures/logo-design.json', 'utf8')) as { design: Design };
    for (const o of design.objects) o.params.outline = false; // outline stitching is tested separately
    const res = buildStitches(design);
    let off = 0;
    let px = 0;
    let py = 0;
    for (const c of res.cmds) {
      if (c.kind === 'stitch') {
        const L = Math.hypot(c.x - px, c.y - py);
        const a = ((Math.atan2(c.y - py, c.x - px) * 180) / Math.PI + 360) % 180;
        if (L > 1.5 && Math.min(Math.abs(a - 45), Math.abs(a - 135)) >= 4) off += L;
      }
      if (c.kind !== 'color') {
        px = c.x;
        py = c.y;
      }
    }
    // before the fix about 1900 mm of the stitching ran along the edges; now only short links and hops remain
    expect(off).toBeLessThan(800);
    expect(res.jumpCount).toBeLessThanOrEqual(3);
  });
});

describe('fill outline', () => {
  const square = (s: number) => ({
    closed: true,
    pts: [{ x: -s / 2, y: -s / 2 }, { x: s / 2, y: -s / 2 }, { x: s / 2, y: s / 2 }, { x: -s / 2, y: s / 2 }],
  });
  const mk = (outline: boolean, extra: Partial<import('../src/core/types').Params> = {}, paths = [square(20)]): Design => ({
    scale: 1,
    offset: { x: 0, y: 0 },
    objects: [{ id: 1, name: 'sq', color: '#ff0000', type: 'fill', enabled: true, paths, params: { ...defaultParams('fill'), outline, ...extra } }],
  });
  it('is on by default and adds stitches along every edge point', () => {
    expect(defaultParams('fill').outline).toBe(true);
    const a = buildStitches(mk(false));
    const b = buildStitches(mk(true));
    expect(b.stitchCount).toBeGreaterThan(a.stitchCount + 20);
    // the last stitches run along the border of the square
    const tail = b.cmds.filter((c) => c.kind === 'stitch').slice(-40);
    const onEdge = tail.filter((c) => Math.abs(Math.max(Math.abs(c.x), Math.abs(c.y)) - 10) < 0.05).length;
    expect(onEdge).toBeGreaterThan(25);
    expect(b.threads.length).toBe(1);
  });
  it('outlines the hole of a ring too and stays free of long jumps', () => {
    const hole = { closed: true, pts: square(8).pts.slice().reverse() };
    const res = buildStitches(mk(true, { fillRule: 'nonzero' }, [square(20), hole]));
    const tail = res.cmds.filter((c) => c.kind === 'stitch');
    const nearHole = tail.filter((c) => Math.abs(Math.max(Math.abs(c.x), Math.abs(c.y)) - 4) < 0.05).length;
    expect(nearHole).toBeGreaterThan(8);
    expect(res.jumpCount).toBeLessThanOrEqual(1);
  });
  it('can use a different thread colour and a satin border', () => {
    const d = mk(true, { outlineColor: '#000000', outlineType: 'satin', outlineWidth: 1.5 });
    const res = buildStitches(d);
    expect(res.threads.map((t) => t.color)).toEqual(['#ff0000', '#000000']);
    expect(res.cmds.filter((c) => c.kind === 'color').length).toBe(1);
  });
});

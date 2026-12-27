import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildStitches } from '../src/core/sequence';
import { writeExp } from '../src/core/export';
import { readDst, readExp, stitchesToObjects } from '../src/import/stitchfiles';

const fx = (n: string): Uint8Array => new Uint8Array(readFileSync(`tests/fixtures/stitch/${n}`));
const truth = (n: string): [number, number, number][] => JSON.parse(readFileSync(`tests/fixtures/stitch/${n}`, 'utf8'));
const KIND: Record<number, string> = { 0: 'stitch', 1: 'jump', 5: 'color', 4: 'end' };

/** pyembroidery's reading of the same files is the reference (it keeps +y = down, the file has +y = up). */
function compare(dec: ReturnType<typeof readDst>, ref: [number, number, number][]): void {
  const want = ref.filter((r) => KIND[r[2]]); // pyembroidery's trims carry no position of their own
  const events = dec.events.filter((e) => e.kind !== 'trim');
  expect(events.length).toBe(want.length);
  dec.events.forEach((e, i) => {
    expect(e.kind, `event ${i}`).toBe(KIND[want[i][2]]);
    expect(e.x, `x ${i}`).toBe(want[i][0]);
    expect(-e.y + 0, `y ${i}`).toBe(want[i][1]);
  });
}

describe('DST / EXP reading', () => {
  it('DST matches pyembroidery (jumps, colour changes, long moves)', () => {
    const d = readDst(fx('sample.dst'));
    expect(d.format).toBe('DST');
    compare(d, truth('sample.dst.json'));
  });
  it('EXP matches pyembroidery', () => {
    compare(readExp(fx('sample.exp')), truth('sample.exp.json'));
  });
  it('rejects a file that is too short', () => {
    expect(() => readDst(new Uint8Array(100))).toThrow();
  });
});

describe('stitchesToObjects', () => {
  const imp = stitchesToObjects(readDst(fx('sample.dst')));
  it('makes one exact object per colour block, centred', () => {
    expect(imp.colorBlocks).toBe(3);
    expect(imp.objects.length).toBe(3);
    expect(imp.objects.every((o) => o.params.exact && o.type === 'run')).toBe(true);
    const xs = imp.objects.flatMap((o) => o.paths.flatMap((p) => p.pts.map((q) => q.x)));
    expect(Math.abs((Math.max(...xs) + Math.min(...xs)) / 2)).toBeLessThan(0.01);
    expect(imp.width).toBeGreaterThan(20);
  });
  it('re-stitching an imported design keeps the stitches and jumps', () => {
    const res = buildStitches({ objects: imp.objects, scale: 1, offset: { x: 0, y: 0 } });
    expect(res.threads.length).toBe(3);
    expect(res.stitchCount).toBe(imp.stitches); // no lock stitches added, nothing resampled
    expect(res.jumpCount).toBeGreaterThanOrEqual(2);
  });
  it('EXP written by the app reads back to the same points', () => {
    const res = buildStitches({ objects: imp.objects, scale: 1, offset: { x: 0, y: 0 } });
    const back = stitchesToObjects(readExp(writeExp(res)));
    expect(back.colorBlocks).toBe(imp.colorBlocks);
    expect(back.stitches).toBe(imp.stitches);
    expect(Math.abs(back.width - imp.width)).toBeLessThan(0.3);
    expect(Math.abs(back.height - imp.height)).toBeLessThan(0.3);
  });
});

describe('thread trims', () => {
  for (const [ext, read] of [['exp', readExp], ['dst', readDst]] as const) {
    it(`${ext.toUpperCase()}: a trim does not move the design, and every needle drop survives a re-export`, () => {
      const imp = stitchesToObjects(read(fx(`trims.${ext}`)));
      expect(imp.width).toBeCloseTo(15, 5); // the two "07 00" bytes of an EXP trim are not a movement
      expect(imp.colorBlocks).toBe(2);
      expect(imp.objects.map((o) => o.paths.length)).toEqual([4, 4]);
      const res = buildStitches({ objects: imp.objects, scale: 1, offset: { x: 0, y: 0 } });
      const back = stitchesToObjects(readExp(writeExp(res)));
      expect(back.stitches).toBe(imp.stitches);
      expect(back.width).toBeCloseTo(15, 5);
    });
  }
});

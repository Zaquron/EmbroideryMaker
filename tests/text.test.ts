import { readFileSync } from 'node:fs';
import opentype from 'opentype.js';
import { describe, expect, it } from 'vitest';
import { bbox } from '../src/core/geometry';
import { generateFill } from '../src/core/fill';
import { defaultTextSpec, layoutText } from '../src/text/layout';
import type { FontSet } from '../src/text/layout';

const load = (f: string) => {
  const b = readFileSync(`node_modules/@fontsource/${f.split('-latin')[0]}/files/${f}`);
  return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};
const set: FontSet = { latin: load('roboto-latin-700-normal.woff'), ext: load('roboto-latin-ext-700-normal.woff') };

describe('text layout', () => {
  it('sizes capital letters to the requested height', () => {
    const paths = layoutText({ ...defaultTextSpec(), text: 'HEH', height: 10 }, set);
    const b = bbox(paths)!;
    expect(b.y1 - b.y0).toBeGreaterThan(9.5);
    expect(b.y1 - b.y0).toBeLessThan(10.6);
    expect((b.x0 + b.x1) / 2).toBeCloseTo(0, 0);
  });
  it('handles Hungarian letters from the extended file', () => {
    const plain = layoutText({ ...defaultTextSpec(), text: 'o' }, set);
    const dbl = layoutText({ ...defaultTextSpec(), text: 'ő' }, set);
    expect(dbl.length).toBeGreaterThan(0);
    expect(bbox(dbl)!.y1 - bbox(dbl)!.y0).toBeGreaterThan(bbox(plain)!.y1 - bbox(plain)!.y0 + 1);
    for (const ch of 'áéíóöőúüűÁÉÍÓÖŐÚÜŰ') expect(layoutText({ ...defaultTextSpec(), text: ch }, set).length).toBeGreaterThan(0);
  });
  it('multi-line text is taller; spacing makes it wider', () => {
    const one = bbox(layoutText({ ...defaultTextSpec(), text: 'AB' }, set))!;
    const two = bbox(layoutText({ ...defaultTextSpec(), text: 'AB\nAB' }, set))!;
    const wide = bbox(layoutText({ ...defaultTextSpec(), text: 'AB', letterSpacing: 3 }, set))!;
    expect(two.y1 - two.y0).toBeGreaterThan((one.y1 - one.y0) * 1.8);
    expect(wide.x1 - wide.x0).toBeGreaterThan(one.x1 - one.x0 + 2.5);
  });
  it('bend arches the text', () => {
    const flat = bbox(layoutText({ ...defaultTextSpec(), text: 'ARCH TEXT' }, set))!;
    const arch = bbox(layoutText({ ...defaultTextSpec(), text: 'ARCH TEXT', bend: 120 }, set))!;
    expect(arch.y1 - arch.y0).toBeGreaterThan(flat.y1 - flat.y0 + 5);
    const smile = layoutText({ ...defaultTextSpec(), text: 'ARCH TEXT', bend: -120 }, set);
    // arch: middle letters sit higher (smaller y) than end letters
    const mid = (ps: typeof smile, f: (x: number) => boolean) => Math.min(...ps.flatMap((p) => p.pts.filter((q) => f(q.x)).map((q) => q.y)));
    const archP = layoutText({ ...defaultTextSpec(), text: 'ARCH TEXT', bend: 120 }, set);
    const w = arch.x1 - arch.x0;
    expect(mid(archP, (x) => Math.abs(x) < w * 0.1)).toBeLessThan(mid(archP, (x) => x > w * 0.4));
    expect(mid(smile, (x) => Math.abs(x) < w * 0.1)).toBeGreaterThan(mid(smile, (x) => x > w * 0.4) - 0.001);
  });
  it('fills the letter O with a hole (nonzero)', () => {
    const paths = layoutText({ ...defaultTextSpec(), text: 'O', height: 20 }, set);
    const runs = generateFill(paths, 0, 0.4, 3.5, 0, undefined, 'nonzero');
    const len = runs.reduce((a, r) => a + r.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - r[i].x, p.y - r[i].y), 0), 0);
    const b = bbox(paths)!;
    expect(len).toBeLessThan((b.x1 - b.x0) * (b.y1 - b.y0) * 0.7 / 0.4);
    expect(len).toBeGreaterThan(50);
  });
});

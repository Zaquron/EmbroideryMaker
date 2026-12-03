import { describe, expect, it } from 'vitest';
import { countColorChanges, duplicateObject, mergeColorOrder, mergeSimilarColors, mirror, rotateObjects } from '../src/core/ops';
import { buildStitches } from '../src/core/sequence';
import { defaultParams } from '../src/core/types';
import type { Design, EmbObject } from '../src/core/types';

const box = (id: number, color: string, x: number, y: number, s = 10): EmbObject => ({
  id, name: 'o' + id, color, type: 'fill', enabled: true, params: defaultParams('fill'),
  paths: [{ closed: true, pts: [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }] }],
});
const design = (objects: EmbObject[]): Design => ({ objects, scale: 1, offset: { x: 0, y: 0 } });

describe('colour merging', () => {
  it('groups same colours that do not overlap', () => {
    const d = design([box(1, '#ff0000', 0, 0), box(2, '#0000ff', 20, 0), box(3, '#ff0000', 40, 0), box(4, '#0000ff', 60, 0)]);
    expect(countColorChanges(d.objects)).toBe(3);
    expect(mergeColorOrder(d)).toBe(2);
    expect(countColorChanges(d.objects)).toBe(1);
    expect(buildStitches(d).threads.length).toBe(2);
  });
  it('keeps the order of overlapping objects', () => {
    const d = design([box(1, '#ff0000', 0, 0), box(2, '#0000ff', 5, 5), box(3, '#ff0000', 8, 8)]);
    mergeColorOrder(d);
    expect(d.objects.map((o) => o.id)).toEqual([1, 2, 3]);
  });
  it('merges similar colours', () => {
    const d = design([box(1, '#ff0000', 0, 0), box(2, '#f80505', 20, 0), box(3, '#0000ff', 40, 0)]);
    expect(mergeSimilarColors(d, 30)).toBe(1);
    expect(new Set(d.objects.map((o) => o.color)).size).toBe(2);
  });
});

describe('transforms', () => {
  it('duplicates, mirrors and rotates', () => {
    const d = design([box(1, '#ff0000', 0, 0), box(2, '#0000ff', 20, 0)]);
    const c = duplicateObject(d, 1)!;
    expect(d.objects.length).toBe(3);
    expect(c.id).toBe(3);
    mirror(d, 'h');
    expect(Math.min(...d.objects.flatMap((o) => o.paths[0].pts.map((p) => p.x)))).toBeCloseTo(0, 6);
    const before = d.objects[0].paths[0].pts[0];
    rotateObjects(d, 360);
    expect(d.objects[0].paths[0].pts[0].x).toBeCloseTo(before.x, 6);
  });
});

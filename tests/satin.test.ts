import { describe, expect, it } from 'vitest';

import { generateSatin as gs2 } from '../src/core/satin';
describe('satin taper', () => {
  const line = { closed: false, pts: [{ x: 0, y: 0 }, { x: 40, y: 0 }] };
  const widthAt = (pts: { x: number; y: number }[], i: number) => Math.abs(pts[i].y - pts[i + 1].y);
  it('constant by default', () => {
    const p = gs2(line, 4, 0.4, 0);
    expect(widthAt(p, 2)).toBeCloseTo(4, 3);
    expect(widthAt(p, p.length - 4)).toBeCloseTo(4, 3);
  });
  it('tapers linearly from start to end width', () => {
    const p = gs2(line, 6, 0.4, 0, 2);
    expect(widthAt(p, 0)).toBeCloseTo(6, 1);
    expect(widthAt(p, p.length - 2)).toBeLessThan(2.3);
    expect(widthAt(p, Math.floor(p.length / 2))).toBeGreaterThan(3.5);
    expect(widthAt(p, Math.floor(p.length / 2))).toBeLessThan(4.5);
  });
  it('pointed: wide in the middle, narrow at both ends', () => {
    const p = gs2(line, 5, 0.4, 0, undefined, true);
    const mid = widthAt(p, Math.floor(p.length / 2));
    expect(mid).toBeGreaterThan(4.7);
    expect(widthAt(p, 0)).toBeLessThan(1);
    expect(widthAt(p, p.length - 2)).toBeLessThan(1);
  });
});

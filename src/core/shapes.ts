import type { Path } from './types';

export function rectPath(x0: number, y0: number, x1: number, y1: number): Path {
  return { closed: true, pts: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] };
}

export function ellipsePath(cx: number, cy: number, rx: number, ry: number): Path {
  const n = Math.max(32, Math.min(400, Math.ceil((2 * Math.PI * Math.max(rx, ry)) / 0.6)));
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
  }
  return { closed: true, pts };
}

/** Regular polygon (or star with `star`) inscribed in the ellipse of radii rx, ry. First vertex points up. */
export function polygonPath(cx: number, cy: number, rx: number, ry: number, sides: number, star = false): Path {
  const n = Math.max(3, Math.round(sides));
  const pts = [];
  const total = star ? n * 2 : n;
  for (let i = 0; i < total; i++) {
    const a = -Math.PI / 2 + (i / total) * Math.PI * 2;
    const k = star && i % 2 === 1 ? 0.42 : 1;
    pts.push({ x: cx + rx * k * Math.cos(a), y: cy + ry * k * Math.sin(a) });
  }
  return { closed: true, pts };
}

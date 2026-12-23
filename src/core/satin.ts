import { subdivide } from './geometry';
import type { Path, Pt } from './types';

/** Running stitch along a path (vertices are kept so corners stay sharp). */
export function generateRun(path: Path, stitchLength: number): Pt[] {
  return subdivide(path.pts, path.closed, Math.max(0.5, stitchLength));
}

/** Unit normal at sample i of a polyline, with a mitre factor so corners keep their width. */
function normalAt(pts: Pt[], i: number, closed: boolean): Pt {
  const n = pts.length;
  const prev = closed ? pts[(i - 1 + n) % n] : pts[Math.max(0, i - 1)];
  const next = closed ? pts[(i + 1) % n] : pts[Math.min(n - 1, i + 1)];
  const cur = pts[i];
  const t1 = unit({ x: cur.x - prev.x, y: cur.y - prev.y });
  const t2 = unit({ x: next.x - cur.x, y: next.y - cur.y });
  const n1 = { x: -t1.y, y: t1.x };
  const n2 = { x: -t2.y, y: t2.x };
  // open path ends have a zero tangent on one side: use the other side's normal as is
  if (t1.x === 0 && t1.y === 0) return n2;
  if (t2.x === 0 && t2.y === 0) return n1;
  const sum = { x: n1.x + n2.x, y: n1.y + n2.y };
  const len = Math.hypot(sum.x, sum.y);
  if (len < 1e-6) return n2.x === 0 && n2.y === 0 ? n1 : n2;
  const m = { x: sum.x / len, y: sum.y / len };
  const cos = Math.max(0.5, m.x * n1.x + m.y * n1.y);
  return { x: m.x / cos, y: m.y / cos };
}

function unit(v: Pt): Pt {
  const l = Math.hypot(v.x, v.y);
  return l === 0 ? { x: 0, y: 0 } : { x: v.x / l, y: v.y / l };
}

/**
 * Satin column along a centre line. Stitches alternate between the two sides, advancing `density` mm
 * along the path each time.
 */
export function generateSatin(path: Path, width: number, density: number, pullComp: number, widthEnd?: number, pointed = false): Pt[] {
  const centre = subdivide(path.pts, path.closed, Math.max(0.2, density));
  // for closed paths subdivide() repeats the start point; drop it for the normal computation
  const pts = path.closed && centre.length > 1 ? centre.slice(0, -1) : centre;
  const varying = !path.closed && (pointed || (widthEnd !== undefined && widthEnd !== width));
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const total = cum[cum.length - 1] || 1;
  const halfAt = (i: number): number => {
    if (!varying) return width / 2 + pullComp;
    const u = cum[i] / total;
    const w = pointed ? Math.max(0.4, width * Math.sin(Math.PI * u)) : width + ((widthEnd ?? width) - width) * u;
    return w / 2 + pullComp;
  };
  const half = halfAt(0);
  const out: Pt[] = [];
  for (let i = 0; i < pts.length; i++) {
    const n = normalAt(pts, i, path.closed);
    const s = i % 2 === 0 ? 1 : -1;
    const h = halfAt(i);
    out.push({ x: pts[i].x + n.x * h * s, y: pts[i].y + n.y * h * s });
  }
  if (path.closed && out.length) {
    // finish the loop with a stitch to the first left-hand point so the column closes
    const n0 = normalAt(pts, 0, true);
    out.push({ x: pts[0].x + n0.x * half, y: pts[0].y + n0.y * half });
  }
  return out;
}

/** Centre-run underlay: out along the path and back (open paths) so the satin can start where it began. */
export function satinUnderlay(path: Path, stitchLength: number): Pt[] {
  const run = generateRun(path, stitchLength);
  if (path.closed || run.length < 2) return run;
  const back = run.slice(0, -1).reverse();
  return [...run, ...back];
}


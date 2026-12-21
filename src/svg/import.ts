import SvgPath from 'svgpath';
import { bbox, pathLength, ringArea, simplify } from '../core/geometry';
import { defaultParams, HOOP } from '../core/types';
import type { EmbObject, Path, Pt, StitchType } from '../core/types';
import { t } from '../i18n';

export interface ImportResult {
  objects: EmbObject[];
  /** Size of the artwork in mm (at scale 1). */
  width: number;
  height: number;
  /** Suggested uniform scale (1 unless the artwork is larger than the hoop). */
  scale: number;
  warnings: string[];
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const SKIP_PARENTS = 'defs,clipPath,mask,pattern,symbol,marker,filter,linearGradient,radialGradient';
const SHAPES = 'path,rect,circle,ellipse,line,polyline,polygon';
const CLOSED_TAGS = new Set(['rect', 'circle', 'ellipse', 'polygon']);
const PX_MM = 25.4 / 96;

/** "12mm", "1.5in", "100" -> mm. Percentages and missing values -> null. */
function lengthToMm(v: string | null): number | null {
  if (!v) return null;
  const m = /^\s*([0-9]*\.?[0-9]+(?:e[-+]?\d+)?)\s*(mm|cm|in|pt|pc|px)?\s*$/i.exec(v);
  if (!m) return null;
  const n = parseFloat(m[1]);
  switch ((m[2] || 'px').toLowerCase()) {
    case 'mm': return n;
    case 'cm': return n * 10;
    case 'in': return n * 25.4;
    case 'pt': return (n * 25.4) / 72;
    case 'pc': return (n * 25.4) / 6;
    default: return n * PX_MM;
  }
}

function parseColor(v: string): string | null {
  const s = v.trim().toLowerCase();
  if (!s || s === 'none' || s === 'transparent') return null;
  let m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    if (m[4] !== undefined && parseFloat(m[4]) === 0) return null;
    const h = (x: string) => Math.max(0, Math.min(255, Math.round(parseFloat(x)))).toString(16).padStart(2, '0');
    return `#${h(m[1])}${h(m[2])}${h(m[3])}`;
  }
  m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (m) {
    const x = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
    return '#' + x;
  }
  return null;
}

function isHidden(el: Element, root: Element): boolean {
  for (let e: Element | null = el; e && e !== root.parentElement; e = e.parentElement) {
    const cs = getComputedStyle(e);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return true;
    if (parseFloat(cs.opacity) === 0) return true;
  }
  return false;
}

/** Resolve a computed paint value to a colour; gradients use their first stop. */
function paintColor(value: string, root: SVGSVGElement): string | null {
  const direct = parseColor(value);
  if (direct || value.trim() === 'none') return direct;
  const m = /url\(\s*["']?#([^"')]+)["']?\s*\)/.exec(value);
  if (m) {
    const g = root.querySelector(`[id="${m[1].replace(/"/g, '')}"]`);
    const stop = g?.querySelector('stop');
    if (stop) return parseColor(getComputedStyle(stop).stopColor);
  }
  return '#000000';
}

interface Sub {
  geom: SVGGeometryElement;
  closed: boolean;
  temp: boolean;
}

/** Split a path's `d` into one SVGPathElement per subpath (getPointAtLength can't cross a moveto). */
function subpathElements(el: SVGPathElement, root: SVGSVGElement): Sub[] {
  const subs: { segs: (string | number)[][]; closed: boolean }[] = [];
  let cur: { segs: (string | number)[][]; closed: boolean } | null = null;
  let sx = 0;
  let sy = 0;
  new SvgPath(el.getAttribute('d') ?? '').abs().iterate((seg) => {
    const s = seg as unknown as (string | number)[];
    const c = String(s[0]);
    if (c === 'M') {
      cur = { segs: [s], closed: false };
      subs.push(cur);
      sx = Number(s[1]);
      sy = Number(s[2]);
      return;
    }
    if (!cur || cur.closed) {
      cur = { segs: [['M', sx, sy]], closed: false }; // drawing continues from the previous start point
      subs.push(cur);
    }
    cur.segs.push(s);
    if (c === 'Z') cur.closed = true;
  });
  return subs
    .filter((s) => s.segs.length > 1)
    .map((s) => {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', s.segs.map((q) => q.join(' ')).join(' '));
      root.appendChild(p);
      return { geom: p, closed: s.closed, temp: true };
    });
}

function sample(geom: SVGGeometryElement, ctm: DOMMatrix, mmPerUnit: number, closed: boolean): Pt[] {
  const total = geom.getTotalLength();
  if (!(total > 0)) return [];
  const s = Math.max(1e-9, Math.hypot(ctm.a, ctm.b) * mmPerUnit); // mm per local unit
  const n = Math.max(8, Math.min(6000, Math.ceil((total * s) / 0.25)));
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const p = geom.getPointAtLength((total * i) / n);
    pts.push({ x: (ctm.a * p.x + ctm.c * p.y + ctm.e) * mmPerUnit, y: (ctm.b * p.x + ctm.d * p.y + ctm.f) * mmPerUnit });
  }
  if (closed && pts.length > 2) {
    const a = pts[0];
    const b = pts[pts.length - 1];
    if (Math.hypot(a.x - b.x, a.y - b.y) < 0.01) pts.pop();
  }
  const simp = closed ? simplify([...pts, pts[0]], 0.03).slice(0, -1) : simplify(pts, 0.03);
  return simp;
}

export function importSvg(text: string): ImportResult {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg') throw new Error('This file is not a valid SVG.');
  const srcRoot = doc.documentElement;

  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;left:-100000px;top:0;width:3000px;height:3000px;pointer-events:none;overflow:hidden';
  document.body.appendChild(host);
  const root = document.importNode(srcRoot, true) as unknown as SVGSVGElement;
  host.appendChild(root);

  try {
    const warnings: string[] = [];
    const origW = lengthToMm(root.getAttribute('width'));

    // make 1 user unit == 1 px so getCTM() gives plain user units
    let vb = root.viewBox.baseVal;
    if (!vb || vb.width <= 0 || vb.height <= 0) {
      const w = lengthToMm(root.getAttribute('width'));
      const h = lengthToMm(root.getAttribute('height'));
      if (w && h) root.setAttribute('viewBox', `0 0 ${w / PX_MM} ${h / PX_MM}`);
      else {
        root.setAttribute('width', '1000');
        root.setAttribute('height', '1000');
        const bb = root.getBBox();
        root.setAttribute('viewBox', `${bb.x} ${bb.y} ${bb.width || 1} ${bb.height || 1}`);
      }
      vb = root.viewBox.baseVal;
    }
    root.setAttribute('width', String(vb.width));
    root.setAttribute('height', String(vb.height));
    const mmPerUnit = origW ? origW / vb.width : PX_MM;

    if (root.querySelector('text,image,use,foreignObject')) {
      warnings.push(t('Text, images and <use> elements are ignored. Convert text to paths in your drawing program first.'));
    }

    const objects: EmbObject[] = [];
    let id = 1;
    let skippedTiny = 0;
    let n = 0;
    for (const el of Array.from(root.querySelectorAll(SHAPES))) {
      if (el.closest(SKIP_PARENTS) || isHidden(el, root)) continue;
      const geom0 = el as unknown as SVGGeometryElement;
      const ctm = geom0.getCTM();
      if (!ctm) continue;
      const cs = getComputedStyle(el);
      const tag = el.localName;
      n++;
      const label = el.getAttribute('id') || `${tag} ${n}`;

      const subs: Sub[] =
        tag === 'path'
          ? subpathElements(el as SVGPathElement, root)
          : [{ geom: geom0, closed: CLOSED_TAGS.has(tag), temp: false }];
      const paths: Path[] = [];
      for (const s of subs) {
        const pts = sample(s.geom, ctm, mmPerUnit, s.closed);
        if (s.temp) s.geom.remove();
        if (pts.length >= 2) paths.push({ pts, closed: s.closed });
      }
      if (!paths.length) continue;

      const fillColor = cs.fill === 'none' || parseFloat(cs.fillOpacity) === 0 ? null : paintColor(cs.fill, root);
      if (fillColor) {
        const rings = paths.filter((p) => p.pts.length >= 3).map((p) => ({ pts: p.pts, closed: true }));
        const area = rings.reduce((a, p) => a + Math.abs(ringArea(p.pts)), 0);
        if (rings.length && area >= 0.25) {
          const fo = makeObject(id++, `${label} fill`, fillColor, 'fill', rings);
          fo.params.fillRule = cs.fillRule === 'evenodd' ? 'evenodd' : 'nonzero';
          objects.push(fo);
        } else skippedTiny++;
      }

      const strokeColor = cs.stroke === 'none' || parseFloat(cs.strokeOpacity) === 0 ? null : paintColor(cs.stroke, root);
      const sw = parseFloat(cs.strokeWidth) * Math.hypot(ctm.a, ctm.b) * mmPerUnit;
      if (strokeColor && sw > 0) {
        const lines = paths.filter((p) => pathLength(p.pts, p.closed) >= 1);
        if (lines.length) {
          const type: StitchType = sw < 0.8 ? 'run' : 'satin';
          const o = makeObject(id++, `${label} outline`, strokeColor, type, lines);
          if (type === 'satin') o.params.satinWidth = Math.round(Math.max(1, Math.min(7, sw)) * 10) / 10;
          objects.push(o);
        } else skippedTiny++;
      }
    }

    if (!objects.length) throw new Error(t('No fill or stroke shapes found in this SVG.'));
    if (skippedTiny) warnings.push(t('{0} shape(s) were too small to stitch and were skipped.', skippedTiny));
    if (objects.length > 400) warnings.push(t('{0} objects: stitching may be slow.', objects.length));

    // centre the artwork on the origin
    const bb = bbox(objects.flatMap((o) => o.paths))!;
    const cx = (bb.x0 + bb.x1) / 2;
    const cy = (bb.y0 + bb.y1) / 2;
    for (const o of objects) for (const p of o.paths) for (const q of p.pts) {
      q.x -= cx;
      q.y -= cy;
    }
    const width = bb.x1 - bb.x0;
    const height = bb.y1 - bb.y0;
    let scale = 1;
    const maxW = HOOP.width - 10;
    const maxH = HOOP.height - 10;
    if (width > maxW || height > maxH) {
      scale = Math.min(maxW / width, maxH / height);
      warnings.push(t('The artwork ({0} x {1} mm) is larger than the hoop and was scaled to {2} %.', width.toFixed(0), height.toFixed(0), (scale * 100).toFixed(0)));
    } else if (Math.max(width, height) < 8) {
      warnings.push(t('The artwork is only {0} x {1} mm. Check the SVG units, or set the size in the toolbar.', width.toFixed(1), height.toFixed(1)));
    }
    return { objects, width, height, scale, warnings };
  } finally {
    host.remove();
  }
}

function makeObject(id: number, name: string, color: string, type: StitchType, paths: Path[]): EmbObject {
  return { id, name, color, type, paths, params: defaultParams(type), enabled: true };
}

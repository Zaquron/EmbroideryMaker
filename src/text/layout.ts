import type { Font, Path as OtPath } from 'opentype.js';
import type { Path, Pt, TextSpec } from '../core/types';

export type { TextSpec };

export const defaultTextSpec = (): TextSpec => ({
  text: 'Text',
  font: 'roboto-slab',
  bold: true,
  height: 12,
  align: 'center',
  letterSpacing: 0,
  lineSpacing: 1,
  bend: 0,
});

/** A typeface = the Latin file plus the Latin-Extended file (ő, ű, č, ł …). */
export interface FontSet {
  latin: Font;
  ext?: Font;
}

/** Characters of `text` that no file of the typeface can draw. */
export function missingGlyphs(text: string, set: FontSet): string[] {
  const miss = new Set<string>();
  for (const ch of [...text]) {
    if (/\s/.test(ch)) continue;
    if (set.latin.charToGlyphIndex(ch) > 0) continue;
    if (set.ext && set.ext.charToGlyphIndex(ch) > 0) continue;
    miss.add(ch);
  }
  return [...miss];
}

function pickFont(set: FontSet, ch: string): Font {
  if (set.latin.charToGlyphIndex(ch) > 0) return set.latin;
  if (set.ext && set.ext.charToGlyphIndex(ch) > 0) return set.ext;
  return set.latin;
}

const FLAT_TOL = 0.08; // mm

function flatten(cmds: OtPath['commands']): Path[] {
  const out: Path[] = [];
  let cur: Pt[] = [];
  let x = 0;
  let y = 0;
  const flush = (closed: boolean) => {
    if (cur.length >= 2) {
      // drop duplicated closing point
      const a = cur[0];
      const b = cur[cur.length - 1];
      if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) cur.pop();
      if (cur.length >= 3) out.push({ pts: cur, closed });
    }
    cur = [];
  };
  for (const c of cmds) {
    if (c.type === 'M') {
      flush(true);
      x = c.x;
      y = c.y;
      cur.push({ x, y });
    } else if (c.type === 'L') {
      x = c.x;
      y = c.y;
      cur.push({ x, y });
    } else if (c.type === 'Q') {
      const n = Math.max(2, Math.ceil(Math.sqrt(Math.hypot(c.x - x, c.y - y) / FLAT_TOL) * 1.2));
      for (let i = 1; i <= n; i++) {
        const t = i / n;
        const u = 1 - t;
        cur.push({ x: u * u * x + 2 * u * t * c.x1 + t * t * c.x, y: u * u * y + 2 * u * t * c.y1 + t * t * c.y });
      }
      x = c.x;
      y = c.y;
    } else if (c.type === 'C') {
      const len = Math.hypot(c.x1 - x, c.y1 - y) + Math.hypot(c.x2 - c.x1, c.y2 - c.y1) + Math.hypot(c.x - c.x2, c.y - c.y2);
      const n = Math.max(3, Math.ceil(Math.sqrt(len / FLAT_TOL) * 1.2));
      for (let i = 1; i <= n; i++) {
        const t = i / n;
        const u = 1 - t;
        cur.push({
          x: u * u * u * x + 3 * u * u * t * c.x1 + 3 * u * t * t * c.x2 + t * t * t * c.x,
          y: u * u * u * y + 3 * u * u * t * c.y1 + 3 * u * t * t * c.y2 + t * t * t * c.y,
        });
      }
      x = c.x;
      y = c.y;
    } else if (c.type === 'Z') {
      flush(true);
    }
  }
  flush(true);
  return out;
}

function capHeightUnits(font: Font): number {
  const os2 = (font.tables as { os2?: { sCapHeight?: number } }).os2;
  const h = os2?.sCapHeight;
  return h && h > 0 ? h : font.unitsPerEm * 0.7;
}

/**
 * Turn text into closed outline paths in millimetres (y down), centred on the origin.
 * Outlines keep the font's winding, so fill them with the non-zero rule.
 */
export function layoutText(spec: TextSpec, set: FontSet): Path[] {
  const lines = spec.text.split(/\r?\n/);
  const em = spec.height / (capHeightUnits(set.latin) / set.latin.unitsPerEm); // font size in mm
  const k = em / set.latin.unitsPerEm;
  const lineH = em * 1.2 * spec.lineSpacing;

  const widths: number[] = [];
  const lineGlyphs: { paths: Path[]; x: number }[][] = [];
  lines.forEach((line) => {
    let x = 0;
    let prev: { font: Font; idx: number } | null = null;
    const glyphs: { paths: Path[]; x: number }[] = [];
    for (const ch of [...line]) {
      const font = pickFont(set, ch);
      const g = font.charToGlyph(ch);
      if (prev && prev.font === font) x += font.getKerningValue(font.glyphs.get(prev.idx), g) * k;
      const p = g.getPath(0, 0, em);
      glyphs.push({ paths: flatten(p.commands), x });
      x += (g.advanceWidth ?? 0) * (em / font.unitsPerEm) + spec.letterSpacing;
      prev = { font, idx: g.index };
    }
    widths.push(Math.max(0, x - spec.letterSpacing));
    lineGlyphs.push(glyphs);
  });

  const maxW = Math.max(0, ...widths);
  let paths: Path[] = [];
  lineGlyphs.forEach((glyphs, li) => {
    const off = spec.align === 'left' ? 0 : spec.align === 'right' ? maxW - widths[li] : (maxW - widths[li]) / 2;
    const base = li * lineH;
    for (const g of glyphs) {
      for (const p of g.paths) paths.push({ closed: true, pts: p.pts.map((q) => ({ x: q.x + g.x + off, y: q.y + base })) });
    }
  });
  if (!paths.length) return [];

  // centre on origin (horizontal: middle of the widest line; vertical: middle of the capital band)
  const totalH = (lines.length - 1) * lineH + spec.height;
  const cx = maxW / 2;
  const cy = -spec.height + totalH / 2; // baseline of line 0 is y=0, capitals reach up to -height
  paths = paths.map((p) => ({ closed: true, pts: p.pts.map((q) => ({ x: q.x - cx, y: q.y - cy })) }));

  const rad = (Math.abs(spec.bend) * Math.PI) / 180;
  if (rad > 0.01 && maxW > 0) {
    const R = maxW / rad;
    const arch = spec.bend > 0;
    paths = paths.map((p) => ({
      closed: true,
      pts: p.pts.map((q) => {
        const th = q.x / R;
        if (arch) {
          const r = R - q.y;
          return { x: r * Math.sin(th), y: R - r * Math.cos(th) };
        }
        const r = R + q.y;
        return { x: r * Math.sin(th), y: -R + r * Math.cos(th) };
      }),
    }));
    // re-centre vertically
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const p of paths) for (const q of p.pts) {
      y0 = Math.min(y0, q.y);
      y1 = Math.max(y1, q.y);
    }
    const mid = (y0 + y1) / 2;
    paths = paths.map((p) => ({ closed: true, pts: p.pts.map((q) => ({ x: q.x, y: q.y - mid })) }));
  }
  return paths;
}

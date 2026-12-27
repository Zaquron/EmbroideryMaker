import { defaultParams } from '../core/types';
import type { EmbObject, Path, Pt } from '../core/types';
import { t } from '../i18n';

/** One decoded machine command, absolute position in 0.1 mm (file orientation: +y = up). */
export interface StitchEvent {
  kind: 'stitch' | 'jump' | 'trim' | 'color' | 'end';
  x: number;
  y: number;
}

export interface DecodedStitches {
  format: 'DST' | 'EXP';
  events: StitchEvent[];
  /** Design label from the header, if the format has one. */
  label?: string;
}

/** Tajima .DST: 512 byte header, then 3 byte records with balanced-ternary x / y deltas (0.1 mm). */
export function readDst(bytes: Uint8Array): DecodedStitches {
  if (bytes.length < 512 + 3) throw new Error(t('This is not a valid DST file (too short).'));
  const events: StitchEvent[] = [];
  let x = 0;
  let y = 0;
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 512));
  const label = /LA:([^\r\n]*)/.exec(head)?.[1]?.trim();
  for (let i = 512; i + 2 < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    let dx = 0;
    let dy = 0;
    if (b0 & 0x01) dx += 1;
    if (b0 & 0x02) dx -= 1;
    if (b0 & 0x04) dx += 9;
    if (b0 & 0x08) dx -= 9;
    if (b1 & 0x01) dx += 3;
    if (b1 & 0x02) dx -= 3;
    if (b1 & 0x04) dx += 27;
    if (b1 & 0x08) dx -= 27;
    if (b2 & 0x04) dx += 81;
    if (b2 & 0x08) dx -= 81;
    if (b0 & 0x80) dy += 1;
    if (b0 & 0x40) dy -= 1;
    if (b0 & 0x20) dy += 9;
    if (b0 & 0x10) dy -= 9;
    if (b1 & 0x80) dy += 3;
    if (b1 & 0x40) dy -= 3;
    if (b1 & 0x20) dy += 27;
    if (b1 & 0x10) dy -= 27;
    if (b2 & 0x20) dy += 81;
    if (b2 & 0x10) dy -= 81;
    x += dx;
    y += dy;
    if ((b2 & 0xf3) === 0xf3) {
      events.push({ kind: 'end', x, y });
      break;
    }
    if ((b2 & 0xc3) === 0xc3) events.push({ kind: 'color', x, y });
    else if ((b2 & 0x83) === 0x83) events.push({ kind: 'jump', x, y });
    else events.push({ kind: 'stitch', x, y });
  }
  return { format: 'DST', events, label };
}

/**
 * .EXP (Melco / bernette): no header; stitch = dx dy (signed bytes), control = 0x80 code a b.
 * Codes: 01 colour change, 04 jump, 80 trim (a b are not a movement, usually 07 00), 02 stitch.
 */
export function readExp(bytes: Uint8Array): DecodedStitches {
  const events: StitchEvent[] = [];
  const s8 = (v: number): number => (v > 127 ? v - 256 : v);
  let x = 0;
  let y = 0;
  let i = 0;
  while (i + 1 < bytes.length) {
    const a = bytes[i];
    if (a === 0x80) {
      const code = bytes[i + 1];
      const dx = i + 3 < bytes.length ? s8(bytes[i + 2]) : 0;
      const dy = i + 3 < bytes.length ? s8(bytes[i + 3]) : 0;
      i += 4;
      if (code === 0x01) {
        // colour change / stop; some writers put a small move in the two extra bytes
        x += dx;
        y += dy;
        events.push({ kind: 'color', x, y });
      } else if (code === 0x80) {
        events.push({ kind: 'trim', x, y });
      } else if (code === 0x02) {
        x += dx;
        y += dy;
        events.push({ kind: 'stitch', x, y });
      } else if (code === 0x10) {
        events.push({ kind: 'end', x, y });
        break;
      } else {
        // 0x04 jump (and anything unknown): move without a needle drop
        x += dx;
        y += dy;
        events.push({ kind: 'jump', x, y });
      }
    } else {
      x += s8(a);
      y += s8(bytes[i + 1]);
      i += 2;
      events.push({ kind: 'stitch', x, y });
    }
  }
  if (events.length && events[events.length - 1].kind !== 'end') events.push({ kind: 'end', x, y });
  return { format: 'EXP', events };
}

/** Thread colours given to the colour blocks (DST / EXP carry no colours), cycled. */
export const BLOCK_COLORS = ['#1565c0', '#d32f2f', '#2e7d32', '#212121', '#f9a825', '#6a1b9a', '#00838f', '#ef6c00', '#8d6e63', '#ec407a'];

export interface StitchImport {
  objects: EmbObject[];
  /** Size of the stitched area (mm). */
  width: number;
  height: number;
  stitches: number;
  jumps: number;
  colorBlocks: number;
}

/**
 * Turn decoded commands into editable objects: one running-stitch object per colour block, one path per
 * continuous stitching sequence (jumps separate them). The stitches are kept exactly as they were (`exact`).
 * Coordinates are centred on the middle of the stitched area, y pointing down.
 */
export function stitchesToObjects(dec: DecodedStitches): StitchImport {
  const blocks: Pt[][][] = [[]];
  let seg: Pt[] = [];
  let jumps = 0;
  let stitches = 0;
  const flush = (): void => {
    if (seg.length >= 2) blocks[blocks.length - 1].push(seg);
    seg = [];
  };
  let px = 0;
  let py = 0;
  for (const e of dec.events) {
    const p = { x: e.x / 10, y: -e.y / 10 };
    if (e.kind === 'stitch') {
      if (!seg.length) seg.push({ x: px, y: py });
      seg.push(p);
      stitches++;
    } else if (e.kind === 'jump') {
      flush();
      jumps++;
    } else if (e.kind === 'trim') {
      flush();
    } else if (e.kind === 'color') {
      flush();
      if (blocks[blocks.length - 1].length) blocks.push([]);
    } else break;
    px = p.x;
    py = p.y;
  }
  flush();
  const used = blocks.filter((b) => b.length);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const b of used) for (const s of b) for (const q of s) {
    x0 = Math.min(x0, q.x);
    y0 = Math.min(y0, q.y);
    x1 = Math.max(x1, q.x);
    y1 = Math.max(y1, q.y);
  }
  if (!used.length) return { objects: [], width: 0, height: 0, stitches: 0, jumps, colorBlocks: 0 };
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const objects: EmbObject[] = used.map((b, i) => {
    const paths: Path[] = b.map((s) => ({ closed: false, pts: s.map((q) => ({ x: q.x - cx, y: q.y - cy })) }));
    const n = b.reduce((a, s) => a + s.length - 1, 0);
    const params = defaultParams('run');
    params.exact = true;
    return { id: i + 1, name: t('{0} colour {1} ({2} stitches)', dec.format, i + 1, n), color: BLOCK_COLORS[i % BLOCK_COLORS.length], type: 'run', paths, params, enabled: true };
  });
  return { objects, width: x1 - x0, height: y1 - y0, stitches, jumps, colorBlocks: used.length };
}

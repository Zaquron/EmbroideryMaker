/**
 * Illustrator (.ai) and PDF vector import. Modern .ai files are PDF files with extra private data, so the page's
 * content stream is interpreted and written out as an SVG string, which the normal SVG importer then handles.
 * Supported: paths (m l c v y h re), fills and strokes (even-odd too), RGB / Gray / CMYK / ICC / Separation /
 * DeviceN colours, q/Q/cm, Form XObjects. Ignored with a warning: text, images, gradients, clipping.
 */
import { importSvg, type ImportResult } from '../svg/import';
import { Kw, Lexer, Name, PdfDoc, Stream, type Dict, type PdfValue } from './pdf';

type M = [number, number, number, number, number, number];
const mul = (a: M, b: M): M => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5],
];
const PT = 25.4 / 72;
const f = (n: number): string => String(Math.round(n * 1000) / 1000);
const hex = (r: number, g: number, b: number): string =>
  '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');

interface CS {
  kind: 'gray' | 'rgb' | 'cmyk' | 'sep' | 'pattern' | 'lab';
  n: number;
  alt?: CS;
  tint?: PdfValue;
}
const GRAY: CS = { kind: 'gray', n: 1 };
const RGB: CS = { kind: 'rgb', n: 3 };
const CMYK: CS = { kind: 'cmyk', n: 4 };

interface GState {
  ctm: M;
  fill: string;
  stroke: string;
  fillCS: CS;
  strokeCS: CS;
  lw: number;
  cap: number;
  join: number;
}

export class AiError extends Error {
  constructor(public code: 'encrypted' | 'nopdf' | 'empty' | 'broken', msg: string) {
    super(msg);
  }
}

function cmyk(c: number, m: number, y: number, k: number): string {
  return hex((1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k));
}

export async function aiToSvg(bytes: Uint8Array): Promise<{ svg: string; warnings: string[] }> {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  if (!head.includes('%PDF-') && !head.includes('%!PS-Adobe')) throw new AiError('nopdf', 'not a PDF/AI file');
  let doc: PdfDoc;
  try {
    doc = await PdfDoc.parse(bytes);
  } catch (e) {
    if (e instanceof Error && e.message === 'encrypted') throw new AiError('encrypted', 'encrypted');
    throw new AiError('broken', String(e));
  }
  const page = doc.firstPage();
  if (!page) throw new AiError('nopdf', 'no PDF page found (old PostScript-based .ai?)');

  const warnings = new Set<string>();
  const box = doc.array(page.CropBox) ?? doc.array(page.MediaBox) ?? [0, 0, 612, 792];
  const bx = box.map((v) => doc.num(v));
  const x0 = Math.min(bx[0], bx[2]);
  const x1 = Math.max(bx[0], bx[2]);
  const y0 = Math.min(bx[1], bx[3]);
  const y1 = Math.max(bx[1], bx[3]);
  const W = x1 - x0;
  const H = y1 - y0;
  const base: M = [1, 0, 0, -1, -x0, y1];

  // page content
  const contents: Uint8Array[] = [];
  const c = doc.get(page.Contents);
  const list = Array.isArray(c) ? c : c !== undefined ? [c] : [];
  for (const item of list) {
    const s = doc.get(item);
    if (s instanceof Stream) contents.push(await doc.streamData(s));
  }
  if (!contents.length) throw new AiError('empty', 'page has no content');
  const total = contents.reduce((a, b) => a + b.length + 1, 0);
  const content = new Uint8Array(total);
  let o = 0;
  for (const part of contents) {
    content.set(part, o);
    o += part.length;
    content[o++] = 10;
  }

  const out: string[] = [];

  const evalTint = (cs: CS, comps: number[]): string => {
    const alt = cs.alt ?? GRAY;
    const fn = doc.get(cs.tint);
    let vals: number[] | undefined;
    const d = doc.dict(fn);
    const ft = d ? doc.num(d.FunctionType, -1) : -1;
    if (ft === 2 && d) {
      const c0 = (doc.array(d.C0) ?? [0]).map((v) => doc.num(v));
      const c1 = (doc.array(d.C1) ?? [1]).map((v) => doc.num(v, 1));
      const n = doc.num(d.N, 1);
      const x = comps[0] ?? 0;
      vals = c0.map((a, i) => a + Math.pow(x, n) * ((c1[i] ?? 1) - a));
    } else if (ft === 4 && fn instanceof Stream) {
      vals = await_ps(fn, comps, alt.n);
    }
    if (!vals) {
      warnings.add('Spot colour approximated.');
      const t = comps[0] ?? 1;
      return hex(1 - t * 0.6, 1 - t * 0.6, 1 - t * 0.6);
    }
    return csColor(alt, vals);
  };

  const psCache = new Map<Stream, string[]>();
  const psProgs = new Map<Stream, Uint8Array>();
  // type 4 functions need decoded data; pre-decode lazily before interpreting
  const await_ps = (fn: Stream, comps: number[], nOut: number): number[] | undefined => {
    const data = psProgs.get(fn);
    if (!data) return undefined;
    let toks = psCache.get(fn);
    if (!toks) {
      toks = new TextDecoder('latin1').decode(data).replace(/[{}]/g, ' $& ').split(/\s+/).filter(Boolean);
      psCache.set(fn, toks);
    }
    const stack = [...comps];
    const run = (from: number): number => {
      let i = from;
      while (i < toks!.length) {
        const t = toks![i];
        if (t === '{') {
          i++;
          continue;
        }
        if (t === '}') return i + 1;
        const n = parseFloat(t);
        if (!Number.isNaN(n)) stack.push(n);
        else if (t === 'dup') stack.push(stack[stack.length - 1]);
        else if (t === 'pop') stack.pop();
        else if (t === 'exch') {
          const a = stack.pop()!;
          const b = stack.pop()!;
          stack.push(a, b);
        } else if (t === 'copy') {
          const k = stack.pop()!;
          stack.push(...stack.slice(stack.length - k));
        } else if (t === 'index') {
          const k = stack.pop()!;
          stack.push(stack[stack.length - 1 - k]);
        } else if (t === 'roll') {
          const j = stack.pop()!;
          const nn = stack.pop()!;
          const seg = stack.splice(stack.length - nn, nn);
          const r = ((j % nn) + nn) % nn;
          stack.push(...seg.slice(nn - r), ...seg.slice(0, nn - r));
        } else if (['add', 'sub', 'mul', 'div', 'exp', 'atan', 'mod', 'idiv'].includes(t)) {
          const b = stack.pop()!;
          const a = stack.pop()!;
          stack.push(t === 'add' ? a + b : t === 'sub' ? a - b : t === 'mul' ? a * b : t === 'div' ? a / (b || 1) : t === 'exp' ? Math.pow(a, b) : t === 'mod' ? a % b : t === 'idiv' ? Math.trunc(a / b) : Math.atan2(a, b));
        } else if (['neg', 'abs', 'sqrt', 'sin', 'cos', 'ln', 'log', 'cvi', 'cvr', 'floor', 'ceiling', 'round', 'truncate'].includes(t)) {
          const a = stack.pop()!;
          stack.push(t === 'neg' ? -a : t === 'abs' ? Math.abs(a) : t === 'sqrt' ? Math.sqrt(a) : t === 'sin' ? Math.sin((a * Math.PI) / 180) : t === 'cos' ? Math.cos((a * Math.PI) / 180) : t === 'ln' ? Math.log(a) : t === 'log' ? Math.log10(a) : t === 'floor' ? Math.floor(a) : t === 'ceiling' ? Math.ceil(a) : t === 'round' ? Math.round(a) : t === 'cvi' || t === 'truncate' ? Math.trunc(a) : a);
        } else if (['eq', 'ne', 'gt', 'ge', 'lt', 'le'].includes(t)) {
          const b = stack.pop()!;
          const a = stack.pop()!;
          stack.push(+(t === 'eq' ? a === b : t === 'ne' ? a !== b : t === 'gt' ? a > b : t === 'ge' ? a >= b : t === 'lt' ? a < b : a <= b));
        } else if (t === 'true') stack.push(1);
        else if (t === 'false') stack.push(0);
        else if (t === 'if' || t === 'ifelse') {
          /* handled below via block skipping */
        }
        i++;
      }
      return i;
    };
    // minimal support for { } blocks: execute straight-line code; conditionals are evaluated by block selection
    const exec = (from: number): number => {
      let i = from;
      const blocks: [number, number][] = [];
      const start = i;
      void start;
      while (i < toks!.length) {
        const t = toks![i];
        if (t === '{') {
          // find matching }
          let depth = 1;
          let j = i + 1;
          while (j < toks!.length && depth) {
            if (toks![j] === '{') depth++;
            else if (toks![j] === '}') depth--;
            j++;
          }
          blocks.push([i + 1, j - 1]);
          i = j;
          continue;
        }
        if (t === '}') return i + 1;
        if (t === 'if') {
          const cond = stack.pop();
          const b = blocks.pop();
          if (b && cond) execRange(b[0], b[1]);
        } else if (t === 'ifelse') {
          const cond = stack.pop();
          const b2 = blocks.pop();
          const b1 = blocks.pop();
          const b = cond ? b1 : b2;
          if (b) execRange(b[0], b[1]);
        } else {
          // run a single token through the simple evaluator
          const save = toks!;
          toks = [t];
          run(0);
          toks = save;
        }
        i++;
      }
      return i;
    };
    const execRange = (a: number, b: number): void => {
      const save = toks!;
      toks = save.slice(a, b);
      psCache.set(fn, save);
      exec(0);
      toks = save;
    };
    try {
      toks = psCache.get(fn)!;
      exec(toks.indexOf('{') + 1 > 0 ? toks.indexOf('{') + 1 : 0);
    } catch {
      return undefined;
    }
    const res = stack.slice(-nOut);
    return res.length === nOut && res.every(Number.isFinite) ? res : undefined;
  };

  const csColor = (cs: CS, v: number[]): string => {
    switch (cs.kind) {
      case 'gray':
        return hex(v[0] ?? 0, v[0] ?? 0, v[0] ?? 0);
      case 'rgb':
        return hex(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0);
      case 'cmyk':
        return cmyk(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0, v[3] ?? 0);
      case 'sep':
        return evalTint(cs, v);
      case 'lab':
        return '#808080';
      default:
        warnings.add('Pattern or gradient fills are replaced by a flat colour.');
        return '#808080';
    }
  };

  const toCS = (v: PdfValue | undefined, res: Dict, depth = 0): CS => {
    const r = doc.get(v);
    if (depth > 6) return GRAY;
    if (r instanceof Name) {
      const n = r.name;
      if (n === 'DeviceGray' || n === 'G' || n === 'CalGray') return GRAY;
      if (n === 'DeviceRGB' || n === 'RGB' || n === 'CalRGB') return RGB;
      if (n === 'DeviceCMYK' || n === 'CMYK') return CMYK;
      if (n === 'Pattern') return { kind: 'pattern', n: 0 };
      const cd = doc.dict(res.ColorSpace);
      if (cd && cd[n] !== undefined) return toCS(cd[n], res, depth + 1);
      return GRAY;
    }
    if (Array.isArray(r) && r.length) {
      const k = doc.name(r[0]);
      if (k === 'ICCBased') {
        const s = doc.get(r[1]);
        const n = s instanceof Stream ? doc.num(s.dict.N, 3) : 3;
        return n === 1 ? GRAY : n === 4 ? CMYK : RGB;
      }
      if (k === 'CalRGB') return RGB;
      if (k === 'CalGray') return GRAY;
      if (k === 'Lab') return { kind: 'lab', n: 3 };
      if (k === 'Indexed') return { kind: 'pattern', n: 1 };
      if (k === 'Pattern') return { kind: 'pattern', n: 0 };
      if (k === 'Separation' || k === 'DeviceN') {
        const names = k === 'Separation' ? 1 : (doc.array(r[1]) ?? []).length;
        const alt = toCS(r[2], res, depth + 1);
        return { kind: 'sep', n: names, alt, tint: r[3] };
      }
      if (k === 'DeviceRGB') return RGB;
      if (k === 'DeviceGray') return GRAY;
      if (k === 'DeviceCMYK') return CMYK;
    }
    return GRAY;
  };

  const initial = (): GState => ({ ctm: base, fill: '#000000', stroke: '#000000', fillCS: GRAY, strokeCS: GRAY, lw: 1, cap: 0, join: 0 });

  /** Pre-decode every function stream reachable from colour spaces so evaluation stays synchronous. */
  const prepareFns = async (res: Dict | undefined): Promise<void> => {
    const cd = res ? doc.dict(res.ColorSpace) : undefined;
    if (!cd) return;
    for (const v of Object.values(cd)) {
      const a = doc.array(v);
      if (!a) continue;
      const fn = doc.get(a[3]);
      if (fn instanceof Stream && doc.num(fn.dict.FunctionType, -1) === 4) psProgs.set(fn, await doc.streamData(fn));
    }
  };

  let opCount = 0;
  const runStream = async (data: Uint8Array, res: Dict, gs0: GState, depth: number): Promise<void> => {
    if (depth > 8) return;
    await prepareFns(res);
    const lx = new Lexer(data, 0);
    const stack: PdfValue[] = [];
    const gstack: GState[] = [];
    let gs: GState = { ...gs0 };
    let d: string[] = [];
    let cur: [number, number] = [0, 0];
    let start: [number, number] = [0, 0];
    let evenOdd = false;
    let clipPending = false;
    const num = (i: number): number => {
      const v = stack[i];
      return typeof v === 'number' ? v : 0;
    };
    const tp = (x: number, y: number): [number, number] => [gs.ctm[0] * x + gs.ctm[2] * y + gs.ctm[4], gs.ctm[1] * x + gs.ctm[3] * y + gs.ctm[5]];
    const P = (x: number, y: number): string => {
      const [a, b] = tp(x, y);
      return `${f(a)} ${f(b)}`;
    };
    const paint = (fill: boolean, stroke: boolean, eo: boolean): void => {
      if (d.length && (fill || stroke)) {
        const sc = Math.sqrt(Math.abs(gs.ctm[0] * gs.ctm[3] - gs.ctm[1] * gs.ctm[2]));
        const attrs = [
          fill ? `fill="${gs.fill}"${eo ? ' fill-rule="evenodd"' : ''}` : 'fill="none"',
          stroke ? `stroke="${gs.stroke}" stroke-width="${f(Math.max(gs.lw * sc, 0.05))}" stroke-linecap="${['butt', 'round', 'square'][gs.cap] ?? 'butt'}" stroke-linejoin="${['miter', 'round', 'bevel'][gs.join] ?? 'miter'}"` : '',
        ];
        out.push(`<path d="${d.join(' ')}" ${attrs.join(' ')}/>`);
      }
      d = [];
    };
    const endPath = (): void => {
      if (clipPending) warnings.add('Clipping masks are ignored.');
      clipPending = false;
      d = [];
    };
    const setColor = (isFill: boolean, n: number): void => {
      const cs = isFill ? gs.fillCS : gs.strokeCS;
      const nums = stack.filter((v): v is number => typeof v === 'number');
      const col = csColor(cs, nums.slice(0, Math.max(cs.n, n)));
      if (isFill) gs.fill = col;
      else gs.stroke = col;
    };

    for (;;) {
      const v = lx.value(false);
      if (v === undefined) break;
      if (!(v instanceof Kw)) {
        stack.push(v);
        continue;
      }
      if (++opCount > 3_000_000) throw new AiError('broken', 'content too large');
      const op = v.kw;
      switch (op) {
        case 'q':
          gstack.push({ ...gs });
          break;
        case 'Q':
          if (gstack.length) gs = gstack.pop()!;
          break;
        case 'cm':
          gs.ctm = mul([num(0), num(1), num(2), num(3), num(4), num(5)], gs.ctm);
          break;
        case 'w':
          gs.lw = num(0);
          break;
        case 'J':
          gs.cap = num(0);
          break;
        case 'j':
          gs.join = num(0);
          break;
        case 'm':
          d.push(`M${P(num(0), num(1))}`);
          cur = start = [num(0), num(1)];
          break;
        case 'l':
          d.push(`L${P(num(0), num(1))}`);
          cur = [num(0), num(1)];
          break;
        case 'c':
          d.push(`C${P(num(0), num(1))} ${P(num(2), num(3))} ${P(num(4), num(5))}`);
          cur = [num(4), num(5)];
          break;
        case 'v':
          d.push(`C${P(cur[0], cur[1])} ${P(num(0), num(1))} ${P(num(2), num(3))}`);
          cur = [num(2), num(3)];
          break;
        case 'y':
          d.push(`C${P(num(0), num(1))} ${P(num(2), num(3))} ${P(num(2), num(3))}`);
          cur = [num(2), num(3)];
          break;
        case 'h':
          d.push('Z');
          cur = start;
          break;
        case 're': {
          const [x, y, w, h] = [num(0), num(1), num(2), num(3)];
          d.push(`M${P(x, y)} L${P(x + w, y)} L${P(x + w, y + h)} L${P(x, y + h)} Z`);
          cur = start = [x, y];
          break;
        }
        case 'f':
        case 'F':
          paint(true, false, false);
          break;
        case 'f*':
          paint(true, false, true);
          break;
        case 'S':
          paint(false, true, false);
          break;
        case 's':
          d.push('Z');
          paint(false, true, false);
          break;
        case 'B':
          paint(true, true, false);
          break;
        case 'B*':
          paint(true, true, true);
          break;
        case 'b':
          d.push('Z');
          paint(true, true, false);
          break;
        case 'b*':
          d.push('Z');
          paint(true, true, true);
          break;
        case 'n':
          endPath();
          break;
        case 'W':
        case 'W*':
          clipPending = true;
          evenOdd = op === 'W*';
          void evenOdd;
          break;
        case 'g':
          gs.fillCS = GRAY;
          gs.fill = csColor(GRAY, [num(0)]);
          break;
        case 'G':
          gs.strokeCS = GRAY;
          gs.stroke = csColor(GRAY, [num(0)]);
          break;
        case 'rg':
          gs.fillCS = RGB;
          gs.fill = hex(num(0), num(1), num(2));
          break;
        case 'RG':
          gs.strokeCS = RGB;
          gs.stroke = hex(num(0), num(1), num(2));
          break;
        case 'k':
          gs.fillCS = CMYK;
          gs.fill = cmyk(num(0), num(1), num(2), num(3));
          break;
        case 'K':
          gs.strokeCS = CMYK;
          gs.stroke = cmyk(num(0), num(1), num(2), num(3));
          break;
        case 'cs':
        case 'CS': {
          const cs = toCS(stack[0], res);
          const init = cs.kind === 'cmyk' ? [0, 0, 0, 1] : cs.kind === 'sep' ? new Array(cs.n).fill(1) : new Array(cs.n || 1).fill(0);
          if (op === 'cs') {
            gs.fillCS = cs;
            gs.fill = csColor(cs, init);
          } else {
            gs.strokeCS = cs;
            gs.stroke = csColor(cs, init);
          }
          break;
        }
        case 'sc':
        case 'scn':
          setColor(true, 0);
          break;
        case 'SC':
        case 'SCN':
          setColor(false, 0);
          break;
        case 'Do': {
          const xo = doc.dict(res.XObject);
          const nm = stack[0] instanceof Name ? (stack[0] as Name).name : '';
          const target = xo ? doc.get(xo[nm]) : undefined;
          if (target instanceof Stream) {
            const st = doc.name(target.dict.Subtype);
            if (st === 'Form') {
              const mat = (doc.array(target.dict.Matrix) ?? [1, 0, 0, 1, 0, 0]).map((q) => doc.num(q)) as M;
              const sub: GState = { ...gs, ctm: mul(mat, gs.ctm) };
              const fres = doc.dict(target.dict.Resources) ?? res;
              await runStream(await doc.streamData(target), fres, sub, depth + 1);
            } else if (st === 'Image') warnings.add('Embedded pictures are skipped (use Trace image on the picture instead).');
          }
          break;
        }
        case 'BT':
        case 'Tj':
        case 'TJ':
        case "'":
        case '"':
          warnings.add('Text is skipped: convert text to outlines in Illustrator (Type → Create Outlines) first.');
          break;
        case 'sh':
          warnings.add('Pattern or gradient fills are replaced by a flat colour.');
          break;
        case 'BI': {
          warnings.add('Embedded pictures are skipped (use Trace image on the picture instead).');
          // skip inline image data up to EI
          const b = lx.b;
          let p = lx.pos;
          while (p < b.length - 2 && !((b[p] === 0x45 && b[p + 1] === 0x49) && (b[p - 1] === 10 || b[p - 1] === 32 || b[p - 1] === 13) && (b[p + 2] === 10 || b[p + 2] === 32 || b[p + 2] === 13))) p++;
          lx.pos = p + 2;
          break;
        }
        default:
          break;
      }
      stack.length = 0;
    }
  };

  const res = doc.dict(page.Resources) ?? {};
  await runStream(content, res, initial(), 0);
  if (!out.length) throw new AiError('empty', 'no vector shapes found on the first page');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${f(W * PT)}mm" height="${f(H * PT)}mm" viewBox="0 0 ${f(W)} ${f(H)}">${out.join('')}</svg>`;
  return { svg, warnings: [...warnings] };
}

export async function importAi(bytes: Uint8Array): Promise<ImportResult> {
  const { svg, warnings } = await aiToSvg(bytes);
  const res = importSvg(svg);
  res.warnings.push(...warnings);
  return res;
}

import { buildStitches } from '../core/sequence';
import { bbox } from '../core/geometry';
import { mergeColorOrder } from '../core/ops';
import { HOOP } from '../core/types';
import type { EmbObject } from '../core/types';
import type { ImportResult } from '../svg/import';
import { t } from '../i18n';
import { DEFAULT_TRACE, inkBounds, traceImage } from '../trace/trace';
import type { TraceCache, TraceOptions, TraceResult } from '../trace/trace';
import type { RGBAImage } from '../trace/types';
import { showDialog } from './dialog';
import type { Field, Values } from './dialog';

const MAX_SIDE = 900;
const MIN_SIDE = 500;
const PREVIEW = 270;

/** Decode an image file to RGBA pixels at a good working size (transparent areas become white). */
export async function decodeImage(file: Blob): Promise<{ img: RGBAImage; canvas: HTMLCanvasElement }> {
  const bmp = await createImageBitmap(file);
  const longest = Math.max(bmp.width, bmp.height);
  let s = Math.min(1, MAX_SIDE / longest);
  if (longest * s < MIN_SIDE) s = MIN_SIDE / longest;
  const w = Math.max(1, Math.round(bmp.width * s));
  const h = Math.max(1, Math.round(bmp.height * s));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const d = ctx.getImageData(0, 0, w, h);
  return { img: { width: w, height: h, data: d.data }, canvas };
}

function drawResult(c: HTMLCanvasElement, r: TraceResult): void {
  const k = PREVIEW / Math.max(r.widthMm, r.heightMm);
  c.width = Math.max(1, Math.round(r.widthMm * k));
  c.height = Math.max(1, Math.round(r.heightMm * k));
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const o of r.objects) {
    if (o.type === 'fill') {
      ctx.beginPath();
      for (const p of o.paths) {
        p.pts.forEach((q, i) => (i ? ctx.lineTo(q.x * k, q.y * k) : ctx.moveTo(q.x * k, q.y * k)));
        ctx.closePath();
      }
      ctx.fillStyle = o.color;
      ctx.fill('evenodd');
    } else {
      ctx.strokeStyle = o.color;
      ctx.lineWidth = Math.max(1, (o.type === 'satin' ? o.params.satinWidth : 0.5) * k);
      for (const p of o.paths) {
        ctx.beginPath();
        p.pts.forEach((q, i) => (i ? ctx.lineTo(q.x * k, q.y * k) : ctx.moveTo(q.x * k, q.y * k)));
        if (p.closed) ctx.closePath();
        ctx.stroke();
      }
    }
  }
}

/** Move the traced objects so that the artwork is centred on the origin; scale down if larger than the hoop. */
export function toImportResult(r: TraceResult): ImportResult {
  const objects: EmbObject[] = r.objects.map((o) => ({ ...o, paths: o.paths.map((p) => ({ closed: p.closed, pts: p.pts.map((q) => ({ ...q })) })) }));
  const warnings = r.notes.map((n) => t(n.text, ...n.args));
  const bb = bbox(objects.flatMap((o) => o.paths));
  if (!bb) return { objects, width: 0, height: 0, scale: 1, warnings };
  const cx = (bb.x0 + bb.x1) / 2;
  const cy = (bb.y0 + bb.y1) / 2;
  for (const o of objects) for (const p of o.paths) for (const q of p.pts) {
    q.x -= cx;
    q.y -= cy;
  }
  const width = bb.x1 - bb.x0;
  const height = bb.y1 - bb.y0;
  // fewer thread changes: same-colour areas and lines follow each other wherever the layering allows it
  const tmp = { objects, scale: 1, offset: { x: 0, y: 0 } };
  mergeColorOrder(tmp);
  objects.splice(0, objects.length, ...tmp.objects);
  let scale = 1;
  const maxW = HOOP.width - 10;
  const maxH = HOOP.height - 10;
  if (width > maxW || height > maxH) {
    scale = Math.min(maxW / width, maxH / height);
    warnings.push(t('The artwork ({0} x {1} mm) is larger than the hoop and was scaled to {2} %.', width.toFixed(0), height.toFixed(0), (scale * 100).toFixed(0)));
  }
  return { objects, width, height, scale, warnings };
}

export interface TraceDone {
  result: ImportResult;
  replace: boolean;
}

/** The "Trace image" dialog: options on the right, original + live preview on top. */
export async function openTraceDialog(file: File, hasObjects: boolean, done: (d: TraceDone) => void): Promise<void> {
  let src: { img: RGBAImage; canvas: HTMLCanvasElement };
  try {
    src = await decodeImage(file);
  } catch {
    alert(t('Could not read this image file.'));
    return;
  }
  const { img } = src;
  const d = DEFAULT_TRACE;
  const cache: TraceCache = {};
  // start at a size where the drawing itself (not the white margin around it) fills the hoop, 5 mm to spare
  const ib = inkBounds(img, d, cache) ?? { x0: 0, y0: 0, x1: img.width, y1: img.height };
  const cw = ib.x1 - ib.x0;
  const ch = ib.y1 - ib.y0;
  const fitW = Math.max(10, Math.min(500, Math.floor(Math.min(((HOOP.width - 10) / cw) * img.width, ((HOOP.height - 10) / ch) * img.width) * 0.98 * 2) / 2));
  const fields: Field[] = [
    { key: 'mode', label: 'Trace as', type: 'select', value: d.mode, options: [['auto', 'Areas and lines (automatic)'], ['areas', 'Filled areas only'], ['lines', 'Centre lines only']] },
    { key: 'colors', label: 'Colours (maximum)', type: 'number', value: d.colors, min: 1, max: 8, step: 1 },
    { key: 'bg', label: 'Ignore background colour', type: 'check', value: d.removeBackground },
    { key: 'width', label: 'Width (mm)', type: 'number', value: fitW, min: 5, max: 500, step: 0.5 },
    { key: 'minf', label: 'Smallest detail (mm)', type: 'number', value: d.minFeatureMm, min: 0.2, max: 5, step: 0.1 },
    { key: 'lineMax', label: 'Lines thinner than (mm)', type: 'number', value: d.lineMaxMm, min: 0.5, max: 7, step: 0.1 },
    { key: 'lineStyle', label: 'Line stitch', type: 'select', value: d.lineStyle, options: [['auto', 'Match line thickness'], ['run', 'Running stitch'], ['satin', 'Narrow satin']] },
    { key: 'satinW', label: 'Narrow satin width (mm)', type: 'number', value: d.satinWidthMm, min: 0.8, max: 7, step: 0.1 },
    { key: 'smooth', label: 'Smoothing (mm)', type: 'number', value: d.smoothMm, min: 0.02, max: 1, step: 0.02 },
    { key: 'overlap', label: 'Overlap between colours (mm)', type: 'number', value: d.overlapMm, min: 0, max: 1, step: 0.05 },
    { key: 'outline', label: 'Outline around areas', type: 'check', value: d.outline },
  ];
  if (hasObjects) fields.push({ key: 'place', label: 'Place', type: 'select', value: 'add', options: [['add', 'Add to the design'], ['replace', 'Replace the design']] });
  fields.push(
    { key: 'info', label: '', type: 'note', value: '' },
    { key: 'tip', label: '', type: 'note', value: 'Tip: pen or pencil drawings work best with 1 colour; for logos choose the number of colours you see.' },
  );

  let last: TraceResult | null = null;
  let timer = 0;
  let seq = 0;
  let canvasOut: HTMLCanvasElement;
  let okBtn: HTMLButtonElement | null = null;
  let lastKey = '';
  let lastInfo = '';

  const optsOf = (v: Values): TraceOptions => ({
    ...DEFAULT_TRACE,
    mode: v.mode as TraceOptions['mode'],
    colors: Math.max(1, Math.min(8, Math.round(Number(v.colors) || 1))),
    removeBackground: !!v.bg,
    widthMm: Math.max(5, Number(v.width) || fitW),
    minFeatureMm: Math.max(0.2, Number(v.minf) || d.minFeatureMm),
    lineMaxMm: Math.max(0.5, Number(v.lineMax) || d.lineMaxMm),
    lineStyle: v.lineStyle as TraceOptions['lineStyle'],
    satinWidthMm: Math.max(0.8, Number(v.satinW) || d.satinWidthMm),
    smoothMm: Math.max(0.02, Number(v.smooth) || d.smoothMm),
    overlapMm: Math.max(0, Number(v.overlap) || 0),
    outline: !!v.outline,
  });

  const run = (v: Values, setNote: (k: string, text: string) => void): void => {
    const my = ++seq;
    clearTimeout(timer);
    const key = JSON.stringify(optsOf(v));
    if (last && key === lastKey) {
      setNote('info', lastInfo); // nothing changed (e.g. the field only lost focus)
      return;
    }
    setNote('info', t('Tracing…'));
    timer = window.setTimeout(() => {
      if (my !== seq) return;
      try {
        const r = traceImage(img, optsOf(v), cache);
        last = r;
        lastKey = key;
        drawResult(canvasOut, r);
        if (okBtn) okBtn.disabled = !r.objects.length;
        if (!r.objects.length) {
          lastInfo = r.notes.map((n) => t(n.text, ...n.args)).join(' ');
          setNote('info', lastInfo);
          return;
        }
        let stitches = 0;
        let jumps = 0;
        try {
          const st = buildStitches({ objects: r.objects, scale: 1, offset: { x: 0, y: 0 } });
          stitches = st.stitchCount;
          jumps = st.jumpCount;
        } catch {
          /* preview only */
        }
        const bb = bbox(r.objects.flatMap((o) => o.paths))!;
        const cwMm = bb.x1 - bb.x0;
        const chMm = bb.y1 - bb.y0;
        const big = cwMm > HOOP.width || chMm > HOOP.height ? ' ' + t('outside the hoop!') : '';
        lastInfo = `${t('{0} area(s) + {1} line(s) in {2} colour(s) · {3} stitches · {4} jumps · {5} × {6} mm', r.areas, r.lines, r.colors, stitches, jumps, cwMm.toFixed(0), chMm.toFixed(0))}${big}`;
        setNote('info', lastInfo);
      } catch (e) {
        setNote('info', e instanceof Error ? e.message : String(e));
      }
    }, 250);
  };

  const box = showDialog({
    title: 'Trace image',
    fields,
    okText: 'Create',
    onChange: run,
    onOk: (v) => {
      // the preview may be a moment behind the fields: trace again if the settings changed since
      const r = last && JSON.stringify(optsOf(v)) === lastKey ? last : traceImage(img, optsOf(v), cache);
      if (!r.objects.length) {
        alert(t(r.notes[0]?.text ?? 'Nothing to stitch was found.'));
        return;
      }
      done({ result: toImportResult(r), replace: !hasObjects || v.place === 'replace' });
    },
  });
  box.classList.add('trace');
  okBtn = box.querySelector('.dbtns .primary');
  (box.querySelector('.dnote') as HTMLElement | null)?.style.setProperty('min-height', '3.9em'); // keeps the buttons from jumping while it updates
  const row = document.createElement('div');
  row.className = 'tracepreview';
  const cOrig = document.createElement('canvas');
  const k = PREVIEW / Math.max(img.width, img.height);
  cOrig.width = Math.round(img.width * k);
  cOrig.height = Math.round(img.height * k);
  cOrig.getContext('2d')!.drawImage(src.canvas, 0, 0, cOrig.width, cOrig.height);
  canvasOut = document.createElement('canvas');
  canvasOut.width = cOrig.width;
  canvasOut.height = cOrig.height;
  row.append(cOrig, canvasOut);
  box.querySelector('h3')!.after(row);
}

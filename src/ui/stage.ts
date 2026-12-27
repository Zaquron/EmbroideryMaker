import { luminance } from './theme';
import { HOOP } from '../core/types';
import { translateObjects } from '../core/ops';
import { checkpoint, recomputeSoon, state, subscribe } from '../state';
import { addPolyline, addShape, commit, openTextDialog, selectObject } from './actions';
import { t } from '../i18n';

/** Hoop view: draws the stitches, lets the user move the design, zoom and pan. */
export class Stage {
  private ctx: CanvasRenderingContext2D;
  private view = { cx: 0, cy: 0, zoom: 4 };
  private w = 100;
  private h = 100;
  private drag: null | { mode: 'move' | 'moveobj' | 'pan' | 'shape'; sx: number; sy: number; ox: number; oy: number; moved: boolean; lx: number; ly: number; a?: { x: number; y: number } } = null;
  /** Rubber-band shape or polyline being drawn (mm). */
  private preview: null | { kind: 'rect' | 'ellipse' | 'polygon'; a: { x: number; y: number }; b: { x: number; y: number } } = null;
  private poly: { x: number; y: number }[] = [];
  private cursor = { x: 0, y: 0 };

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    new ResizeObserver(() => {
      this.resize();
      this.draw();
    }).observe(canvas);
    canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    canvas.addEventListener('pointerdown', (e) => this.onDown(e));
    canvas.addEventListener('pointermove', (e) => this.onMove(e));
    canvas.addEventListener('pointerup', (e) => this.onUp(e));
    canvas.addEventListener('pointercancel', (e) => this.onUp(e));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('dblclick', () => this.finishPoly(false));
    window.addEventListener('keydown', (e) => this.onKey(e));
    subscribe((k) => {
      if (k === 'fitview') this.fit();
      else if (k === 'zoomin') this.zoomBy(1.4);
      else if (k === 'zoomout') this.zoomBy(1 / 1.4);
      else {
        if (state.tool !== 'draw') this.poly = [];
        this.canvas.style.cursor = state.tool === 'select' ? '' : 'crosshair';
        this.draw();
      }
    });
    this.resize();
    this.fit();
  }

  fit(): void {
    this.view.cx = 0;
    this.view.cy = 0;
    this.view.zoom = Math.max(1, Math.min((this.w * 0.94) / HOOP.width, (this.h * 0.94) / HOOP.height));
    this.draw();
  }

  private zoomBy(f: number): void {
    this.view.zoom = Math.max(1, Math.min(120, this.view.zoom * f));
    this.draw();
  }

  private resize(): void {
    const dpr = window.devicePixelRatio || 1;
    this.w = this.canvas.clientWidth || 100;
    this.h = this.canvas.clientHeight || 100;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
  }

  private sx(x: number): number {
    return (x - this.view.cx) * this.view.zoom + this.w / 2;
  }
  private sy(y: number): number {
    return (y - this.view.cy) * this.view.zoom + this.h / 2;
  }
  private toMm(px: number, py: number): { x: number; y: number } {
    return { x: (px - this.w / 2) / this.view.zoom + this.view.cx, y: (py - this.h / 2) / this.view.zoom + this.view.cy };
  }

  /** Colour of the shape being drawn, chosen to stay visible on the fabric. */
  private mark = '#1d4ed8';

  // ------------------------------------------------------------ drawing
  draw(): void {
    const { ctx } = this;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const dark = document.documentElement.dataset.theme === 'dark';
    ctx.fillStyle = dark ? '#0f1115' : '#e5e7eb';
    ctx.fillRect(0, 0, this.w, this.h);
    const fabricLight = luminance(state.fabric) > 0.18; // where black and white have equal contrast
    // grid and labels follow the fabric so they stay readable on dark cloth
    const gridMinor = fabricLight ? 'rgba(0,0,0,0.09)' : 'rgba(255,255,255,0.14)';
    const gridMajor = fabricLight ? 'rgba(0,0,0,0.26)' : 'rgba(255,255,255,0.38)';
    const hoopInk = fabricLight ? '#374151' : '#e2e8f0';
    this.mark = fabricLight ? '#1d4ed8' : '#93c5fd';

    const res = state.result;
    const out =
      !!res.bbox &&
      (res.bbox.x0 < -HOOP.width / 2 || res.bbox.x1 > HOOP.width / 2 || res.bbox.y0 < -HOOP.height / 2 || res.bbox.y1 > HOOP.height / 2);

    // hoop
    const hx = this.sx(-HOOP.width / 2);
    const hy = this.sy(-HOOP.height / 2);
    const hw = HOOP.width * this.view.zoom;
    const hh = HOOP.height * this.view.zoom;
    ctx.fillStyle = state.fabric;
    ctx.fillRect(hx, hy, hw, hh);
    ctx.strokeStyle = gridMinor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; state.showGrid && x <= HOOP.width / 2; x += 10) {
      for (const xx of x ? [-x, x] : [0]) {
        ctx.moveTo(this.sx(xx), hy);
        ctx.lineTo(this.sx(xx), hy + hh);
      }
    }
    for (let y = 0; state.showGrid && y <= HOOP.height / 2; y += 10) {
      for (const yy of y ? [-y, y] : [0]) {
        ctx.moveTo(hx, this.sy(yy));
        ctx.lineTo(hx + hw, this.sy(yy));
      }
    }
    ctx.stroke();
    ctx.strokeStyle = gridMajor;
    ctx.beginPath();
    ctx.moveTo(this.sx(0), hy);
    ctx.lineTo(this.sx(0), hy + hh);
    ctx.moveTo(hx, this.sy(0));
    ctx.lineTo(hx + hw, this.sy(0));
    ctx.stroke();
    ctx.strokeStyle = out ? '#ef4444' : hoopInk;
    ctx.lineWidth = out ? 3 : 2;
    ctx.strokeRect(hx, hy, hw, hh);
    ctx.fillStyle = out ? '#ef4444' : hoopInk;
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText(t('hoop {0} × {1} mm', HOOP.width, HOOP.height), hx + 6, hy + hh - 6);

    // stitches
    const n = Math.min(state.playPos, res.cmds.length);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1, 0.32 * this.view.zoom);
    let px = 0;
    let py = 0;
    let open = false;
    let curThread = -1;
    for (let i = 0; i < n; i++) {
      const c = res.cmds[i];
      if (c.kind === 'color') continue;
      if (c.kind === 'jump') {
        if (open) {
          ctx.stroke();
          open = false;
        }
        if (state.showJumps) {
          ctx.save();
          ctx.strokeStyle = fabricLight ? 'rgba(0,0,0,0.5)' : 'rgba(255,255,255,0.6)';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(this.sx(px), this.sy(py));
          ctx.lineTo(this.sx(c.x), this.sy(c.y));
          ctx.stroke();
          ctx.restore();
        }
      } else {
        if (!open || c.thread !== curThread) {
          if (open) ctx.stroke();
          ctx.strokeStyle = res.threads[c.thread]?.color ?? '#000';
          ctx.beginPath();
          ctx.moveTo(this.sx(px), this.sy(py));
          curThread = c.thread;
          open = true;
        }
        ctx.lineTo(this.sx(c.x), this.sy(c.y));
      }
      px = c.x;
      py = c.y;
    }
    if (open) ctx.stroke();

    // selection box
    if (state.selectedId !== null || state.selectAll) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const c of res.cmds) {
        if ((!state.selectAll && c.obj !== state.selectedId) || c.kind !== 'stitch') continue;
        x0 = Math.min(x0, c.x); x1 = Math.max(x1, c.x);
        y0 = Math.min(y0, c.y); y1 = Math.max(y1, c.y);
      }
      if (x0 < Infinity) {
        const box = [this.sx(x0) - 3, this.sy(y0) - 3, (x1 - x0) * this.view.zoom + 6, (y1 - y0) * this.view.zoom + 6] as const;
        // dark dashes on a light band: visible on any fabric and also outside the hoop
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = 3;
        ctx.strokeRect(...box);
        ctx.strokeStyle = '#1d4ed8';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(...box);
        ctx.restore();
      }
    }

    this.drawOverlay();

    // needle marker while previewing
    if (n > 0 && n < res.cmds.length) {
      const c = res.cmds[n - 1];
      ctx.beginPath();
      ctx.arc(this.sx(c.x), this.sy(c.y), 6, 0, Math.PI * 2);
      ctx.moveTo(this.sx(c.x) - 10, this.sy(c.y));
      ctx.lineTo(this.sx(c.x) + 10, this.sy(c.y));
      ctx.moveTo(this.sx(c.x), this.sy(c.y) - 10);
      ctx.lineTo(this.sx(c.x), this.sy(c.y) + 10);
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  // ------------------------------------------------------------ interaction
  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const before = this.toMm(mx, my);
    this.view.zoom = Math.max(1, Math.min(120, this.view.zoom * Math.pow(1.0015, -e.deltaY)));
    const after = this.toMm(mx, my);
    this.view.cx += before.x - after.x;
    this.view.cy += before.y - after.y;
    this.draw();
  }

  private mm(e: PointerEvent | MouseEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    const m = this.toMm(e.clientX - r.left, e.clientY - r.top);
    return { x: Math.round(m.x * 2) / 2, y: Math.round(m.y * 2) / 2 };
  }

  private drawOverlay(): void {
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = this.mark;
    ctx.fillStyle = 'rgba(37,99,235,0.12)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    const p = this.preview;
    if (p) {
      const x = this.sx(Math.min(p.a.x, p.b.x));
      const y = this.sy(Math.min(p.a.y, p.b.y));
      const w = Math.abs(p.b.x - p.a.x) * this.view.zoom;
      const h = Math.abs(p.b.y - p.a.y) * this.view.zoom;
      ctx.beginPath();
      if (p.kind === 'rect') ctx.rect(x, y, w, h);
      else if (p.kind === 'ellipse') ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      else {
        const n = Math.max(3, state.draw.sides);
        const total = state.draw.star ? n * 2 : n;
        for (let i = 0; i < total; i++) {
          const a = -Math.PI / 2 + (i / total) * Math.PI * 2;
          const k = state.draw.star && i % 2 ? 0.42 : 1;
          const px = x + w / 2 + (w / 2) * k * Math.cos(a);
          const py = y + h / 2 + (h / 2) * k * Math.sin(a);
          if (i) ctx.lineTo(px, py);
          else ctx.moveTo(px, py);
        }
        ctx.closePath();
      }
      ctx.fill();
      ctx.stroke();
    }
    if (this.poly.length) {
      ctx.beginPath();
      this.poly.forEach((q, i) => (i ? ctx.lineTo(this.sx(q.x), this.sy(q.y)) : ctx.moveTo(this.sx(q.x), this.sy(q.y))));
      ctx.lineTo(this.sx(this.cursor.x), this.sy(this.cursor.y));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = this.mark;
      for (const q of this.poly) ctx.fillRect(this.sx(q.x) - 3, this.sy(q.y) - 3, 6, 6);
    }
    ctx.restore();
  }

  private finishPoly(close: boolean): void {
    if (state.tool !== 'draw' || !this.poly.length) return;
    // a double-click adds the same point twice: drop duplicates
    const pts = this.poly.filter((q, i, a) => i === 0 || Math.hypot(q.x - a[i - 1].x, q.y - a[i - 1].y) > 0.01);
    this.poly = [];
    addPolyline(pts, close);
    this.draw();
  }

  private onKey(e: KeyboardEvent): void {
    if (state.tool !== 'draw' || !this.poly.length) return;
    if (e.key === 'Escape') {
      this.poly = [];
      this.draw();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      this.finishPoly(false);
    }
  }

  /** Object whose stitch is closest to the pointer (within a few pixels), or null. */
  private hit(m: { x: number; y: number }): number | null {
    const tol = Math.max(1, 6 / this.view.zoom);
    let best: number | null = null;
    let bestD = tol;
    let px = 0;
    let py = 0;
    for (const c of state.result.cmds) {
      if (c.kind === 'stitch') {
        const dd = segDist(m.x, m.y, px, py, c.x, c.y);
        if (dd <= bestD) {
          bestD = dd;
          best = c.obj;
        }
      }
      if (c.kind !== 'color') {
        px = c.x;
        py = c.y;
      }
    }
    return best !== null && best >= 0 ? best : null;
  }

  private onDown(e: PointerEvent): void {
    this.canvas.setPointerCapture(e.pointerId);
    const base = { sx: e.clientX, sy: e.clientY, moved: false, lx: e.clientX, ly: e.clientY };
    const pan = e.button !== 0 || e.shiftKey;
    const tool = state.tool;
    if (!pan && (tool === 'rect' || tool === 'ellipse' || tool === 'polygon')) {
      const a = this.mm(e);
      this.drag = { ...base, mode: 'shape', ox: 0, oy: 0, a };
      this.preview = { kind: tool, a, b: a };
      return;
    }
    if (!pan && tool !== 'select') {
      this.drag = { ...base, mode: 'shape', ox: 0, oy: 0 }; // click tools act on pointer up
      return;
    }
    let mode: 'move' | 'moveobj' | 'pan' = 'pan';
    if (!pan && state.design.objects.length) {
      if (state.selectAll) mode = 'move';
      else {
        const h = this.hit(this.mm(e));
        if (h !== null) {
          if (h !== state.selectedId) selectObject(h);
          mode = 'moveobj';
        }
      }
    }
    this.drag = { ...base, mode, ox: mode === 'pan' ? this.view.cx : state.design.offset.x, oy: mode === 'pan' ? this.view.cy : state.design.offset.y };
    this.canvas.classList.add('dragging');
  }

  private onMove(e: PointerEvent): void {
    this.cursor = this.mm(e);
    const d = this.drag;
    if (!d) {
      if (this.poly.length) this.draw();
      return;
    }
    const dx = (e.clientX - d.sx) / this.view.zoom;
    const dy = (e.clientY - d.sy) / this.view.zoom;
    if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 3) d.moved = true;
    if (d.mode === 'shape') {
      if (this.preview && d.a) {
        let b = this.mm(e);
        if (e.ctrlKey) {
          const s = Math.max(Math.abs(b.x - d.a.x), Math.abs(b.y - d.a.y));
          b = { x: d.a.x + Math.sign(b.x - d.a.x || 1) * s, y: d.a.y + Math.sign(b.y - d.a.y || 1) * s };
        }
        this.preview.b = b;
        this.draw();
      }
      return;
    }
    if (!d.moved) return;
    if (d.mode === 'pan') {
      this.view.cx = d.ox - dx;
      this.view.cy = d.oy - dy;
      this.draw();
    } else if (d.mode === 'moveobj') {
      if (state.selectedId === null) return;
      if (!(d as { cp?: boolean }).cp) {
        checkpoint();
        (d as { cp?: boolean }).cp = true;
      }
      const mx = Math.round((e.clientX - d.lx) / this.view.zoom * 10) / 10;
      const my = Math.round((e.clientY - d.ly) / this.view.zoom * 10) / 10;
      d.lx = e.clientX;
      d.ly = e.clientY;
      translateObjects(state.design, [state.selectedId], mx, my);
      recomputeSoon();
    } else {
      if (!(d as { cp?: boolean }).cp) {
        checkpoint();
        (d as { cp?: boolean }).cp = true;
      }
      state.design.offset.x = Math.round((d.ox + dx) * 10) / 10;
      state.design.offset.y = Math.round((d.oy + dy) * 10) / 10;
      recomputeSoon();
    }
  }

  private onUp(e: PointerEvent): void {
    const d = this.drag;
    this.drag = null;
    this.canvas.classList.remove('dragging');
    if (!d) return;
    if (d.mode === 'shape') {
      const pv = this.preview;
      this.preview = null;
      if (pv && d.a) {
        addShape(pv.kind, pv.a.x, pv.a.y, pv.b.x, pv.b.y);
        return;
      }
      if (e.button !== 0) return;
      const m = this.mm(e);
      if (state.tool === 'text') openTextDialog(m);
      else if (state.tool === 'draw') {
        const first = this.poly[0];
        if (first && this.poly.length >= 3 && Math.hypot(first.x - m.x, first.y - m.y) * this.view.zoom < 9) this.finishPoly(true);
        else this.poly.push(m);
        this.draw();
      }
      return;
    }
    if (d.mode === 'moveobj' || d.mode === 'move') {
      if (d.moved) commit();
      return;
    }
    if (d.moved || e.button !== 0 || d.mode !== 'pan') return;
    // plain click on empty space: nothing; click on an object is handled in onDown
  }
}

function segDist(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

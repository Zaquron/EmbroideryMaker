import type { EmbObject, Params, StitchType } from '../core/types';
import { checkpoint, recomputeNow, recomputeSoon, selected, state, subscribe } from '../state';
import { breakApartSelected, deleteSelected, duplicateSelected, moveInOrder, openTextDialog, selectObject, selectedBox, setSelectedBox, setSelectedType } from './actions';
import { t } from '../i18n';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function initPanels(): void {
  const list = $('objlist');

  const renderList = () => {
    list.replaceChildren();
    for (const o of state.design.objects) {
      const li = document.createElement('li');
      li.className = (o.id === state.selectedId || state.selectAll ? 'sel ' : '') + (o.enabled ? '' : 'off');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = o.enabled;
      cb.title = t('Include in the embroidery');
      cb.addEventListener('click', (e) => e.stopPropagation());
      cb.addEventListener('change', () => {
        checkpoint();
        o.enabled = cb.checked;
        li.classList.toggle('off', !o.enabled);
        recomputeNow();
      });
      const sw = document.createElement('span');
      sw.className = 'sw';
      sw.style.background = o.color;
      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = o.name;
      nm.title = o.name;
      const tp = document.createElement('span');
      tp.className = 'tp';
      tp.textContent = t(o.type === 'fill' ? 'Fill' : o.type === 'satin' ? 'Satin' : 'Run');
      li.append(cb, sw, nm, tp);
      li.addEventListener('click', () => selectObject(o.id));
      li.addEventListener('dblclick', () => {
        if (o.text) openTextDialog();
      });
      list.append(li);
    }
    list.querySelector('li.sel')?.scrollIntoView({ block: 'nearest' });
  };

  const renderProps = () => {
    const box = $('props');
    const o = selected();
    box.replaceChildren();
    if (!o) {
      box.innerHTML = `<p class="muted">${t('Select an object in the list or click it in the hoop.')}</p>`;
      return;
    }
    const set = (patch: Partial<Params>) => {
      checkpoint('p' + o.id + Object.keys(patch).join());
      Object.assign(o.params, patch);
      recomputeSoon();
    };
    box.append(
      textRow('Name', o.name, (v) => {
        checkpoint('n' + o.id);
        o.name = v;
        renderList();
      }),
      colorRow('Thread colour', o.color, (v) => {
        checkpoint('c' + o.id);
        o.color = v;
        recomputeSoon();
        renderList();
      }),
    );
    if (!o.params.exact) {
      box.append(
        selectRow('Stitch type', o.type, [['fill', 'Fill (area)'], ['satin', 'Satin (column)'], ['run', 'Running stitch']], (v) => {
          setSelectedType(v as StitchType);
        }),
      );
    }
    const b = selectedBox();
    if (b) {
      const f = (n: number) => Math.round(n * 100) / 100;
      const apply = (patch: Partial<{ x: number; y: number; w: number; h: number }>) => {
        const cur = selectedBox()!;
        const w = patch.w ?? cur.x1 - cur.x0;
        const h = patch.h ?? cur.y1 - cur.y0;
        const cx = patch.x ?? (cur.x0 + cur.x1) / 2;
        const cy = patch.y ?? (cur.y0 + cur.y1) / 2;
        setSelectedBox({ x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 });
      };
      const hdr = document.createElement('h3');
      hdr.className = 'sub';
      hdr.textContent = t('Position & size (mm)');
      box.append(
        hdr,
        numRow('Centre X', f((b.x0 + b.x1) / 2), 0.5, -500, 500, (v) => apply({ x: v })),
        numRow('Centre Y', f((b.y0 + b.y1) / 2), 0.5, -500, 500, (v) => apply({ y: v })),
        numRow('Width', f(b.x1 - b.x0), 0.5, 1, 500, (v) => apply({ w: v })),
        numRow('Height', f(b.y1 - b.y0), 0.5, 1, 500, (v) => apply({ h: v })),
      );
      const st = document.createElement('h3');
      st.className = 'sub';
      st.textContent = t('Stitching');
      box.append(st);
    }
    if (o.text) {
      const eb = document.createElement('button');
      eb.textContent = t('Edit text…');
      eb.addEventListener('click', () => openTextDialog());
      box.append(eb);
    }
    if (o.params.exact) {
      const info = document.createElement('p');
      info.className = 'hint';
      info.textContent = t('Imported stitches are kept exactly as stored. Resizing changes the stitch spacing.');
      box.append(info);
      if (o.paths.length > 1) {
        const bb = document.createElement('button');
        bb.textContent = t('Break apart ({0} pieces)', o.paths.length);
        bb.addEventListener('click', () => breakApartSelected());
        box.append(bb);
      }
      return;
    }
    if (o.type === 'fill') {
      box.append(
        numRow('Angle (°)', o.params.angle, 1, -180, 180, (v) => set({ angle: v })),
        numRow('Row spacing (mm)', o.params.density, 0.05, 0.2, 1.5, (v) => set({ density: v })),
        numRow('Stitch length (mm)', o.params.stitchLength, 0.1, 1, 6, (v) => set({ stitchLength: v })),
        numRow('Pull compensation (mm)', o.params.pullComp, 0.05, 0, 1, (v) => set({ pullComp: v })),
        checkRow('Underlay', o.params.underlay, (v) => set({ underlay: v })),
        checkRow('Outline around fill', o.params.outline !== false, (v) => {
          set({ outline: v });
          renderProps();
        }),
      );
      if (o.params.outline !== false) {
        const sameColor = !o.params.outlineColor;
        box.append(
          selectRow('Outline stitch', o.params.outlineType ?? 'run', [['run', 'Running stitch'], ['satin', 'Narrow satin']], (v) => {
            set({ outlineType: v as 'run' | 'satin' });
            renderProps();
          }),
        );
        if (o.params.outlineType === 'satin') box.append(numRow('Outline width (mm)', o.params.outlineWidth ?? 1.2, 0.1, 0.6, 3, (v) => set({ outlineWidth: v })));
        box.append(
          checkRow('Outline in fill colour', sameColor, (v) => {
            set({ outlineColor: v ? '' : darker(o.color) });
            renderProps();
          }),
        );
        if (!sameColor) box.append(colorRow('Outline colour', o.params.outlineColor!, (v) => set({ outlineColor: v })));
      }
    } else if (o.type === 'satin') {
      // a closed column has no ends, so it keeps one width
      const open = o.paths.some((p) => !p.closed);
      const tapered = open && (!!o.params.satinPointed || o.params.satinWidthEnd !== undefined);
      box.append(numRow(tapered && !o.params.satinPointed ? 'Width at start (mm)' : 'Width (mm)', o.params.satinWidth, 0.1, 0.8, 7, (v) => set({ satinWidth: v })));
      if (open) {
        box.append(
          checkRow('Pointed at both ends', !!o.params.satinPointed, (v) => {
            set({ satinPointed: v });
            renderProps();
          }),
        );
        if (!o.params.satinPointed) {
          box.append(
            checkRow('Different width at the end', o.params.satinWidthEnd !== undefined, (v) => {
              set({ satinWidthEnd: v ? o.params.satinWidth : undefined });
              renderProps();
            }),
          );
          if (o.params.satinWidthEnd !== undefined) box.append(numRow('Width at end (mm)', o.params.satinWidthEnd, 0.1, 0.8, 7, (v) => set({ satinWidthEnd: v })));
        }
      }
      box.append(
        numRow('Stitch spacing (mm)', o.params.density, 0.05, 0.2, 1.5, (v) => set({ density: v })),
        numRow('Pull compensation (mm)', o.params.pullComp, 0.05, 0, 1, (v) => set({ pullComp: v })),
        checkRow('Underlay (centre run)', o.params.underlay, (v) => set({ underlay: v })),
      );
    } else {
      box.append(numRow('Stitch length (mm)', o.params.stitchLength, 0.1, 0.8, 6, (v) => set({ stitchLength: v })));
    }
    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.textContent = t(
      o.type === 'fill'
        ? 'Lower row spacing = denser. Underlay stabilises the fabric under the fill.'
        : o.type === 'satin'
          ? 'Satin columns above 7 mm are not reliable on the machine.'
          : 'Good for thin outlines and details.',
    );
    box.append(hint);
  };

  subscribe((k) => {
    if (k === 'structure') {
      renderList();
      renderProps();
    }
  });

  // list tools
  $('btn-up').addEventListener('click', () => moveInOrder('up'));
  $('btn-down').addEventListener('click', () => moveInOrder('down'));
  $('btn-dup').addEventListener('click', duplicateSelected);
  $('btn-del').addEventListener('click', deleteSelected);
}

/** A darker shade of a colour, used as the initial outline colour for contrast. */
function darker(hex: string): string {
  const h = hex.replace('#', '');
  const c = [0, 2, 4].map((i) => Math.round(parseInt(h.slice(i, i + 2), 16) * 0.45));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}

// ------------------------------------------------------------ form helpers
function row(label: string, control: HTMLElement): HTMLElement {
  const r = document.createElement('div');
  r.className = 'row';
  const l = document.createElement('label');
  l.textContent = t(label);
  r.append(l, control);
  return r;
}

function numRow(label: string, value: number, step: number, min: number, max: number, on: (v: number) => void): HTMLElement {
  const i = document.createElement('input');
  i.type = 'number';
  i.step = String(step);
  i.min = String(min);
  i.max = String(max);
  i.value = String(Math.round(value * 1000) / 1000);
  i.addEventListener('input', () => {
    const v = parseFloat(i.value);
    if (Number.isFinite(v)) on(Math.max(min, Math.min(max, v)));
  });
  return row(label, i);
}

function textRow(label: string, value: string, on: (v: string) => void): HTMLElement {
  const i = document.createElement('input');
  i.type = 'text';
  i.value = value;
  i.addEventListener('input', () => on(i.value));
  return row(label, i);
}

function colorRow(label: string, value: string, on: (v: string) => void): HTMLElement {
  const i = document.createElement('input');
  i.type = 'color';
  i.value = value;
  i.addEventListener('input', () => on(i.value));
  return row(label, i);
}

function checkRow(label: string, value: boolean, on: (v: boolean) => void): HTMLElement {
  const i = document.createElement('input');
  i.type = 'checkbox';
  i.checked = value;
  i.addEventListener('change', () => on(i.checked));
  return row(label, i);
}

function selectRow(label: string, value: string, opts: [string, string][], on: (v: string) => void): HTMLElement {
  const s = document.createElement('select');
  for (const [v, text] of opts) {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = t(text);
    s.append(o);
  }
  s.value = value;
  s.addEventListener('change', () => on(s.value));
  return row(label, s);
}

export type { EmbObject };

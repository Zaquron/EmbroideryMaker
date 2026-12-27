import { canRedo, canUndo, emit, state } from '../state';
import * as A from './actions';

interface Item {
  label?: string;
  key?: string;
  run?: () => void;
  enabled?: () => boolean;
  checked?: () => boolean;
  sep?: true;
  id?: string;
}
interface Menu {
  label: string;
  items: Item[];
}

const has = () => state.design.objects.length > 0;
const sel = () => state.selectedId !== null && state.design.objects.some((o) => o.id === state.selectedId);
const selObj = () => state.design.objects.find((o) => o.id === state.selectedId);
const retypable = () => !!selObj() && !selObj()!.params.exact;
const splittable = () => (selObj()?.paths.length ?? 0) > 1;
const isText = () => !!state.design.objects.find((o) => o.id === state.selectedId)?.text;
const tool = (t: typeof state.tool) => () => {
  state.tool = t;
  emit('view');
};

export const MENUS: Menu[] = [
  {
    label: 'File',
    items: [
      { id: 'new', label: 'New', key: 'Ctrl+N', run: A.newDesign },
      { id: 'open', label: 'Open…', key: 'Ctrl+O', run: A.openAny },
      { id: 'save-proj', label: 'Save project…', key: 'Ctrl+S', run: A.saveProject, enabled: has },
      { sep: true },
      { id: 'insert-file', label: 'Insert file…', run: A.insertAny },
      { sep: true },
      { id: 'export-usb', label: 'Save to USB (EXP + inf + bmp)…', key: 'Ctrl+E', run: () => void A.exportUsb(), enabled: has },
      { id: 'export-zip', label: 'Download ZIP…', run: A.exportZip, enabled: has },
    ],
  },
  {
    label: 'Edit',
    items: [
      { id: 'undo', label: 'Undo', key: 'Ctrl+Z', run: A.undo, enabled: canUndo },
      { id: 'redo', label: 'Redo', key: 'Ctrl+Y', run: A.redo, enabled: canRedo },
      { sep: true },
      { id: 'dup', label: 'Duplicate', key: 'Ctrl+D', run: A.duplicateSelected, enabled: sel },
      { id: 'del', label: 'Delete', key: 'Del', run: A.deleteSelected, enabled: has },
      { id: 'selall', label: 'Select all', key: 'Ctrl+A', run: A.selectAllObjects, enabled: has },
      { sep: true },
      { id: 'edit-text', label: 'Edit text…', key: 'Enter', run: () => A.openTextDialog(), enabled: isText },
    ],
  },
  {
    label: 'View',
    items: [
      { id: 'fitview', label: 'Fit hoop in window', key: 'F', run: () => emit('fitview') },
      { id: 'zoomin', label: 'Zoom in', key: '+', run: () => emit('zoomin') },
      { id: 'zoomout', label: 'Zoom out', key: '−', run: () => emit('zoomout') },
      { sep: true },
      { id: 'grid', label: 'Grid (10 mm)', run: () => { state.showGrid = !state.showGrid; emit('view'); }, checked: () => state.showGrid },
      { id: 'jumps', label: 'Show jumps', run: () => { state.showJumps = !state.showJumps; emit('view'); }, checked: () => state.showJumps },
    ],
  },
  {
    label: 'Insert',
    items: [
      { id: 't-rect', label: 'Rectangle', key: 'R', run: tool('rect') },
      { id: 't-ellipse', label: 'Ellipse / circle', key: 'E', run: tool('ellipse') },
      { id: 't-polygon', label: 'Polygon / star…', key: 'P', run: () => { tool('polygon')(); polygonOptions(); } },
      { id: 't-draw', label: 'Line / free shape', key: 'L', run: tool('draw') },
      { id: 't-text', label: 'Text', key: 'T', run: tool('text') },
      { sep: true },
      { id: 'insert-file2', label: 'File (drawing, picture, stitches)…', run: A.insertAny },
      { sep: true },
      { id: 'load-font', label: 'Load font file…', run: A.loadFontFile },
      { id: 'manage-fonts', label: 'Loaded fonts…', run: A.manageFontsDialog },
    ],
  },
  {
    label: 'Design',
    items: [
      { id: 'merge', label: 'Merge same colours (fewer thread changes)', run: A.mergeColours, enabled: has },
      { id: 'merge-sim', label: 'Merge similar colours…', run: A.mergeSimilarDialog, enabled: has },
      { sep: true },
      { id: 'settings', label: 'Stitch settings for all objects…', run: A.stitchSettingsDialog, enabled: has },
      { id: 'type-fill', label: 'Selected: Fill', run: () => A.setSelectedType('fill'), enabled: retypable },
      { id: 'type-satin', label: 'Selected: Satin', run: () => A.setSelectedType('satin'), enabled: retypable },
      { id: 'type-run', label: 'Selected: Running stitch', run: () => A.setSelectedType('run'), enabled: retypable },
      { sep: true },
      { id: 'centre', label: 'Centre design in hoop', run: A.centreDesign, enabled: has },
      { id: 'fit', label: 'Fit design to hoop', run: A.fitDesign, enabled: has },
    ],
  },
  {
    label: 'Arrange',
    items: [
      { id: 'mir-h', label: 'Mirror left ↔ right', run: () => A.mirrorSel('h'), enabled: has },
      { id: 'mir-v', label: 'Mirror top ↕ bottom', run: () => A.mirrorSel('v'), enabled: has },
      { id: 'rot-cw', label: 'Rotate 90° clockwise', run: () => A.rotateSel(90), enabled: has },
      { id: 'rot-ccw', label: 'Rotate 90° counter-clockwise', run: () => A.rotateSel(-90), enabled: has },
      { id: 'rot', label: 'Rotate…', run: A.rotateDialog, enabled: has },
      { id: 'break', label: 'Break apart', run: A.breakApartSelected, enabled: splittable },
      { sep: true },
      { id: 'o-first', label: 'Stitch first', run: () => A.moveInOrder('front'), enabled: sel },
      { id: 'o-up', label: 'Stitch earlier', run: () => A.moveInOrder('up'), enabled: sel },
      { id: 'o-down', label: 'Stitch later', run: () => A.moveInOrder('down'), enabled: sel },
      { id: 'o-last', label: 'Stitch last', run: () => A.moveInOrder('back'), enabled: sel },
    ],
  },
  {
    label: 'Help',
    items: [
      { id: 'guide', label: 'Quick guide', run: A.showGuide },
      { id: 'keys', label: 'Keyboard shortcuts', run: A.showShortcuts },
      { id: 'about', label: 'About', run: A.showAbout },
    ],
  },
];

import { showDialog } from './dialog';
import { t } from '../i18n';
export function polygonOptions(): void {
  showDialog({
    title: 'Polygon / star',
    fields: [
      { key: 'sides', label: 'Corners', type: 'number', value: state.draw.sides, min: 3, max: 24, step: 1 },
      { key: 'star', label: 'Star shape', type: 'check', value: state.draw.star },
      { key: 'n', label: '', type: 'note', value: 'Then drag in the hoop to place it.' },
    ],
    onOk: (v) => {
      state.draw.sides = Math.max(3, Math.min(24, Math.round(Number(v.sides))));
      state.draw.star = Boolean(v.star);
    },
  });
}

/** Build the menu bar into `bar`. Returns a refresh function for enabled/checked states. */
export function initMenuBar(bar: HTMLElement): () => void {
  let open: HTMLElement | null = null;
  const closeAll = () => {
    bar.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open'));
    open = null;
  };
  const refresh = () => {
    bar.querySelectorAll<HTMLElement>('.mtitle').forEach((b) => (b.textContent = t(b.dataset.menu!)));
    for (const li of bar.querySelectorAll<HTMLElement>('.mitem[data-id]')) {
      const item = MENUS.flatMap((m) => m.items).find((i) => i.id === li.dataset.id);
      if (!item) continue;
      li.querySelector('.lbl')!.textContent = t(item.label!);
      const en = item.enabled ? item.enabled() : true;
      li.classList.toggle('disabled', !en);
      li.dataset.checked = item.checked?.() ? '1' : '';
    }
  };
  for (const m of MENUS) {
    const wrap = document.createElement('div');
    wrap.className = 'menu';
    const b = document.createElement('button');
    b.className = 'mtitle';
    b.textContent = t(m.label);
    b.dataset.menu = m.label;
    const drop = document.createElement('ul');
    drop.className = 'mdrop';
    for (const it of m.items) {
      const li = document.createElement('li');
      if (it.sep) {
        li.className = 'msep';
      } else {
        li.className = 'mitem';
        li.dataset.id = it.id;
        li.innerHTML = '<span class="chk">✓</span><span class="lbl"></span><span class="key"></span>';
        li.querySelector('.lbl')!.textContent = t(it.label!);
        li.querySelector('.key')!.textContent = it.key ?? '';
        li.addEventListener('click', () => {
          if (li.classList.contains('disabled')) return;
          closeAll();
          it.run?.();
        });
      }
      drop.append(li);
    }
    wrap.append(b, drop);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (open === wrap) return closeAll();
      closeAll();
      refresh();
      wrap.classList.add('open');
      open = wrap;
    });
    b.addEventListener('mouseenter', () => {
      if (open && open !== wrap) {
        closeAll();
        refresh();
        wrap.classList.add('open');
        open = wrap;
      }
    });
    bar.append(wrap);
  }
  document.addEventListener('click', closeAll);
  refresh();
  return refresh;
}

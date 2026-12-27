import './style.css';
import { HOOP, HOOPS, setHoop } from './core/types';
import { checkpoint, designSize, emit, recomputeNow, state, subscribe } from './state';
import { Stage } from './ui/stage';
import { initTheme, refreshThemeText } from './ui/theme';
import { initPanels } from './ui/panels';
import * as A from './ui/actions';
import { initMenuBar, polygonOptions } from './ui/menu';
import { restoreUserFonts } from './text/userfonts';
import { detectLang, LANGS, numLocale, setLang, t, type Lang } from './i18n';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const num = (id: string) => $<HTMLInputElement>(id);

const stage = new Stage($<HTMLCanvasElement>('cv'));
initPanels();
const refreshMenus = initMenuBar($('menubar'));
const loadSvgText = A.loadSvgText;

// ------------------------------------------------------------ loading
$('btn-open').addEventListener('click', A.openAny);

void restoreUserFonts();

// language selector
const langSel = $<HTMLSelectElement>('lang');
for (const l of LANGS) langSel.add(new Option(l.name, l.id));
setLang(detectLang());
langSel.value = detectLang();
initTheme();
langSel.addEventListener('change', () => {
  setLang(langSel.value as Lang);
  refreshThemeText();
  emit('structure');
  recomputeNow();
});

// hoop selector
const hoopSel = $<HTMLSelectElement>('hoop');
for (const h of HOOPS) hoopSel.add(new Option(`${h.width} × ${h.height} mm`, `${h.width}x${h.height}`));
try {
  const saved = HOOPS.find((h) => `${h.width}x${h.height}` === localStorage.getItem('hoop'));
  if (saved) {
    setHoop(saved.width, saved.height);
    emit('fitview');
  }
} catch {
  /* storage may be unavailable */
}
hoopSel.addEventListener('change', () => {
  const h = HOOPS.find((x) => `${x.width}x${x.height}` === hoopSel.value)!;
  A.setHoopSize(h.width, h.height);
});
$('btn-undo').addEventListener('click', A.undo);
$('btn-redo').addEventListener('click', A.redo);

window.addEventListener('dragover', (e) => {
  e.preventDefault();
  $('stage').classList.add('dropping');
});
window.addEventListener('dragleave', (e) => {
  if (e.target === document.documentElement || !(e as DragEvent).relatedTarget) $('stage').classList.remove('dropping');
});
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  $('stage').classList.remove('dropping');
  const f = e.dataTransfer?.files?.[0];
  if (!f) return;
  await A.openFile(f);
});

// ------------------------------------------------------------ toolbar
const fix = (v: number) => String(Math.round(v * 100) / 100);
function syncToolbar(): void {
  const { w, h } = designSize();
  const set = (id: string, v: string) => {
    const el = num(id);
    if (document.activeElement !== el) el.value = v;
  };
  set('w', state.baseW ? fix(w) : '');
  set('h', state.baseH ? fix(h) : '');
  set('x', fix(state.design.offset.x));
  set('y', fix(state.design.offset.y));
  set('name', state.name);
  const has = state.design.objects.length > 0;
  for (const id of ['w', 'h', 'x', 'y', 'btn-center', 'btn-fit', 'btn-usb', 'btn-zip']) (num(id) as HTMLInputElement).disabled = !has;
  $('stage').classList.toggle('empty', !has);
}

num('w').addEventListener('change', () => {
  const v = parseFloat(num('w').value);
  if (v > 0 && state.baseW) {
    checkpoint('size');
    A.setScale(Math.max(0.02, v / state.baseW));
    recomputeNow();
    emit('structure');
  }
});
num('h').addEventListener('change', () => {
  const v = parseFloat(num('h').value);
  if (v > 0 && state.baseH) {
    checkpoint('size');
    A.setScale(Math.max(0.02, v / state.baseH));
    recomputeNow();
    emit('structure');
  }
});
num('x').addEventListener('change', () => {
  checkpoint('pos');
  state.design.offset.x = parseFloat(num('x').value) || 0;
  recomputeNow();
});
num('y').addEventListener('change', () => {
  checkpoint('pos');
  state.design.offset.y = parseFloat(num('y').value) || 0;
  recomputeNow();
});
$('btn-center').addEventListener('click', A.centreDesign);
$('btn-fit').addEventListener('click', A.fitDesign);
num('name').addEventListener('input', () => {
  state.name = num('name').value;
});
$('btn-fitview').addEventListener('click', () => stage.fit());
$<HTMLInputElement>('chk-jumps').addEventListener('change', (e) => {
  state.showJumps = (e.target as HTMLInputElement).checked;
  emit('view');
});

$('btn-zip').addEventListener('click', A.exportZip);
$('btn-usb').addEventListener('click', () => void A.exportUsb());

const outsideHoop = (): boolean => {
  const b = state.result.bbox;
  return !!b && (b.x0 < -HOOP.width / 2 || b.x1 > HOOP.width / 2 || b.y0 < -HOOP.height / 2 || b.y1 > HOOP.height / 2);
};

// ------------------------------------------------------------ player
const scrub = $<HTMLInputElement>('scrub');
let last = 0;
let carry = 0;
function tick(t: number): void {
  if (!state.playing) return;
  const dt = Math.min(0.1, (t - last) / 1000);
  last = t;
  carry += dt * Number($<HTMLSelectElement>('speed').value);
  const adv = Math.floor(carry);
  carry -= adv;
  state.playPos = Math.min(state.result.cmds.length, state.playPos + adv);
  if (state.playPos >= state.result.cmds.length) state.playing = false;
  emit('view');
  syncPlayer();
  if (state.playing) requestAnimationFrame(tick);
}
$('btn-play').addEventListener('click', () => {
  if (!state.result.cmds.length) return;
  if (state.playing) {
    state.playing = false;
  } else {
    if (state.playPos >= state.result.cmds.length) state.playPos = 0;
    state.playing = true;
    last = performance.now();
    requestAnimationFrame(tick);
  }
  syncPlayer();
});
scrub.addEventListener('input', () => {
  state.playing = false;
  state.playPos = Number(scrub.value);
  emit('view');
  syncPlayer();
});

function syncPlayer(): void {
  const n = state.result.cmds.length;
  scrub.max = String(n);
  scrub.value = String(state.playPos);
  scrub.disabled = n === 0;
  $('btn-play').textContent = state.playing ? '⏸' : '▶';
  const c = state.result.cmds[Math.max(0, state.playPos - 1)];
  let done = 0;
  for (let i = 0; i < state.playPos; i++) if (state.result.cmds[i].kind === 'stitch') done++;
  const nf = (v: number) => v.toLocaleString(numLocale());
  $('pinfo').textContent = n ? t('stitch {0} / {1}', nf(done), nf(state.result.stitchCount)) + (c ? ' · ' + t('thread {0}/{1}', c.thread + 1, state.result.threads.length) : '') : '';
}

// ------------------------------------------------------------ status line
function syncStatus(): void {
  const r = state.result;
  const box = $('status');
  box.replaceChildren();
  const add = (text: string, cls = '') => {
    const s = document.createElement('span');
    s.textContent = text;
    if (cls) s.className = cls;
    box.append(s, document.createTextNode('   '));
  };
  if (r.stitchCount) {
    const b = r.bbox!;
    const minutes = Math.round(r.stitchCount / 400 + (r.threads.length - 1));
    add(t('{0} stitches', r.stitchCount.toLocaleString(numLocale())));
    add(t('{0} jumps', r.jumpCount));
    add(t('{0} colour(s)', r.threads.length));
    add(t('stitched area {0} × {1} mm', (b.x1 - b.x0).toFixed(1), (b.y1 - b.y0).toFixed(1)));
    add(t('≈ {0} min at 400 spm', minutes));
    if (outsideHoop()) add(t('outside the hoop!'), 'bad');
    else add(t('fits the hoop'), 'good');
  } else if (!state.design.objects.length) add(t('Open a file or draw a shape to begin.'));
  for (const m of state.messages) add(m, 'msg');
}

// toolbox
const toolButtons = document.querySelectorAll<HTMLButtonElement>('#toolbox [data-tool]');
toolButtons.forEach((b) =>
  b.addEventListener('click', () => {
    state.tool = b.dataset.tool as typeof state.tool;
    if (state.tool === 'polygon') polygonOptions();
    emit('view');
  }),
);
$<HTMLInputElement>('draw-color').addEventListener('input', (e) => {
  state.draw.color = (e.target as HTMLInputElement).value;
});
$<HTMLSelectElement>('draw-type').addEventListener('change', (e) => {
  state.draw.type = (e.target as HTMLSelectElement).value as typeof state.draw.type;
});

function syncChrome(): void {
  hoopSel.value = `${HOOP.width}x${HOOP.height}`;
  toolButtons.forEach((b) => b.classList.toggle('active', b.dataset.tool === state.tool));
  num('btn-undo').disabled = !A.canUndo();
  num('btn-redo').disabled = !A.canRedo();
  refreshMenus();
  $('chk-jumps').toggleAttribute('checked', state.showJumps);
  (document.getElementById('chk-jumps') as HTMLInputElement).checked = state.showJumps;
}

subscribe((k) => {
  if (k === 'stitches' || k === 'structure') {
    syncToolbar();
    syncStatus();
  }
  syncPlayer();
  syncChrome();
});
syncToolbar();
syncStatus();
syncPlayer();
syncChrome();

// ------------------------------------------------------------ keyboard
window.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement).tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (ctrl) {
    const map: Record<string, () => void> = {
      z: e.shiftKey ? A.redo : A.undo, y: A.redo, o: A.openAny, s: A.saveProject, e: () => void A.exportUsb(),
      d: A.duplicateSelected, a: A.selectAllObjects, n: A.newDesign,
    };
    if (map[k]) {
      e.preventDefault();
      map[k]();
    }
    return;
  }
  const tools: Record<string, typeof state.tool> = { v: 'select', r: 'rect', e: 'ellipse', p: 'polygon', l: 'draw', t: 'text' };
  if (tools[k] && !e.altKey) {
    state.tool = tools[k];
    if (state.tool === 'polygon') polygonOptions();
    emit('view');
  } else if (k === 'f') emit('fitview');
  else if (k === '+' || k === '=') emit('zoomin');
  else if (k === '-') emit('zoomout');
  else if (k === 'escape') {
    state.tool = 'select';
    state.selectAll = false;
    emit('structure');
  } else if (k === ' ') {
    e.preventDefault();
    $('btn-play').click();
  } else if (k === 'enter' && state.design.objects.find((o) => o.id === state.selectedId)?.text) A.openTextDialog();
  else if (k === 'delete' || k === 'backspace') A.deleteSelected();
  else if (k.startsWith('arrow') && state.design.objects.length) {
    const step = e.shiftKey ? 5 : 0.5;
    e.preventDefault();
    A.nudge(k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0, k === 'arrowup' ? -step : k === 'arrowdown' ? step : 0);
  }
});

// handy for automated tests
(window as unknown as { __app: object }).__app = { state, loadSvgText, recompute: recomputeNow, actions: A };

// closing or reloading the tab throws the design away: let the browser ask first
window.addEventListener('beforeunload', (e) => {
  if (!state.dirty || !state.design.objects.length) return;
  e.preventDefault();
  e.returnValue = '';
});

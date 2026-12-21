import { t } from '../i18n';

/** Small modal-less dialog helper: a floating panel with labelled form fields. */

export type Field =
  | { key: string; label: string; type: 'number'; value: number; min?: number; max?: number; step?: number }
  | { key: string; label: string; type: 'text'; value: string }
  | { key: string; label: string; type: 'textarea'; value: string }
  | { key: string; label: string; type: 'check'; value: boolean }
  | { key: string; label: string; type: 'color'; value: string }
  | { key: string; label: string; type: 'select'; value: string; options: [string, string][] }
  | { key: string; label: string; type: 'range'; value: number; min: number; max: number; step?: number }
  | { key: string; label: string; type: 'note'; value: string }
  | { key: string; label: string; type: 'button'; text: string; onClick: (box: HTMLElement) => void };

export type Values = Record<string, string | number | boolean>;

export interface DialogOptions {
  title: string;
  fields: Field[];
  okText?: string;
  /** Called whenever any value changes (live preview). */
  onChange?: (v: Values, setNote: (key: string, text: string) => void) => void;
  onOk: (v: Values) => void;
  onCancel?: () => void;
}

let current: HTMLElement | null = null;

export function closeDialog(): void {
  current?.remove();
  current = null;
}

export function showDialog(opt: DialogOptions): HTMLElement {
  closeDialog();
  const box = document.createElement('div');
  box.className = 'dialog';
  box.setAttribute('role', 'dialog');
  const h = document.createElement('h3');
  h.textContent = t(opt.title);
  box.append(h);

  const inputs = new Map<string, HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>();
  const notes = new Map<string, HTMLElement>();
  const read = (): Values => {
    const v: Values = {};
    for (const f of opt.fields) {
      if (f.type === 'note' || f.type === 'button') continue;
      const el = inputs.get(f.key)!;
      if (f.type === 'check') v[f.key] = (el as HTMLInputElement).checked;
      else if (f.type === 'number' || f.type === 'range') {
        const n = parseFloat(el.value);
        v[f.key] = Number.isFinite(n) ? n : f.value;
      } else v[f.key] = el.value;
    }
    return v;
  };
  const changed = () => opt.onChange?.(read(), (k, text) => { const n = notes.get(k); if (n) n.textContent = text; });

  for (const f of opt.fields) {
    const row = document.createElement('div');
    row.className = 'drow';
    if (f.type === 'note') {
      const p = document.createElement('p');
      p.className = 'dnote';
      p.textContent = f.value ? t(f.value) : '';
      notes.set(f.key, p);
      box.append(p);
      continue;
    }
    if (f.type === 'button') {
      const b = document.createElement('button');
      b.textContent = t(f.text);
      b.type = 'button';
      b.addEventListener('click', () => f.onClick(box));
      row.append(b);
      box.append(row);
      continue;
    }
    const label = document.createElement('label');
    label.textContent = t(f.label);
    let el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    if (f.type === 'textarea') {
      el = document.createElement('textarea');
      el.rows = 3;
      el.value = f.value;
    } else if (f.type === 'select') {
      el = document.createElement('select');
      for (const [v, text] of f.options) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = t(text);
        el.append(o);
      }
      el.value = f.value;
    } else {
      el = document.createElement('input');
      el.type = f.type === 'check' ? 'checkbox' : f.type;
      if (f.type === 'check') el.checked = f.value;
      else el.value = String(f.value);
      if (f.type === 'number' || f.type === 'range') {
        if (f.min !== undefined) el.min = String(f.min);
        if (f.max !== undefined) el.max = String(f.max);
        el.step = String(f.step ?? 'any');
      }
    }
    el.dataset.key = f.key;
    el.addEventListener('input', changed);
    el.addEventListener('change', changed);
    inputs.set(f.key, el);
    label.htmlFor = (el.id = 'dlg-' + f.key);
    row.append(label, el);
    box.append(row);
  }

  const btns = document.createElement('div');
  btns.className = 'dbtns';
  const cancel = document.createElement('button');
  cancel.textContent = t('Cancel');
  const ok = document.createElement('button');
  ok.textContent = t(opt.okText ?? 'OK');
  ok.className = 'primary';
  btns.append(cancel, ok);
  box.append(btns);

  cancel.addEventListener('click', () => {
    closeDialog();
    opt.onCancel?.();
  });
  ok.addEventListener('click', () => {
    const v = read();
    closeDialog();
    opt.onOk(v);
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') cancel.click();
    else if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'TEXTAREA') ok.click();
    e.stopPropagation();
  });
  document.body.append(box);
  current = box;
  (box.querySelector('input,textarea,select') as HTMLElement | null)?.focus();
  changed();
  return box;
}

/** Simple information dialog. */
export function showInfo(title: string, html: string): void {
  closeDialog();
  const box = document.createElement('div');
  box.className = 'dialog wide';
  box.innerHTML = `<h3></h3><div class="dtext">${html}</div><div class="dbtns"><button class="primary"></button></div>`;
  box.querySelector('h3')!.textContent = t(title);
  box.querySelector('button')!.textContent = t('Close');
  box.querySelector('button')!.addEventListener('click', closeDialog);
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeDialog();
    e.stopPropagation();
  });
  document.body.append(box);
  current = box;
  (box.querySelector('button') as HTMLElement).focus();
}

import { emit, state } from '../state';
import { t } from '../i18n';

export type Theme = 'light' | 'dark';

const store = {
  get: (k: string): string | null => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string): void => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* storage may be unavailable */
    }
  },
};

export const FABRICS: [string, string][] = [
  ['#fdfdfb', 'White'],
  ['#efe6d2', 'Cream'],
  ['#9ca3af', 'Grey'],
  ['#2b4a8b', 'Blue'],
  ['#8b1e2d', 'Red'],
  ['#1b1b1d', 'Black'],
];

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

export function setTheme(th: Theme, save = true): void {
  document.documentElement.dataset.theme = th;
  if (save) store.set('theme', th);
  const b = document.getElementById('themebtn');
  if (b) {
    b.textContent = th === 'dark' ? '☀' : '🌙';
    b.title = th === 'dark' ? t('Switch to light mode') : t('Switch to dark mode');
  }
  emit('view');
}

export function setFabric(color: string, save = true): void {
  state.fabric = color;
  if (save) store.set('fabric', color);
  const inp = document.getElementById('fabric') as HTMLInputElement | null;
  if (inp) inp.value = color;
  emit('view');
}

/** Relative luminance 0..1 of a #rrggbb colour. */
export function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const c = [0, 2, 4].map((i) => {
    const v = parseInt(h.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export function initTheme(): void {
  const saved = store.get('theme');
  const th: Theme = saved === 'dark' || saved === 'light' ? saved : window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  const btn = document.getElementById('themebtn');
  btn?.addEventListener('click', () => setTheme(currentTheme() === 'dark' ? 'light' : 'dark'));
  setTheme(th, false);

  const savedFabric = store.get('fabric');
  if (savedFabric && /^#[0-9a-f]{6}$/i.test(savedFabric)) state.fabric = savedFabric;
  const inp = document.getElementById('fabric') as HTMLInputElement | null;
  if (inp) {
    inp.value = state.fabric;
    inp.addEventListener('input', () => setFabric(inp.value));
  }
  const box = document.getElementById('fabric-presets');
  if (box) {
    for (const [c, name] of FABRICS) {
      const b = document.createElement('button');
      b.style.background = c;
      b.dataset.i18nTitle = name;
      b.title = t(name);
      b.addEventListener('click', () => setFabric(c));
      box.append(b);
    }
  }
}

/** Re-apply translated tooltips after a language change. */
export function refreshThemeText(): void {
  setTheme(currentTheme(), false);
  const box = document.getElementById('fabric-presets');
  box?.querySelectorAll('button').forEach((b, i) => (b.title = t(FABRICS[i][1])));
}

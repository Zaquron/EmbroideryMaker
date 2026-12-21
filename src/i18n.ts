import { DICT } from './i18n-dict';

export type Lang = 'en' | 'hu' | 'de';
export const LANGS: { id: Lang; name: string }[] = [
  { id: 'hu', name: 'Magyar' },
  { id: 'en', name: 'English' },
  { id: 'de', name: 'Deutsch' },
];

let lang: Lang = 'en';

export function detectLang(): Lang {
  try {
    const saved = localStorage.getItem('lang');
    if (saved === 'hu' || saved === 'de' || saved === 'en') return saved;
  } catch {
    /* storage may be unavailable */
  }
  const n = (navigator.language || 'en').slice(0, 2).toLowerCase();
  return n === 'hu' || n === 'de' ? n : 'en';
}

export const getLang = (): Lang => lang;

export function setLang(l: Lang): void {
  lang = l;
  try {
    localStorage.setItem('lang', l);
  } catch {
    /* storage may be unavailable */
  }
  document.documentElement.lang = l;
  applyStatic();
}

/**
 * Translate an English UI string. The English text is the key; `{0}`, `{1}` … are replaced by the extra arguments.
 * Unknown strings (and English) come back unchanged, so a missing translation never breaks the UI.
 */
export function t(en: string, ...args: (string | number)[]): string {
  const s = lang === 'en' ? en : (DICT[en]?.[lang] ?? en);
  return args.length ? s.replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)] ?? '')) : s;
}

/** Locale for number formatting. */
export const numLocale = (): string => (lang === 'hu' ? 'hu-HU' : lang === 'de' ? 'de-DE' : 'en');

/** Translate everything marked in index.html (data-i18n = text, data-i18n-title = tooltip). */
export function applyStatic(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n!);
  });
  root.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => {
    el.title = t(el.dataset.i18nTitle!);
  });
  document.title = t('Embroidery Maker for bernette Chicago 7');
}

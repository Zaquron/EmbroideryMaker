import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DICT } from '../src/i18n-dict';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') && !/i18n/.test(p) ? [p] : [];
  });
}

const Q = `(?:'((?:[^'\\\\]|\\\\.)*)'|"((?:[^"\\\\]|\\\\.)*)"|\`((?:[^\`\\\\]|\\\\.)*)\`)`;
const PATTERNS = [
  `\\bt\\(\\s*${Q}`,
  `\\b(?:label|title|okText|text):\\s*${Q}`,
  `\\b(?:numRow|checkRow|selectRow|colorRow|textRow)\\(\\s*${Q}`,
  `\\[\\s*'[a-z]+'\\s*,\\s*${Q}\\s*\\]`,
  `type: 'note', value: ${Q}`,
];

/** Translatable strings found in the source (same rules as tools/i18n_keys.py). */
function sourceKeys(): Set<string> {
  const keys = new Set<string>();
  const srcs = [...files('src').map((f) => readFileSync(f, 'utf8')), readFileSync('index.html', 'utf8')];
  for (const s of srcs) {
    for (const p of PATTERNS) {
      for (const m of s.matchAll(new RegExp(p, 'g'))) {
        const k = (m[1] ?? m[2] ?? m[3] ?? '').replace(/\\'/g, "'");
        if (k && !k.includes('${')) keys.add(k);
      }
    }
    for (const m of s.matchAll(/data-i18n(?:-title)?="([^"]*)"/g)) keys.add(m[1]);
  }
  // font names and key labels are not translated
  for (const k of ['Roboto Slab (serif block)', 'Roboto (sans)', 'Oswald (narrow)', 'Playfair Display (elegant)', 'Pacifico (script)', 'Lobster (script)']) keys.delete(k);
  return keys;
}

describe('translations', () => {
  it('every UI string has a Hungarian and a German translation', () => {
    const missing = [...sourceKeys()].filter((k) => !DICT[k]?.hu || !DICT[k]?.de);
    expect(missing).toEqual([]);
  });
  it('placeholders match between languages', () => {
    for (const [k, v] of Object.entries(DICT)) {
      const ph = (s: string) => (s.match(/\{\d+\}/g) ?? []).sort().join();
      expect(ph(v.hu), k).toBe(ph(k));
      expect(ph(v.de), k).toBe(ph(k));
    }
  });
});

describe('t()', () => {
  it('finds the source strings and substitutes placeholders', async () => {
    expect(sourceKeys().size).toBeGreaterThan(150);
    const { t, setLang } = await import('../src/i18n');
    (globalThis as unknown as { document: unknown }).document = { documentElement: {}, querySelectorAll: () => [], title: '' };
    setLang('hu');
    expect(t('{0} stitches', 1234)).toBe('1234 öltés');
    setLang('de');
    expect(t('Undo')).toBe('Rückgängig');
    expect(t('Not in the dictionary {0}', 5)).toBe('Not in the dictionary 5');
    setLang('en');
    expect(t('{0} jumps', 3)).toBe('3 jumps');
  });
});

"""List every English UI string that must be in src/i18n-dict.ts (run: python3 tools/i18n_keys.py)."""
import re, glob, sys
keys = []
def add(k):
    k = k.replace("\\'", "'").replace('\\n', '\n')
    if k and k not in keys: keys.append(k)
Q = r"""(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`)"""
def grab(m):
    return next(g for g in m.groups() if g is not None)
for f in glob.glob('src/**/*.ts', recursive=True) + ['index.html']:
    if f.endswith('i18n-dict.ts') or f.endswith('i18n.ts'): continue
    s = open(f).read()
    pats = [r"\bt\(\s*"+Q,                                  # t('...')
            r"data-i18n(?:-title)?=\"([^\"]*)\"",
            r"\b(?:label|title|okText|text):\s*"+Q,          # dialog / menu fields
            r"\b(?:numRow|checkRow|selectRow|colorRow|textRow)\(\s*"+Q,
            r"\[\s*'(?:[a-z]+)'\s*,\s*"+Q+r"\s*\]",          # option pairs
            ]
    for p in pats:
        for m in re.finditer(p, s):
            k = grab(m)
            if '${' in k: continue
            add(k)
    # note values and long help strings in arrays
    for m in re.finditer(r"type: 'note', value: "+Q, s): add(grab(m))
for k in keys: print(repr(k))

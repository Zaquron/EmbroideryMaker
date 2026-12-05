import opentype from 'opentype.js';
import type { FontSet } from './layout';

// Fonts are bundled as data URLs (SIL Open Font License) so the app works completely offline.
import robotoL4 from '@fontsource/roboto/files/roboto-latin-400-normal.woff?inline';
import robotoE4 from '@fontsource/roboto/files/roboto-latin-ext-400-normal.woff?inline';
import robotoL7 from '@fontsource/roboto/files/roboto-latin-700-normal.woff?inline';
import robotoE7 from '@fontsource/roboto/files/roboto-latin-ext-700-normal.woff?inline';
import slabL4 from '@fontsource/roboto-slab/files/roboto-slab-latin-400-normal.woff?inline';
import slabE4 from '@fontsource/roboto-slab/files/roboto-slab-latin-ext-400-normal.woff?inline';
import slabL7 from '@fontsource/roboto-slab/files/roboto-slab-latin-700-normal.woff?inline';
import slabE7 from '@fontsource/roboto-slab/files/roboto-slab-latin-ext-700-normal.woff?inline';
import playL4 from '@fontsource/playfair-display/files/playfair-display-latin-400-normal.woff?inline';
import playE4 from '@fontsource/playfair-display/files/playfair-display-latin-ext-400-normal.woff?inline';
import playL7 from '@fontsource/playfair-display/files/playfair-display-latin-700-normal.woff?inline';
import playE7 from '@fontsource/playfair-display/files/playfair-display-latin-ext-700-normal.woff?inline';
import pacL4 from '@fontsource/pacifico/files/pacifico-latin-400-normal.woff?inline';
import pacE4 from '@fontsource/pacifico/files/pacifico-latin-ext-400-normal.woff?inline';
import lobL4 from '@fontsource/lobster/files/lobster-latin-400-normal.woff?inline';
import lobE4 from '@fontsource/lobster/files/lobster-latin-ext-400-normal.woff?inline';
import oswL4 from '@fontsource/oswald/files/oswald-latin-400-normal.woff?inline';
import oswE4 from '@fontsource/oswald/files/oswald-latin-ext-400-normal.woff?inline';
import oswL7 from '@fontsource/oswald/files/oswald-latin-700-normal.woff?inline';
import oswE7 from '@fontsource/oswald/files/oswald-latin-ext-700-normal.woff?inline';

interface Entry {
  id: string;
  label: string;
  regular: [string, string];
  bold?: [string, string];
  /** A font file loaded by the user (one file, no separate extended file). */
  user?: { name: string; data: ArrayBuffer };
}

export const FONT_LIST: Entry[] = [
  { id: 'roboto-slab', label: 'Roboto Slab (serif block)', regular: [slabL4, slabE4], bold: [slabL7, slabE7] },
  { id: 'roboto', label: 'Roboto (sans)', regular: [robotoL4, robotoE4], bold: [robotoL7, robotoE7] },
  { id: 'oswald', label: 'Oswald (narrow)', regular: [oswL4, oswE4], bold: [oswL7, oswE7] },
  { id: 'playfair', label: 'Playfair Display (elegant)', regular: [playL4, playE4], bold: [playL7, playE7] },
  { id: 'pacifico', label: 'Pacifico (script)', regular: [pacL4, pacE4] },
  { id: 'lobster', label: 'Lobster (script)', regular: [lobL4, lobE4] },
];

function decode(dataUrl: string): ArrayBuffer {
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bin = atob(b64);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

const cache = new Map<string, FontSet>();

export function hasBold(id: string): boolean {
  return !!FONT_LIST.find((f) => f.id === id)?.bold;
}

// ------------------------------------------------------------ fonts loaded by the user
function hashBytes(data: ArrayBuffer): string {
  const u = new Uint8Array(data);
  let h = 2166136261;
  for (let i = 0; i < u.length; i++) h = Math.imul(h ^ u[i], 16777619) >>> 0;
  return h.toString(36);
}

export const userFontList = (): Entry[] => FONT_LIST.filter((f) => f.user);

/** Register a TTF / OTF / WOFF file. Returns the font id (the same file always gives the same id). */
export function addUserFont(data: ArrayBuffer, fileName: string): { id: string; name: string } {
  let font;
  try {
    font = opentype.parse(data);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(/wOF2/i.test(msg) ? 'WOFF2 files are not supported. Use a .ttf, .otf or .woff file.' : `This is not a usable font file (${msg}).`);
  }
  const names = font.names as unknown as Record<string, Record<string, string> | undefined>;
  const name = (names.fullName?.en || names.fontFamily?.en || fileName.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ')).trim();
  const id = 'user:' + hashBytes(data);
  if (!FONT_LIST.some((f) => f.id === id)) {
    FONT_LIST.push({ id, label: `${name} (loaded)`, regular: ['', ''], user: { name, data } });
  }
  return { id, name };
}

export function removeUserFont(id: string): void {
  const i = FONT_LIST.findIndex((f) => f.id === id && f.user);
  if (i >= 0) FONT_LIST.splice(i, 1);
  for (const k of [...cache.keys()]) if (k.startsWith(id)) cache.delete(k);
}

export const userFontData = (id: string): { name: string; data: ArrayBuffer } | undefined => FONT_LIST.find((f) => f.id === id)?.user;

export function getFont(id: string, bold: boolean): FontSet {
  const e = FONT_LIST.find((f) => f.id === id) ?? FONT_LIST[0];
  if (e.user) {
    let set = cache.get(e.id);
    if (!set) {
      set = { latin: opentype.parse(e.user.data) };
      cache.set(e.id, set);
    }
    return set;
  }
  const files = bold && e.bold ? e.bold : e.regular;
  const key = e.id + (files === e.bold ? ':b' : ':r');
  let set = cache.get(key);
  if (!set) {
    set = { latin: opentype.parse(decode(files[0])), ext: opentype.parse(decode(files[1])) };
    cache.set(key, set);
  }
  return set;
}

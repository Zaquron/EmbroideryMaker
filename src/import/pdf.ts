/**
 * A small PDF reader, just enough to get the vector artwork out of Illustrator (.ai) and PDF files:
 * objects, object streams, Flate / ASCII85 / ASCIIHex filters. No encryption, no LZW.
 */

export class Name {
  constructor(public readonly name: string) {}
}
export class Ref {
  constructor(public readonly num: number, public readonly gen: number) {}
}
export class Kw {
  constructor(public readonly kw: string) {}
}
export type Dict = { [key: string]: PdfValue };
export type PdfValue = number | boolean | null | string | Name | Ref | Kw | PdfValue[] | Dict | Stream;
export class Stream {
  constructor(public readonly dict: Dict, public readonly raw: Uint8Array) {}
}

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);

type Tok = { t: 'num'; v: number } | { t: 'name'; v: string } | { t: 'str'; v: string } | { t: 'kw'; v: string } | { t: 'punct'; v: string } | { t: 'eof' };

export class Lexer {
  constructor(public b: Uint8Array, public pos = 0) {}

  private skip(): void {
    for (;;) {
      while (this.pos < this.b.length && WS.has(this.b[this.pos])) this.pos++;
      if (this.b[this.pos] === 0x25) {
        while (this.pos < this.b.length && this.b[this.pos] !== 10 && this.b[this.pos] !== 13) this.pos++;
      } else return;
    }
  }

  next(): Tok {
    this.skip();
    const b = this.b;
    if (this.pos >= b.length) return { t: 'eof' };
    const c = b[this.pos];
    if (c === 0x2f) {
      this.pos++;
      let s = '';
      while (this.pos < b.length && !WS.has(b[this.pos]) && !DELIM.has(b[this.pos])) {
        if (b[this.pos] === 0x23 && this.pos + 2 < b.length) {
          const h = parseInt(String.fromCharCode(b[this.pos + 1], b[this.pos + 2]), 16);
          if (!Number.isNaN(h)) {
            s += String.fromCharCode(h);
            this.pos += 3;
            continue;
          }
        }
        s += String.fromCharCode(b[this.pos++]);
      }
      return { t: 'name', v: s };
    }
    if (c === 0x28) {
      this.pos++;
      let depth = 1;
      let s = '';
      while (this.pos < b.length && depth) {
        const ch = b[this.pos++];
        if (ch === 0x5c) {
          const n = b[this.pos++];
          if (n === 0x6e) s += '\n';
          else if (n === 0x72) s += '\r';
          else if (n === 0x74) s += '\t';
          else if (n >= 0x30 && n <= 0x37) {
            let o = n - 0x30;
            for (let k = 0; k < 2 && b[this.pos] >= 0x30 && b[this.pos] <= 0x37; k++) o = o * 8 + (b[this.pos++] - 0x30);
            s += String.fromCharCode(o & 255);
          } else if (n !== 10 && n !== 13) s += String.fromCharCode(n);
        } else if (ch === 0x28) {
          depth++;
          s += '(';
        } else if (ch === 0x29) {
          depth--;
          if (depth) s += ')';
        } else s += String.fromCharCode(ch);
      }
      return { t: 'str', v: s };
    }
    if (c === 0x3c && b[this.pos + 1] === 0x3c) {
      this.pos += 2;
      return { t: 'punct', v: '<<' };
    }
    if (c === 0x3e && b[this.pos + 1] === 0x3e) {
      this.pos += 2;
      return { t: 'punct', v: '>>' };
    }
    if (c === 0x3c) {
      this.pos++;
      let h = '';
      while (this.pos < b.length && b[this.pos] !== 0x3e) {
        const ch = String.fromCharCode(b[this.pos++]);
        if (/[0-9a-fA-F]/.test(ch)) h += ch;
      }
      this.pos++;
      if (h.length % 2) h += '0';
      let s = '';
      for (let i = 0; i < h.length; i += 2) s += String.fromCharCode(parseInt(h.slice(i, i + 2), 16));
      return { t: 'str', v: s };
    }
    if (c === 0x5b || c === 0x5d || c === 0x7b || c === 0x7d) {
      this.pos++;
      return { t: 'punct', v: String.fromCharCode(c) };
    }
    if (c === 0x29 || c === 0x3e) {
      this.pos++;
      return this.next();
    }
    // number or keyword
    const start = this.pos;
    while (this.pos < b.length && !WS.has(b[this.pos]) && !DELIM.has(b[this.pos])) this.pos++;
    const word = String.fromCharCode(...b.subarray(start, this.pos));
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) return { t: 'num', v: parseFloat(word) };
    return { t: 'kw', v: word };
  }

  /** Parse one value; returns a Kw for operators / unknown words, undefined at end of data. */
  value(allowRefs: boolean): PdfValue | undefined {
    const tok = this.next();
    return this.fromTok(tok, allowRefs);
  }

  private fromTok(tok: Tok, allowRefs: boolean): PdfValue | undefined {
    switch (tok.t) {
      case 'eof':
        return undefined;
      case 'num': {
        if (allowRefs && Number.isInteger(tok.v) && tok.v >= 0) {
          const save = this.pos;
          const t2 = this.next();
          if (t2.t === 'num' && Number.isInteger(t2.v) && t2.v >= 0) {
            const t3 = this.next();
            if (t3.t === 'kw' && t3.v === 'R') return new Ref(tok.v, t2.v);
          }
          this.pos = save;
        }
        return tok.v;
      }
      case 'name':
        return new Name(tok.v);
      case 'str':
        return tok.v;
      case 'kw':
        if (tok.v === 'true') return true;
        if (tok.v === 'false') return false;
        if (tok.v === 'null') return null;
        return new Kw(tok.v);
      case 'punct':
        if (tok.v === '[') {
          const arr: PdfValue[] = [];
          for (;;) {
            const t = this.next();
            if (t.t === 'eof' || (t.t === 'punct' && t.v === ']')) break;
            const v = this.fromTok(t, allowRefs);
            if (v !== undefined) arr.push(v);
          }
          return arr;
        }
        if (tok.v === '<<') {
          const d: Dict = {};
          for (;;) {
            const k = this.next();
            if (k.t === 'eof' || (k.t === 'punct' && k.v === '>>')) break;
            if (k.t !== 'name') continue;
            const v = this.value(allowRefs);
            if (v !== undefined) d[k.v] = v;
          }
          return d;
        }
        return new Kw(tok.v);
    }
  }
}

const latin1 = (b: Uint8Array): string => {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < b.length; i += CH) s += String.fromCharCode(...b.subarray(i, i + CH));
  return s;
};

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate');
  const w = ds.writable.getWriter();
  void w.write(data as unknown as BufferSource).catch(() => undefined);
  void w.close().catch(() => undefined);
  const chunks: Uint8Array[] = [];
  const r = ds.readable.getReader();
  try {
    for (;;) {
      const { done, value } = await r.read();
      if (done) break;
      chunks.push(value);
    }
  } catch {
    // truncated or slightly damaged data: keep what was decoded
  }
  const out = new Uint8Array(chunks.reduce((a, c) => a + c.length, 0));
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

function ascii85(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let group: number[] = [];
  let i = 0;
  if (data[0] === 0x3c && data[1] === 0x7e) i = 2;
  for (; i < data.length; i++) {
    const c = data[i];
    if (c === 0x7e) break;
    if (WS.has(c)) continue;
    if (c === 0x7a && !group.length) {
      out.push(0, 0, 0, 0);
      continue;
    }
    group.push(c - 33);
    if (group.length === 5) {
      let v = 0;
      for (const g of group) v = v * 85 + g;
      out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
      group = [];
    }
  }
  if (group.length > 1) {
    const n = group.length;
    while (group.length < 5) group.push(84);
    let v = 0;
    for (const g of group) v = v * 85 + g;
    const bytes = [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    out.push(...bytes.slice(0, n - 1));
  }
  return Uint8Array.from(out);
}

function asciiHex(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let h = '';
  for (const c of data) {
    if (c === 0x3e) break;
    const ch = String.fromCharCode(c);
    if (/[0-9a-fA-F]/.test(ch)) h += ch;
  }
  if (h.length % 2) h += '0';
  for (let i = 0; i < h.length; i += 2) out.push(parseInt(h.slice(i, i + 2), 16));
  return Uint8Array.from(out);
}

export class PdfDoc {
  objects = new Map<number, PdfValue>();
  private decoded = new Map<Stream, Uint8Array>();

  static async parse(bytes: Uint8Array): Promise<PdfDoc> {
    const doc = new PdfDoc();
    await doc.scan(bytes);
    return doc;
  }

  private async scan(bytes: Uint8Array): Promise<void> {
    const text = latin1(bytes);
    // the trailer (or cross-reference stream dictionary) of a protected file points to its encryption dictionary
    if (/\/Encrypt\s*\d+\s+\d+\s+R/.test(text)) throw new Error('encrypted');
    const at = new Map<number, number>(); // where in the file each object was last defined
    const re = /(\d+)\s+(\d+)\s+obj\b/g;
    const pending: { num: number; s: Stream; pos: number }[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const num = parseInt(m[1], 10);
      const lx = new Lexer(bytes, m.index + m[0].length);
      const v = lx.value(true);
      if (v === undefined) continue;
      let val: PdfValue = v;
      if (typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Name) && !(v instanceof Ref) && !(v instanceof Kw) && !(v instanceof Stream)) {
        const save = lx.pos;
        const t = lx.next();
        if (t.t === 'kw' && t.v === 'stream') {
          let p = lx.pos;
          if (bytes[p] === 13 && bytes[p + 1] === 10) p += 2;
          else if (bytes[p] === 10 || bytes[p] === 13) p += 1;
          const len = (v as Dict).Length;
          let end = -1;
          if (typeof len === 'number' && p + len <= bytes.length) {
            const tail = latin1(bytes.subarray(p + len, p + len + 12));
            if (/^\s*endstream/.test(tail)) end = p + len;
          }
          if (end < 0) {
            const e = text.indexOf('endstream', p);
            end = e < 0 ? bytes.length : e;
            if (bytes[end - 1] === 10) end--;
            if (bytes[end - 1] === 13) end--;
          }
          const st = new Stream(v as Dict, bytes.subarray(p, end));
          val = st;
          pending.push({ num, s: st, pos: m.index });
          re.lastIndex = end;
        } else lx.pos = save;
      }
      this.objects.set(num, val);
      at.set(num, m.index);
    }
    // objects packed inside object streams
    for (const { s, pos } of pending) {
      const type = s.dict.Type;
      if (!(type instanceof Name) || type.name !== 'ObjStm') continue;
      const data = await this.streamData(s);
      const n = this.num(s.dict.N);
      const first = this.num(s.dict.First);
      const head = new Lexer(data, 0);
      const entries: [number, number][] = [];
      for (let i = 0; i < n; i++) {
        const a = head.next();
        const b = head.next();
        if (a.t === 'num' && b.t === 'num') entries.push([a.v, b.v]);
      }
      for (const [on, off] of entries) {
        if ((at.get(on) ?? -1) > pos) continue; // redefined later in the file
        const v = new Lexer(data, first + off).value(true);
        if (v !== undefined) {
          this.objects.set(on, v);
          at.set(on, pos);
        }
      }
    }
  }

  num(v: PdfValue | undefined, d = 0): number {
    const r = this.get(v);
    return typeof r === 'number' ? r : d;
  }

  /** Follow references. */
  get(v: PdfValue | undefined): PdfValue | undefined {
    let guard = 0;
    while (v instanceof Ref && guard++ < 50) v = this.objects.get(v.num);
    return v;
  }

  dict(v: PdfValue | undefined): Dict | undefined {
    const r = this.get(v);
    if (r instanceof Stream) return r.dict;
    return r && typeof r === 'object' && !Array.isArray(r) && !(r instanceof Name) && !(r instanceof Ref) && !(r instanceof Kw) ? (r as Dict) : undefined;
  }

  array(v: PdfValue | undefined): PdfValue[] | undefined {
    const r = this.get(v);
    return Array.isArray(r) ? r : undefined;
  }

  name(v: PdfValue | undefined): string | undefined {
    const r = this.get(v);
    return r instanceof Name ? r.name : undefined;
  }

  async streamData(s: Stream): Promise<Uint8Array> {
    const hit = this.decoded.get(s);
    if (hit) return hit;
    let data = s.raw;
    const f = this.get(s.dict.Filter);
    const filters = Array.isArray(f) ? f : f !== undefined ? [f] : [];
    for (const fl of filters) {
      const n = this.name(fl);
      if (n === 'FlateDecode' || n === 'Fl') data = await inflate(data);
      else if (n === 'ASCII85Decode' || n === 'A85') data = ascii85(data);
      else if (n === 'ASCIIHexDecode' || n === 'AHx') data = asciiHex(data);
      else throw new Error(`unsupported filter ${n}`);
    }
    this.decoded.set(s, data);
    return data;
  }

  catalog(): Dict | undefined {
    let found: Dict | undefined;
    for (const v of this.objects.values()) {
      if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Stream) && !(v instanceof Name) && !(v instanceof Ref) && !(v instanceof Kw)) {
        const t = (v as Dict).Type;
        if (t instanceof Name && t.name === 'Catalog') found = v as Dict;
      }
    }
    return found;
  }

  /** First page, with inherited attributes folded in. */
  firstPage(): Dict | undefined {
    const root = this.catalog();
    if (!root) return undefined;
    const walk = (node: PdfValue | undefined, inherit: Dict, depth: number): Dict | undefined => {
      const d = this.dict(node);
      if (!d || depth > 20) return undefined;
      const merged: Dict = { ...inherit };
      for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) if (d[k] !== undefined) merged[k] = d[k];
      const kids = this.array(d.Kids);
      if (kids) {
        for (const k of kids) {
          const r = walk(k, merged, depth + 1);
          if (r) return r;
        }
        return undefined;
      }
      return { ...merged, ...d };
    };
    return walk(root.Pages, {}, 0);
  }
}

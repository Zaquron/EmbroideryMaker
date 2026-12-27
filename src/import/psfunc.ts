/** Evaluator for PDF type 4 (PostScript calculator) functions, used by spot-colour tint transforms. */

type Item = number | string | Item[];

export function parsePs(source: string): Item[] | undefined {
  const toks = source.replace(/%[^\r\n]*/g, ' ').replace(/[{}]/g, ' $& ').split(/\s+/).filter(Boolean);
  let i = 0;
  const block = (): Item[] => {
    const out: Item[] = [];
    while (i < toks.length) {
      const t = toks[i++];
      if (t === '}') break;
      if (t === '{') out.push(block());
      else {
        const n = Number(t);
        out.push(Number.isNaN(n) ? t : n);
      }
    }
    return out;
  };
  if (toks[0] !== '{') return undefined;
  i = 1;
  return block();
}

const binary: Record<string, (a: number, b: number) => number> = {
  add: (a, b) => a + b, sub: (a, b) => a - b, mul: (a, b) => a * b, div: (a, b) => a / (b || 1),
  idiv: (a, b) => Math.trunc(a / (b || 1)), mod: (a, b) => a % (b || 1), exp: (a, b) => Math.pow(a, b),
  atan: (a, b) => ((Math.atan2(a, b) * 180) / Math.PI + 360) % 360,
  eq: (a, b) => +(a === b), ne: (a, b) => +(a !== b), gt: (a, b) => +(a > b), ge: (a, b) => +(a >= b),
  lt: (a, b) => +(a < b), le: (a, b) => +(a <= b), and: (a, b) => a & b, or: (a, b) => a | b, xor: (a, b) => a ^ b,
  bitshift: (a, b) => (b >= 0 ? a << b : a >>> -b),
};
const unary: Record<string, (a: number) => number> = {
  neg: (a) => -a, abs: Math.abs, sqrt: Math.sqrt, ln: Math.log, log: Math.log10,
  sin: (a) => Math.sin((a * Math.PI) / 180), cos: (a) => Math.cos((a * Math.PI) / 180),
  floor: Math.floor, ceiling: Math.ceil, round: Math.round, truncate: Math.trunc, cvi: Math.trunc, cvr: (a) => a,
  not: (a) => (a === 0 || a === 1 ? 1 - a : ~a),
};

/** Run a parsed program on the inputs; returns the top `nOut` values, or undefined if it cannot be evaluated. */
export function runPs(prog: Item[], inputs: number[], nOut: number): number[] | undefined {
  const st: Item[] = [...inputs];
  let steps = 0;
  const pop = (): number => {
    const v = st.pop();
    if (typeof v !== 'number') throw new Error('stack');
    return v;
  };
  const block = (): Item[] => {
    const v = st.pop();
    if (!Array.isArray(v)) throw new Error('stack');
    return v;
  };
  const exec = (p: Item[]): void => {
    for (const it of p) {
      if (++steps > 10000) throw new Error('too long');
      if (typeof it !== 'string') st.push(it);
      else if (it in binary) {
        const b = pop();
        st.push(binary[it](pop(), b));
      } else if (it in unary) st.push(unary[it](pop()));
      else if (it === 'true') st.push(1);
      else if (it === 'false') st.push(0);
      else if (it === 'dup') st.push(st[st.length - 1]);
      else if (it === 'pop') st.pop();
      else if (it === 'exch') st.push(...st.splice(-2).reverse());
      else if (it === 'copy') {
        const k = pop();
        if (k > 0) st.push(...st.slice(-k));
      } else if (it === 'index') {
        const k = pop();
        st.push(st[st.length - 1 - k]);
      } else if (it === 'roll') {
        const j = pop();
        const n = pop();
        if (n > 0) {
          const seg = st.splice(st.length - n, n);
          const r = ((j % n) + n) % n;
          st.push(...seg.slice(n - r), ...seg.slice(0, n - r));
        }
      } else if (it === 'if') {
        const b = block();
        if (pop()) exec(b);
      } else if (it === 'ifelse') {
        const no = block();
        const yes = block();
        exec(pop() ? yes : no);
      } else throw new Error(`operator ${it}`);
    }
  };
  try {
    exec(prog);
  } catch {
    return undefined;
  }
  const res = st.slice(-nOut);
  return res.length === nOut && res.every((v): v is number => typeof v === 'number' && Number.isFinite(v)) ? (res as number[]) : undefined;
}

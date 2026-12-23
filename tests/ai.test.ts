import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { aiToSvg, AiError } from '../src/import/ai';

const fx = (n: string): Uint8Array => new Uint8Array(readFileSync(`tests/fixtures/ai/${n}`));
const paths = (svg: string): string[] => svg.match(/<path [^>]*>/g) ?? [];

describe('AI / PDF to SVG', () => {
  for (const file of ['shapes.pdf', 'shapes_objstm.pdf', 'shapes_qdf.pdf']) {
    it(`reads ${file}: size, colours, curves, even-odd`, async () => {
      const { svg, warnings } = await aiToSvg(fx(file));
      expect(svg).toContain('viewBox="0 0 200 100"');
      expect(svg).toContain('width="70.556mm"');
      const p = paths(svg);
      expect(p.length).toBe(3);
      expect(p[0]).toContain('fill="#ff0000"'); // CMYK 0 1 1 0
      expect(p[1]).toContain('fill="#0000ff"');
      expect(p[1]).toContain('stroke="#000000"');
      expect(p[1]).toContain('C'); // bezier
      expect(p[2]).toContain('fill-rule="evenodd"');
      expect(warnings.join()).toMatch(/Text/);
      // y is flipped: the red box sits at the bottom of the page (y 60..90 of 100)
      expect(p[0]).toContain('M10 90');
    });
  }
  it('Separation colours (type 2 and 4 tint functions) and Form XObjects', async () => {
    const { svg } = await aiToSvg(fx('spot.pdf'));
    const p = paths(svg);
    expect(p.length).toBe(3);
    expect(p[0]).toContain('fill="#ff0000"');
    expect(p[1]).toContain('fill="#408000"');
    expect(p[2]).toContain('fill="#00ff00"');
    expect(p[2]).toContain('M60 40'); // form placed with cm, y flipped
  });
  it('rejects non-PDF data', async () => {
    await expect(aiToSvg(new Uint8Array([1, 2, 3, 4]))).rejects.toBeInstanceOf(AiError);
  });
});

import { boundingBox, coverage, dilate, dissolveMask, makeNoise, sampleEdgePoints, temporalSmooth, toBytes } from '../src/core/mask';

function seeded(seed = 1) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

/** Máscara w×h com um retângulo de pessoa. */
function rectMask(w: number, h: number, x0: number, y0: number, x1: number, y1: number): Float32Array {
  const m = new Float32Array(w * h);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * w + x] = 1;
  return m;
}

describe('segmentação: pós-processamento da máscara', () => {
  it('dilatação expande o contorno em r pixels', () => {
    const w = 20, h = 10;
    const m = rectMask(w, h, 8, 4, 12, 6);
    const out = dilate(m, w, h, 2, new Float32Array(w * h), new Float32Array(w * h));
    expect(coverage(out)).toBeCloseTo(((12 - 8 + 4) * (6 - 4 + 4)) / (w * h), 5);
    expect(out[4 * w + 6]).toBe(1); // 2 px à esquerda
    expect(out[4 * w + 5]).toBe(0); // 3 px: fora
  });

  it('dilatação com r=0 copia', () => {
    const m = rectMask(4, 4, 1, 1, 3, 3);
    const out = dilate(m, 4, 4, 0, new Float32Array(16), new Float32Array(16));
    expect(Array.from(out)).toEqual(Array.from(m));
  });

  it('suavização temporal converge sem saltos', () => {
    const prev = new Float32Array([0, 1]);
    temporalSmooth(prev, new Float32Array([1, 0]), 0.5);
    expect(Array.from(prev)).toEqual([0.5, 0.5]);
  });

  it('cobertura e caixa envolvente', () => {
    const w = 10, h = 10;
    const bytes = toBytes(rectMask(w, h, 2, 3, 6, 8), new Uint8Array(w * h));
    expect(coverage(bytes)).toBeCloseTo(0.2, 5);
    expect(boundingBox(bytes, w, h)).toEqual({ x: 0.2, y: 0.3, w: 0.4, h: 0.5 });
    expect(boundingBox(new Uint8Array(4), 2, 2)).toBeNull();
  });

  it('pontos de contorno ficam na borda da pessoa', () => {
    const w = 40, h = 30;
    const bytes = toBytes(rectMask(w, h, 10, 10, 30, 20), new Uint8Array(w * h));
    const out = new Float32Array(64);
    const n = sampleEdgePoints(bytes, w, h, 32, seeded(3), out);
    expect(n).toBeGreaterThan(5);
    for (let i = 0; i < n; i++) {
      const x = Math.round(out[i * 2] * w), y = Math.round(out[i * 2 + 1] * h);
      const onEdge = x === 10 || x === 29 || y === 10 || y === 19;
      expect(onEdge).toBe(true);
    }
  });
});

describe('aplicação do cenário (dissolução)', () => {
  const w = 32, h = 18;
  const mask = toBytes(rectMask(w, h, 8, 2, 24, 18), new Uint8Array(w * h));
  const noise = makeNoise(w, h, 4, seeded(7));
  const rgba = new Uint8ClampedArray(w * h * 4);
  const alphaCoverage = () => {
    let c = 0;
    for (let i = 0; i < w * h; i++) c += rgba[i * 4 + 3];
    return c / 255;
  };

  it('reveal 0 não substitui nada; reveal 1 substitui exatamente a pessoa', () => {
    dissolveMask(mask, noise, 0, 0.12, rgba);
    expect(alphaCoverage()).toBe(0);
    dissolveMask(mask, noise, 1, 0.12, rgba);
    expect(alphaCoverage()).toBe(16 * 16);
    expect(rgba[(0 * w + 0) * 4 + 3]).toBe(0); // fundo intacto
  });

  it('dissolução é monotônica e nunca toca o fundo', () => {
    let last = -1;
    for (const r of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      dissolveMask(mask, noise, r, 0.12, rgba);
      const c = alphaCoverage();
      expect(c).toBeGreaterThanOrEqual(last);
      last = c;
      for (let i = 0; i < w * h; i++) if (mask[i] === 0) expect(rgba[i * 4 + 3]).toBe(0);
    }
    expect(last).toBeGreaterThan(0);
    expect(last).toBeLessThan(256);
  });

  it('ruído usa a faixa 0..1', () => {
    expect(Math.min(...noise)).toBe(0);
    expect(Math.max(...noise)).toBe(1);
  });
});

// Pós-processamento da máscara de segmentação (valores 0..1, 1 = pessoa).
// Tudo opera em buffers reaproveitados para não alocar a cada quadro.

/** Suavização temporal: out = prev*k + cur*(1-k). Modifica `prev` no lugar e o retorna. */
export function temporalSmooth(prev: Float32Array, cur: Float32Array, k: number): Float32Array {
  const n = Math.min(prev.length, cur.length);
  const a = 1 - k;
  for (let i = 0; i < n; i++) prev[i] = prev[i] * k + cur[i] * a;
  return prev;
}

/**
 * Dilatação (máximo) separável com raio r. Usa `tmp` como buffer intermediário.
 * Escreve em `out` (pode ser o mesmo array que `src`? não — use buffers distintos).
 */
export function dilate(src: Float32Array, w: number, h: number, r: number, tmp: Float32Array, out: Float32Array): Float32Array {
  if (r <= 0) {
    out.set(src.subarray(0, w * h));
    return out;
  }
  // horizontal
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let m = 0;
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w - 1, x + r);
      for (let k = x0; k <= x1; k++) {
        const v = src[row + k];
        if (v > m) m = v;
      }
      tmp[row + x] = m;
    }
  }
  // vertical
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let m = 0;
      const y0 = Math.max(0, y - r);
      const y1 = Math.min(h - 1, y + r);
      for (let k = y0; k <= y1; k++) {
        const v = tmp[k * w + x];
        if (v > m) m = v;
      }
      out[y * w + x] = m;
    }
  }
  return out;
}

/** Fração da imagem coberta por pessoa (valores acima de `threshold`). */
export function coverage(m: Float32Array | Uint8Array, threshold = 0.5): number {
  if (m.length === 0) return 0;
  const t = m instanceof Uint8Array ? threshold * 255 : threshold;
  let c = 0;
  for (let i = 0; i < m.length; i++) if (m[i] > t) c++;
  return c / m.length;
}

/** Converte máscara 0..1 para bytes 0..255. */
export function toBytes(m: Float32Array, out: Uint8Array): Uint8Array {
  for (let i = 0; i < out.length; i++) {
    const v = m[i];
    out[i] = v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0;
  }
  return out;
}

/** Caixa envolvente da pessoa em coordenadas normalizadas, ou null. */
export function boundingBox(
  m: Uint8Array,
  w: number,
  h: number,
  threshold = 128,
): { x: number; y: number; w: number; h: number } | null {
  let minX = w,
    minY = h,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (m[y * w + x] >= threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX / w, y: minY / h, w: (maxX - minX + 1) / w, h: (maxY - minY + 1) / h };
}

/**
 * Amostra até `count` pontos de contorno (pixel de pessoa com vizinho de fundo).
 * Escreve pares x,y normalizados em `out` e retorna quantos pontos achou.
 */
export function sampleEdgePoints(
  m: Uint8Array,
  w: number,
  h: number,
  count: number,
  rand: () => number,
  out: Float32Array,
  threshold = 128,
): number {
  let found = 0;
  const tries = count * 12;
  for (let t = 0; t < tries && found < count; t++) {
    const x = 1 + ((rand() * (w - 2)) | 0);
    const y = 1 + ((rand() * (h - 2)) | 0);
    const i = y * w + x;
    if (m[i] < threshold) continue;
    if (m[i - 1] < threshold || m[i + 1] < threshold || m[i - w] < threshold || m[i + w] < threshold) {
      out[found * 2] = x / w;
      out[found * 2 + 1] = y / h;
      found++;
    }
  }
  return found;
}

/** Ruído de baixa frequência (value noise interpolado) 0..1, usado na dissolução. */
export function makeNoise(w: number, h: number, cell: number, rand: () => number): Float32Array {
  const gw = Math.ceil(w / cell) + 2;
  const gh = Math.ceil(h / cell) + 2;
  const grid = new Float32Array(gw * gh);
  for (let i = 0; i < grid.length; i++) grid[i] = rand();
  const out = new Float32Array(w * h);
  const smooth = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < h; y++) {
    const gy = y / cell;
    const y0 = gy | 0;
    const ty = smooth(gy - y0);
    for (let x = 0; x < w; x++) {
      const gx = x / cell;
      const x0 = gx | 0;
      const tx = smooth(gx - x0);
      const a = grid[y0 * gw + x0];
      const b = grid[y0 * gw + x0 + 1];
      const c = grid[(y0 + 1) * gw + x0];
      const d = grid[(y0 + 1) * gw + x0 + 1];
      out[y * w + x] = (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
    }
  }
  // normaliza para usar toda a faixa 0..1
  let lo = 1,
    hi = 0;
  for (let i = 0; i < out.length; i++) {
    if (out[i] < lo) lo = out[i];
    if (out[i] > hi) hi = out[i];
  }
  const span = hi - lo || 1;
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / span;
  return out;
}

/**
 * Máscara de revelação do cenário durante a dissolução.
 * reveal 0 → nada do cenário; 1 → toda a região da pessoa vira cenário.
 * A borda da dissolução segue o ruído, com largura `soft`.
 * Escreve bytes RGBA (apenas alfa importa; RGB = branco) em `outRGBA`.
 * Também devolve, em `edgeOut` (opcional), a intensidade da "frente" de dissolução (0..255).
 */
export function dissolveMask(
  mask: Uint8Array,
  noise: Float32Array,
  reveal: number,
  soft: number,
  outRGBA: Uint8ClampedArray,
  edgeOut?: Uint8Array,
): void {
  const n = mask.length;
  // threshold vai de -soft a 1 para garantir 0 e 1 exatos nos extremos
  const thr = reveal * (1 + soft) - soft;
  const inv = soft > 0 ? 1 / soft : 1e9;
  for (let i = 0; i < n; i++) {
    let r = (thr - noise[i]) * inv + 1; // >1 revelado, <0 não
    r = r < 0 ? 0 : r > 1 ? 1 : r;
    if (reveal >= 1) r = 1;
    else if (reveal <= 0) r = 0;
    const a = (mask[i] * r) | 0;
    const j = i * 4;
    outRGBA[j] = 255;
    outRGBA[j + 1] = 255;
    outRGBA[j + 2] = 255;
    outRGBA[j + 3] = a;
    if (edgeOut) {
      // frente: onde r está na faixa intermediária
      const e = r > 0 && r < 1 ? 1 - Math.abs(r * 2 - 1) : 0;
      edgeOut[i] = (mask[i] * e) | 0;
    }
  }
}

/** Escreve a máscara (bytes) como canal alfa de um buffer RGBA branco. */
export function maskToRGBA(mask: Uint8Array, outRGBA: Uint8ClampedArray): void {
  for (let i = 0; i < mask.length; i++) {
    const j = i * 4;
    outRGBA[j] = 255;
    outRGBA[j + 1] = 255;
    outRGBA[j + 2] = 255;
    outRGBA[j + 3] = mask[i];
  }
}

// Compensação de iluminação entre o cenário capturado (clean plate) e o vídeo vivo.
// Compara a luminância média das regiões de FUNDO (fora da pessoa) nos dois.

export interface LightingResult {
  /** ganho de brilho a aplicar no cenário capturado */
  gain: number;
  /** diferença média absoluta (0..1) no fundo após o ganho — alta = cenário mudou/câmera mexeu */
  diff: number;
  /** fração de pixels usados na comparação */
  sampled: number;
}

const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * live/plate: RGBA do mesmo tamanho; mask: bytes 0..255 (pessoa) do mesmo tamanho em pixels.
 * Pixels com máscara >= `personThreshold` são ignorados.
 */
export function computeLighting(
  live: Uint8ClampedArray,
  plate: Uint8ClampedArray,
  mask: Uint8Array | null,
  minGain = 0.6,
  maxGain = 1.6,
  personThreshold = 40,
): LightingResult {
  const n = Math.min(live.length, plate.length) >> 2;
  let sl = 0,
    sp = 0,
    count = 0;
  for (let i = 0; i < n; i++) {
    if (mask && mask[i] >= personThreshold) continue;
    const j = i * 4;
    sl += luma(live[j], live[j + 1], live[j + 2]);
    sp += luma(plate[j], plate[j + 1], plate[j + 2]);
    count++;
  }
  if (count === 0 || sp === 0) return { gain: 1, diff: 0, sampled: 0 };
  const gain = Math.min(maxGain, Math.max(minGain, sl / sp));
  let d = 0;
  for (let i = 0; i < n; i++) {
    if (mask && mask[i] >= personThreshold) continue;
    const j = i * 4;
    d += Math.abs(luma(live[j], live[j + 1], live[j + 2]) - luma(plate[j], plate[j + 1], plate[j + 2]) * gain);
  }
  return { gain, diff: d / count / 255, sampled: count / n };
}

/** Suaviza o ganho para não piscar. */
export function smoothGain(prev: number, next: number, k = 0.8): number {
  return prev * k + next * (1 - k);
}

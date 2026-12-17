// Configuração da extensão: tipos, valores padrão e derivação dos parâmetros
// efetivos a partir dos controles simples da interface.

export type ProcessingResolution = 'auto' | 'high' | 'medium' | 'low';

/** Parâmetros avançados do reconhecimento do gesto (todos configuráveis). */
export interface GestureParams {
  /** ponta do dedo precisa estar este fator mais longe do pulso que a PIP para contar como estendido */
  extendRatio: number;
  /** ângulo mínimo MCP-PIP-TIP (graus) para o dedo contar como reto */
  straightnessDeg: number;
  /** anelar/mínimo dobrados: ponta mais perto do pulso que PIP × fator */
  foldRatio: number;
  /** distância máxima entre pontas do indicador e médio, relativa ao tamanho da mão */
  maxFingerGap: number;
  /** inclinação máxima dos dedos em relação à vertical (graus) */
  maxTiltDeg: number;
  /** raio da zona da testa, relativo à distância entre os cantos externos dos olhos */
  foreheadRadius: number;
  /** quadros consecutivos com gesto para confirmar */
  confirmFrames: number;
  /** quadros perdidos tolerados durante a confirmação */
  missTolerance: number;
  /** quadros sem gesto exigidos para rearmar depois de uma transição */
  releaseFrames: number;
  /** tempo mínimo entre transições (ms) */
  cooldownMs: number;
  /** duração da carga de energia antes de teletransportar (ms) */
  activationMs: number;
  /** duração da animação de desaparecimento (ms) */
  teleportOutMs: number;
  /** duração da animação de reaparecimento (ms) */
  teleportInMs: number;
}

export interface Settings {
  enabled: boolean;
  gestureEnabled: boolean;
  /** 0..1 — escala de partículas, aura, raios e flash. 0 = corte seco com fade. */
  effectIntensity: number;
  /** 0..1 — 0 exige gesto muito preciso, 1 é tolerante. */
  gestureSensitivity: number;
  processingResolution: ProcessingResolution;
  /** dilatação da máscara em pixels da máscara (cobre o halo do contorno) */
  maskDilate: number;
  /** suavização (feathering) do contorno, em pixels da saída */
  featherPx: number;
  /** suavização temporal da máscara (0 = sem, 0.9 = muito lenta) */
  maskSmoothing: number;
  /** compensar mudanças de iluminação entre o cenário capturado e o vivo */
  lightingCompensation: boolean;
  /** invisível: mostra o cenário capturado no quadro inteiro (sem sombra/contorno do usuário) */
  fullPlateWhenInvisible: boolean;
  /** fração máxima de "pessoa" aceita na imagem do cenário vazio */
  plateMaxPersonCoverage: number;
  /** depuração/testes automatizados: trata o quadro inteiro como pessoa (não exposto na interface) */
  debugFullMask: boolean;
  gesture: GestureParams;
}

export const DEFAULT_GESTURE: GestureParams = {
  extendRatio: 1.12,
  straightnessDeg: 145,
  foldRatio: 1.0,
  maxFingerGap: 0.42,
  maxTiltDeg: 55,
  foreheadRadius: 0.95,
  confirmFrames: 6,
  missTolerance: 1,
  releaseFrames: 5,
  cooldownMs: 1500,
  activationMs: 450,
  teleportOutMs: 1100,
  teleportInMs: 1000,
};

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  gestureEnabled: true,
  effectIntensity: 0.8,
  gestureSensitivity: 0.5,
  processingResolution: 'auto',
  maskDilate: 4,
  featherPx: 6,
  maskSmoothing: 0.45,
  lightingCompensation: true,
  fullPlateWhenInvisible: true,
  plateMaxPersonCoverage: 0.02,
  debugFullMask: false,
  gesture: { ...DEFAULT_GESTURE },
};

/** Mescla configurações parciais (ex.: vindas do storage) com os padrões, validando faixas. */
export function normalizeSettings(input: unknown): Settings {
  const s = (input && typeof input === 'object' ? input : {}) as Partial<Settings>;
  const g = (s.gesture && typeof s.gesture === 'object' ? s.gesture : {}) as Partial<GestureParams>;
  const num = (v: unknown, d: number, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d;
  const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  const D = DEFAULT_SETTINGS;
  const DG = DEFAULT_GESTURE;
  const res: ProcessingResolution[] = ['auto', 'high', 'medium', 'low'];
  return {
    enabled: bool(s.enabled, D.enabled),
    gestureEnabled: bool(s.gestureEnabled, D.gestureEnabled),
    effectIntensity: num(s.effectIntensity, D.effectIntensity, 0, 1),
    gestureSensitivity: num(s.gestureSensitivity, D.gestureSensitivity, 0, 1),
    processingResolution: res.includes(s.processingResolution as ProcessingResolution)
      ? (s.processingResolution as ProcessingResolution)
      : D.processingResolution,
    maskDilate: Math.round(num(s.maskDilate, D.maskDilate, 0, 8)),
    featherPx: num(s.featherPx, D.featherPx, 0, 30),
    maskSmoothing: num(s.maskSmoothing, D.maskSmoothing, 0, 0.95),
    lightingCompensation: bool(s.lightingCompensation, D.lightingCompensation),
    fullPlateWhenInvisible: bool(s.fullPlateWhenInvisible, D.fullPlateWhenInvisible),
    plateMaxPersonCoverage: num(s.plateMaxPersonCoverage, D.plateMaxPersonCoverage, 0, 0.5),
    debugFullMask: bool(s.debugFullMask, D.debugFullMask),
    gesture: {
      extendRatio: num(g.extendRatio, DG.extendRatio, 1, 2),
      straightnessDeg: num(g.straightnessDeg, DG.straightnessDeg, 90, 180),
      foldRatio: num(g.foldRatio, DG.foldRatio, 0.5, 1.5),
      maxFingerGap: num(g.maxFingerGap, DG.maxFingerGap, 0.05, 1.5),
      maxTiltDeg: num(g.maxTiltDeg, DG.maxTiltDeg, 5, 90),
      foreheadRadius: num(g.foreheadRadius, DG.foreheadRadius, 0.2, 3),
      confirmFrames: Math.round(num(g.confirmFrames, DG.confirmFrames, 1, 60)),
      missTolerance: Math.round(num(g.missTolerance, DG.missTolerance, 0, 10)),
      releaseFrames: Math.round(num(g.releaseFrames, DG.releaseFrames, 0, 60)),
      cooldownMs: num(g.cooldownMs, DG.cooldownMs, 0, 20000),
      activationMs: num(g.activationMs, DG.activationMs, 0, 5000),
      teleportOutMs: num(g.teleportOutMs, DG.teleportOutMs, 100, 8000),
      teleportInMs: num(g.teleportInMs, DG.teleportInMs, 100, 8000),
    },
  };
}

/**
 * Aplica o controle simples de sensibilidade (0..1) sobre os parâmetros
 * avançados. 0.5 devolve os parâmetros como estão.
 */
export function effectiveGestureParams(s: Settings): GestureParams {
  const k = s.gestureSensitivity - 0.5; // -0.5..0.5
  const tol = 1 + k * 0.6; // 0.7..1.3 — multiplica tolerâncias
  const g = s.gesture;
  return {
    ...g,
    extendRatio: 1 + (g.extendRatio - 1) / tol,
    straightnessDeg: 180 - (180 - g.straightnessDeg) * tol,
    foldRatio: g.foldRatio * tol,
    maxFingerGap: g.maxFingerGap * tol,
    maxTiltDeg: Math.min(90, g.maxTiltDeg * tol),
    foreheadRadius: g.foreheadRadius * tol,
    confirmFrames: Math.max(1, Math.round(g.confirmFrames / tol)),
  };
}

/** Tamanho base (largura × altura) da imagem enviada ao motor de inferência. */
export function baseInferenceSize(res: ProcessingResolution, aspect: number): { w: number; h: number } {
  const w = res === 'high' ? 384 : res === 'low' ? 192 : 256;
  const h = Math.max(16, Math.round(w / (aspect > 0 ? aspect : 16 / 9)));
  return { w, h: h + (h % 2) };
}

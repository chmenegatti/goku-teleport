import { computeLighting, smoothGain } from '../src/core/lighting';
import { validatePlate } from '../src/core/plate';
import { PerfMonitor, PERF_LEVELS } from '../src/core/perf';
import { lookFor } from '../src/core/timeline';
import { DEFAULT_SETTINGS, baseInferenceSize, normalizeSettings } from '../src/shared/config';

function solid(n: number, v: number) {
  const a = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) a.set([v, v, v, 255], i * 4);
  return a;
}

describe('compensação de iluminação', () => {
  it('ganho reflete a mudança de luz do fundo', () => {
    const r = computeLighting(solid(100, 120), solid(100, 100), null);
    expect(r.gain).toBeCloseTo(1.2, 2);
    expect(r.diff).toBeLessThan(0.01);
  });
  it('ignora a região da pessoa', () => {
    const live = solid(4, 100);
    live.set([255, 255, 255, 255], 0); // pessoa clara no pixel 0
    const mask = new Uint8Array([255, 0, 0, 0]);
    expect(computeLighting(live, solid(4, 100), mask).gain).toBeCloseTo(1, 5);
  });
  it('limita o ganho e detecta cenário diferente', () => {
    const live = solid(4, 250);
    live.set([0, 0, 0, 255], 0);
    const r = computeLighting(live, solid(4, 10), null);
    expect(r.gain).toBe(1.6);
    expect(r.diff).toBeGreaterThan(0.2);
  });
  it('suaviza', () => expect(smoothGain(1, 2, 0.5)).toBe(1.5));
});

describe('validação do cenário vazio', () => {
  it('ausente', () => expect(validatePlate(null, null, 0.02).status).toBe('none'));
  it('com pessoa', () => expect(validatePlate({ width: 1280, height: 720, personCoverage: 0.1 }, null, 0.02).status).toBe('invalid'));
  it('proporção diferente da câmera', () =>
    expect(validatePlate({ width: 640, height: 480, personCoverage: 0 }, { width: 1280, height: 720 }, 0.02).status).toBe('invalid'));
  it('mesma proporção em outra resolução é válida', () =>
    expect(validatePlate({ width: 640, height: 360, personCoverage: 0.01 }, { width: 1280, height: 720 }, 0.02).status).toBe('valid'));
});

describe('desempenho adaptativo', () => {
  it('degrada quando lento e recupera quando estável', () => {
    const m = new PerfMonitor({ ema: 0, degradeAfterMs: 1000, upgradeAfterMs: 2000, budget: 0.6, minFps: 12 });
    let t = 0;
    for (let i = 0; i < 40; i++) m.frame((t += 33), 30, 30); // 30 ms de 33 ms: estourou o orçamento
    expect(m.level).toBeGreaterThan(0);
    const degraded = m.level;
    for (let i = 0; i < 200; i++) m.frame((t += 33), 2, 30);
    expect(m.level).toBeLessThan(degraded);
    expect(m.current).toBe(PERF_LEVELS[m.level]);
  });
  it('nunca passa do último nível', () => {
    const m = new PerfMonitor({ ema: 0, degradeAfterMs: 10, upgradeAfterMs: 1e9, budget: 0.1, minFps: 12 });
    let t = 0;
    for (let i = 0; i < 500; i++) m.frame((t += 100), 90, 30);
    expect(m.level).toBe(PERF_LEVELS.length - 1);
  });
});

describe('roteiro das animações (alternância visível/invisível)', () => {
  it('visível em IDLE, invisível em INVISIBLE', () => {
    expect(lookFor('IDLE', 'out', 0, 1).reveal).toBe(0);
    expect(lookFor('INVISIBLE', 'out', 0, 1).reveal).toBe(1);
    expect(lookFor('DETECTING', 'in', 0, 1).reveal).toBe(1);
    expect(lookFor('ACTIVATING', 'in', 0.5, 1).reveal).toBe(1);
  });
  it('desaparecimento vai de 0 a 1 e reaparecimento de 1 a 0, monotonicamente', () => {
    let a = -1, b = 2;
    for (let p = 0; p <= 1.0001; p += 0.05) {
      const out = lookFor('TELEPORTING_OUT', 'out', p, 1).reveal;
      const inn = lookFor('TELEPORTING_IN', 'in', p, 1).reveal;
      expect(out).toBeGreaterThanOrEqual(a);
      expect(inn).toBeLessThanOrEqual(b);
      a = out;
      b = inn;
    }
    expect(lookFor('TELEPORTING_OUT', 'out', 1, 1).reveal).toBe(1);
    expect(lookFor('TELEPORTING_IN', 'in', 1, 1).reveal).toBe(0);
  });
  it('intensidade 0 desliga efeitos mas mantém a substituição', () => {
    const l = lookFor('TELEPORTING_OUT', 'out', 0.42, 0);
    expect(l.aura + l.flash + l.distortion + l.lightning + l.spawnRate).toBe(0);
    expect(lookFor('TELEPORTING_OUT', 'out', 1, 0).reveal).toBe(1);
  });
  it('há flash nas duas transições', () => {
    expect(lookFor('TELEPORTING_OUT', 'out', 0.42, 1).flash).toBeGreaterThan(0.5);
    expect(lookFor('TELEPORTING_IN', 'in', 0.3, 1).flash).toBeGreaterThan(0.5);
  });
});

describe('configurações', () => {
  it('normaliza entradas inválidas', () => {
    const s = normalizeSettings({ effectIntensity: 9, processingResolution: 'x', gesture: { confirmFrames: -3 } });
    expect(s.effectIntensity).toBe(1);
    expect(s.processingResolution).toBe(DEFAULT_SETTINGS.processingResolution);
    expect(s.gesture.confirmFrames).toBe(1);
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });
  it('cenário inteiro quando invisível: padrão ligado, aceita desligar', () => {
    expect(DEFAULT_SETTINGS.fullPlateWhenInvisible).toBe(true);
    expect(normalizeSettings({ fullPlateWhenInvisible: false }).fullPlateWhenInvisible).toBe(false);
    expect(normalizeSettings({ fullPlateWhenInvisible: 'x' }).fullPlateWhenInvisible).toBe(true);
  });
  it('tamanho de inferência respeita a proporção', () => {
    expect(baseInferenceSize('medium', 16 / 9)).toEqual({ w: 256, h: 144 });
    expect(baseInferenceSize('low', 4 / 3)).toEqual({ w: 192, h: 144 });
  });
});

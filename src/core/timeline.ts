// Roteiro das animações: para cada fase/progresso, quanto do cenário aparece
// no lugar do usuário (reveal) e a força de cada efeito. Função pura.

import type { Phase, Target } from './stateMachine';

export interface Look {
  /** 0 = usuário inteiro, 1 = região do usuário substituída pelo cenário */
  reveal: number;
  aura: number;
  flash: number;
  /** amplitude da distorção (fração da largura) */
  distortion: number;
  lightning: number;
  /** partículas por segundo e modo */
  spawnRate: number;
  spawnMode: 'burst' | 'converge' | 'rise';
}

const bump = (p: number, c: number, w: number) => {
  const d = Math.abs(p - c) / w;
  return d >= 1 ? 0 : 0.5 + 0.5 * Math.cos(d * Math.PI);
};
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function lookFor(phase: Phase, target: Target, p: number, intensity: number): Look {
  const I = Math.min(1, Math.max(0, intensity));
  const none: Look = { reveal: 0, aura: 0, flash: 0, distortion: 0, lightning: 0, spawnRate: 0, spawnMode: 'rise' };
  switch (phase) {
    case 'IDLE':
      return none;
    case 'DETECTING':
      return target === 'out'
        ? { ...none, spawnRate: 20 * I, spawnMode: 'converge' }
        : { ...none, reveal: 1, spawnRate: 12 * I, spawnMode: 'converge' };
    case 'ACTIVATING':
      return target === 'out'
        ? { ...none, aura: 0.55 * p * I, lightning: p > 0.5 ? 0.5 * I : 0, spawnRate: 90 * I, spawnMode: 'converge' }
        : { ...none, reveal: 1, aura: 0.2 * p * I, spawnRate: 60 * I, spawnMode: 'converge' };
    case 'TELEPORTING_OUT':
      return {
        reveal: smooth(0.38, 0.95, p),
        aura: I * (p < 0.45 ? 0.55 + p : Math.max(0, 1 - (p - 0.45) * 1.8)),
        flash: 0.9 * I * bump(p, 0.42, 0.14),
        distortion: 0.018 * I * bump(p, 0.4, 0.22),
        lightning: p > 0.1 && p < 0.6 ? I : 0,
        spawnRate: (p < 0.4 ? 80 : 220 * (1 - p)) * I,
        spawnMode: p < 0.4 ? 'rise' : 'burst',
      };
    case 'INVISIBLE':
      return { ...none, reveal: 1 };
    case 'TELEPORTING_IN':
      return {
        reveal: 1 - smooth(0.32, 0.88, p),
        aura: I * (p < 0.3 ? p * 2.5 : Math.max(0, 0.75 - (p - 0.3) * 1.1)),
        flash: 0.85 * I * bump(p, 0.3, 0.13),
        distortion: 0.016 * I * bump(p, 0.35, 0.2),
        lightning: p > 0.2 && p < 0.65 ? I : 0,
        spawnRate: (p < 0.35 ? 200 : 50 * (1 - p)) * I,
        spawnMode: p < 0.35 ? 'converge' : 'rise',
      };
  }
}

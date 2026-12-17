// Máquina de estados do teletransporte. Redutor puro: (estado, entrada) → estado + eventos.

import type { GestureParams } from '../shared/config';

export type Phase = 'IDLE' | 'DETECTING' | 'ACTIVATING' | 'TELEPORTING_OUT' | 'INVISIBLE' | 'TELEPORTING_IN';
export type Target = 'out' | 'in';

export interface TeleportState {
  phase: Phase;
  /** para onde vai a transição em DETECTING/ACTIVATING */
  target: Target;
  enteredAt: number;
  /** quadros consecutivos (com tolerância) em que o gesto foi visto */
  count: number;
  misses: number;
  /** o gesto só dispara de novo depois de ser solto (releaseFrames sem gesto) */
  armed: boolean;
  releaseCount: number;
  cooldownUntil: number;
}

export type TeleportEvent =
  | { type: 'phase'; from: Phase; to: Phase }
  | { type: 'blocked'; reason: 'no-plate' };

export interface StepInput {
  now: number;
  /** resultado da detecção neste passo; undefined = passo apenas de tempo */
  gesture?: boolean;
  command?: 'disappear' | 'appear';
  /** existe cenário vazio válido para ocultar o usuário? */
  canHide: boolean;
}

export function initialState(now = 0): TeleportState {
  return {
    phase: 'IDLE',
    target: 'out',
    enteredAt: now,
    count: 0,
    misses: 0,
    armed: true,
    releaseCount: 0,
    cooldownUntil: 0,
  };
}

/** Usuário está oculto (total ou parcialmente) para os demais participantes? */
export function isHiddenBase(s: TeleportState): boolean {
  return s.phase === 'INVISIBLE' || ((s.phase === 'DETECTING' || s.phase === 'ACTIVATING') && s.target === 'in');
}

/** Progresso 0..1 da fase temporizada atual. */
export function phaseProgress(s: TeleportState, now: number, p: GestureParams): number {
  const d =
    s.phase === 'ACTIVATING'
      ? p.activationMs
      : s.phase === 'TELEPORTING_OUT'
        ? p.teleportOutMs
        : s.phase === 'TELEPORTING_IN'
          ? p.teleportInMs
          : 0;
  if (d <= 0) return 1;
  return Math.min(1, Math.max(0, (now - s.enteredAt) / d));
}

export function step(
  prev: TeleportState,
  input: StepInput,
  p: GestureParams,
): { state: TeleportState; events: TeleportEvent[] } {
  const s: TeleportState = { ...prev };
  const events: TeleportEvent[] = [];
  const go = (to: Phase, target: Target = s.target) => {
    if (to !== s.phase) events.push({ type: 'phase', from: s.phase, to });
    s.phase = to;
    s.target = target;
    s.enteredAt = input.now;
    s.count = 0;
    s.misses = 0;
  };
  const finishTransition = (to: Phase) => {
    go(to);
    s.armed = false;
    s.releaseCount = 0;
    s.cooldownUntil = input.now + p.cooldownMs;
  };

  // rearme: o gesto precisa ser solto por alguns quadros
  if (input.gesture === false) {
    s.releaseCount += 1;
    if (!s.armed && s.releaseCount >= p.releaseFrames) s.armed = true;
  } else if (input.gesture === true) {
    s.releaseCount = 0;
  }
  const ready = s.armed && input.now >= s.cooldownUntil;

  // comandos manuais têm prioridade e independem do gesto
  if (input.command === 'disappear') {
    if (s.phase === 'IDLE' || (s.phase === 'DETECTING' && s.target === 'out') || (s.phase === 'ACTIVATING' && s.target === 'out')) {
      if (input.canHide) go('TELEPORTING_OUT', 'out');
      else events.push({ type: 'blocked', reason: 'no-plate' });
    }
    return { state: s, events };
  }
  if (input.command === 'appear') {
    if (s.phase === 'INVISIBLE' || ((s.phase === 'DETECTING' || s.phase === 'ACTIVATING') && s.target === 'in')) {
      go('TELEPORTING_IN', 'in');
    }
    return { state: s, events };
  }

  switch (s.phase) {
    case 'IDLE':
      if (input.gesture === true && ready) {
        go('DETECTING', 'out');
        s.count = 1;
      }
      break;

    case 'INVISIBLE':
      if (!input.canHide) {
        go('TELEPORTING_IN', 'in'); // cenário foi removido: reaparece com segurança
      } else if (input.gesture === true && ready) {
        go('DETECTING', 'in');
        s.count = 1;
      }
      break;

    case 'DETECTING': {
      const back: Phase = s.target === 'out' ? 'IDLE' : 'INVISIBLE';
      if (input.gesture === true) {
        s.count += 1;
        s.misses = 0;
        if (s.count >= p.confirmFrames) {
          if (s.target === 'out' && !input.canHide) {
            events.push({ type: 'blocked', reason: 'no-plate' });
            go('IDLE');
            s.armed = false;
            s.releaseCount = 0;
          } else {
            go('ACTIVATING');
          }
        }
      } else if (input.gesture === false) {
        s.misses += 1;
        if (s.misses > p.missTolerance) go(back);
      }
      break;
    }

    case 'ACTIVATING':
      if (input.now - s.enteredAt >= p.activationMs) {
        if (s.target === 'out' && !input.canHide) {
          events.push({ type: 'blocked', reason: 'no-plate' });
          finishTransition('IDLE');
        } else {
          go(s.target === 'out' ? 'TELEPORTING_OUT' : 'TELEPORTING_IN');
        }
      }
      break;

    case 'TELEPORTING_OUT':
      if (input.now - s.enteredAt >= p.teleportOutMs) finishTransition('INVISIBLE');
      break;

    case 'TELEPORTING_IN':
      if (input.now - s.enteredAt >= p.teleportInMs) finishTransition('IDLE');
      break;
  }
  return { state: s, events };
}

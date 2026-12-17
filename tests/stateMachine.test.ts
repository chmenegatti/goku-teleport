import { initialState, isHiddenBase, phaseProgress, step, type StepInput, type TeleportState } from '../src/core/stateMachine';
import { DEFAULT_GESTURE, type GestureParams } from '../src/shared/config';

const P: GestureParams = { ...DEFAULT_GESTURE, confirmFrames: 3, missTolerance: 1, releaseFrames: 2, cooldownMs: 1000, activationMs: 300, teleportOutMs: 1000, teleportInMs: 800 };

/** Executa uma sequência de entradas e devolve o estado final + fases visitadas. */
function run(s: TeleportState, inputs: Partial<StepInput>[], canHide = true) {
  const phases: string[] = [];
  const events: string[] = [];
  for (const i of inputs) {
    const r = step(s, { now: 0, canHide, ...i }, P);
    s = r.state;
    phases.push(s.phase);
    r.events.forEach((e) => events.push(e.type === 'phase' ? `${e.from}>${e.to}` : `blocked:${e.reason}`));
  }
  return { s, phases, events };
}

const g = (now: number, gesture: boolean | undefined) => ({ now, gesture });

describe('máquina de estados', () => {
  it('ciclo completo: gesto → some → gesto → volta', () => {
    let t = 0;
    let { s, events } = run(initialState(), [g(t += 33, true), g(t += 33, true), g(t += 33, true)]);
    expect(s.phase).toBe('ACTIVATING');
    ({ s } = run(s, [g(t += 310, undefined)]));
    expect(s.phase).toBe('TELEPORTING_OUT');
    expect(phaseProgress(s, t + 500, P)).toBeCloseTo(0.5, 1);
    ({ s } = run(s, [g(t += 1000, undefined)]));
    expect(s.phase).toBe('INVISIBLE');
    expect(isHiddenBase(s)).toBe(true);
    // gesto ainda segurado: não dispara (precisa soltar e respeitar cooldown)
    ({ s } = run(s, [g(t += 1100, true), g(t += 33, true)]));
    expect(s.phase).toBe('INVISIBLE');
    // solta por releaseFrames, depois repete
    ({ s } = run(s, [g(t += 33, false), g(t += 33, false), g(t += 33, true), g(t += 33, true), g(t += 33, true)]));
    expect(s.phase).toBe('ACTIVATING');
    expect(s.target).toBe('in');
    expect(isHiddenBase(s)).toBe(true); // continua oculto enquanto carrega
    ({ s } = run(s, [g(t += 310, undefined)]));
    expect(s.phase).toBe('TELEPORTING_IN');
    ({ s, events } = run(s, [g(t += 800, undefined)]));
    expect(s.phase).toBe('IDLE');
    expect(events).toEqual(['TELEPORTING_IN>IDLE']);
  });

  it('debounce: exige confirmFrames consecutivos', () => {
    const { s } = run(initialState(), [g(1, true), g(2, true)]);
    expect(s.phase).toBe('DETECTING');
  });

  it('perdas além da tolerância voltam para IDLE', () => {
    const { s, phases } = run(initialState(), [g(1, true), g(2, false), g(3, false)]);
    expect(phases).toEqual(['DETECTING', 'DETECTING', 'IDLE']);
    expect(s.phase).toBe('IDLE');
  });

  it('uma perda dentro da tolerância não interrompe', () => {
    const { s } = run(initialState(), [g(1, true), g(2, false), g(3, true), g(4, true)]);
    expect(s.phase).toBe('ACTIVATING');
  });

  it('passos só de tempo não contam como detecção', () => {
    const { s } = run(initialState(), [g(1, true), g(2, undefined), g(3, undefined), g(4, undefined)]);
    expect(s.phase).toBe('DETECTING');
    expect(s.count).toBe(1);
  });

  it('cooldown impede nova ativação logo após reaparecer', () => {
    let t = 0;
    let { s } = run(initialState(), [{ now: (t += 10), command: 'disappear' }]);
    ({ s } = run(s, [g((t += 1000), undefined), { now: (t += 10), command: 'appear' }, g((t += 800), undefined)]));
    expect(s.phase).toBe('IDLE');
    // soltou o gesto, mas ainda dentro do cooldown
    ({ s } = run(s, [g((t += 10), false), g((t += 10), false), g((t += 10), true)]));
    expect(s.phase).toBe('IDLE');
    ({ s } = run(s, [g((t += 1000), true)]));
    expect(s.phase).toBe('DETECTING');
  });

  it('sem cenário vazio: gesto é bloqueado e avisa', () => {
    const { s, events } = run(initialState(), [g(1, true), g(2, true), g(3, true)], false);
    expect(s.phase).toBe('IDLE');
    expect(events).toContain('blocked:no-plate');
    expect(s.armed).toBe(false); // não fica disparando aviso em loop
  });

  it('sem cenário vazio: comando manual também é bloqueado', () => {
    const { s, events } = run(initialState(), [{ now: 1, command: 'disappear' }], false);
    expect(s.phase).toBe('IDLE');
    expect(events).toEqual(['blocked:no-plate']);
  });

  it('comandos manuais funcionam sem gesto', () => {
    let { s } = run(initialState(), [{ now: 1, command: 'disappear' }]);
    expect(s.phase).toBe('TELEPORTING_OUT');
    ({ s } = run(s, [g(1001, undefined)]));
    expect(s.phase).toBe('INVISIBLE');
    ({ s } = run(s, [{ now: 1002, command: 'appear' }]));
    expect(s.phase).toBe('TELEPORTING_IN');
  });

  it('comandos durante animação são ignorados', () => {
    let { s } = run(initialState(), [{ now: 1, command: 'disappear' }]);
    ({ s } = run(s, [{ now: 2, command: 'appear' }, { now: 3, command: 'disappear' }]));
    expect(s.phase).toBe('TELEPORTING_OUT');
  });

  it('comando reaparecer interrompe detecção em andamento quando invisível', () => {
    let { s } = run(initialState(), [{ now: 1, command: 'disappear' }, g(1001, undefined)]);
    s = { ...s, armed: true, cooldownUntil: 0 };
    ({ s } = run(s, [g(2000, true)]));
    expect(s.phase).toBe('DETECTING');
    ({ s } = run(s, [{ now: 2001, command: 'appear' }]));
    expect(s.phase).toBe('TELEPORTING_IN');
  });

  it('cenário removido enquanto invisível força reaparecer', () => {
    let { s } = run(initialState(), [{ now: 1, command: 'disappear' }, g(1001, undefined)]);
    expect(s.phase).toBe('INVISIBLE');
    ({ s } = run(s, [g(1100, undefined)], false));
    expect(s.phase).toBe('TELEPORTING_IN');
  });

  it('progresso é limitado a 0..1', () => {
    const s = { ...initialState(), phase: 'TELEPORTING_OUT' as const, enteredAt: 100 };
    expect(phaseProgress(s, 0, P)).toBe(0);
    expect(phaseProgress(s, 99999, P)).toBe(1);
  });
});

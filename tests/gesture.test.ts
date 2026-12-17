import { checkHand, detectGesture } from '../src/core/gesture';
import { DEFAULT_SETTINGS, effectiveGestureParams } from '../src/shared/config';
import { makeFace, makeHand, tipOf } from './fixtures';

const P = effectiveGestureParams(DEFAULT_SETTINGS);
const goku = makeHand();
const faceAtTip = makeFace(tipOf(goku));

describe('reconhecimento do gesto', () => {
  it('reconhece indicador+médio juntos, para cima, na testa', () => {
    const c = checkHand(goku, faceAtTip, P, 1);
    expect(c).toMatchObject({
      ok: true,
      indexExtended: true,
      middleExtended: true,
      ringFolded: true,
      pinkyFolded: true,
      fingersTogether: true,
      pointingUp: true,
      onForehead: true,
    });
  });

  it('funciona com proporção 16:9 (landmarks normalizados por eixo)', () => {
    const aspect = 16 / 9;
    const toNorm = (p: { x: number; y: number }) => ({ x: p.x / aspect, y: p.y });
    expect(checkHand(goku.map(toNorm), faceAtTip.map(toNorm), P, aspect).ok).toBe(true);
  });

  it('tolera leve inclinação da mão', () => {
    const h = makeHand({ rotateDeg: 25 });
    expect(checkHand(h, makeFace(tipOf(h)), P, 1).ok).toBe(true);
  });

  it('é invariante à escala (mão maior/mais perto)', () => {
    const h = makeHand({ scale: 1.6, wrist: { x: 0.5, y: 0.7 } });
    expect(checkHand(h, makeFace(tipOf(h), 0.06 * 1.6), P, 1).ok).toBe(true);
  });

  it('detecta entre várias mãos', () => {
    const other = makeHand({ wrist: { x: 0.2, y: 0.9 }, ring: 'up', pinky: 'up' });
    expect(detectGesture([other, goku], faceAtTip, P, 1).ok).toBe(true);
  });
});

describe('falsos positivos', () => {
  it('mão aberta perto do rosto não ativa', () => {
    const h = makeHand({ ring: 'up', pinky: 'up' });
    const c = checkHand(h, makeFace(tipOf(h)), P, 1);
    expect(c.ok).toBe(false);
    expect(c.onForehead).toBe(true); // está na testa, mas o formato da mão é outro
  });

  it('punho fechado na testa não ativa', () => {
    const h = makeHand({ index: 'fold', middle: 'fold' });
    expect(checkHand(h, makeFace(tipOf(h)), P, 1).ok).toBe(false);
  });

  it('só o indicador (apontando) não ativa', () => {
    const h = makeHand({ middle: 'fold' });
    expect(checkHand(h, makeFace(tipOf(h)), P, 1).ok).toBe(false);
  });

  it('sinal de "V" (dedos afastados) não ativa', () => {
    const h = makeHand({ spread: 0.05 });
    const c = checkHand(h, makeFace(tipOf(h)), P, 1);
    expect(c.fingersTogether).toBe(false);
    expect(c.ok).toBe(false);
  });

  it('dedos apontando para o lado não ativam', () => {
    const h = makeHand({ index: 'side', middle: 'side' });
    expect(checkHand(h, makeFace(tipOf(h)), P, 1).ok).toBe(false);
  });

  it('mão de cabeça para baixo não ativa', () => {
    const h = makeHand({ rotateDeg: 180 });
    const c = checkHand(h, makeFace(tipOf(h)), P, 1);
    expect(c.pointingUp).toBe(false);
    expect(c.ok).toBe(false);
  });

  it('gesto correto na boca/queixo (abaixo das sobrancelhas) não ativa', () => {
    const t = tipOf(goku);
    const face = makeFace({ x: t.x, y: t.y - 0.12 }); // testa bem acima das pontas
    const c = checkHand(goku, face, P, 1);
    expect(c.onForehead).toBe(false);
    expect(c.ok).toBe(false);
  });

  it('gesto correto longe do rosto não ativa', () => {
    const face = makeFace({ x: 0.15, y: 0.3 });
    expect(checkHand(goku, face, P, 1).ok).toBe(false);
  });

  it('sem rosto detectado não ativa', () => {
    expect(checkHand(goku, null, P, 1).ok).toBe(false);
  });

  it('landmarks incompletos não ativam', () => {
    expect(checkHand(goku.slice(0, 10), faceAtTip, P, 1).ok).toBe(false);
    expect(detectGesture([], faceAtTip, P, 1).ok).toBe(false);
  });
});

describe('sensibilidade', () => {
  it('sensibilidade baixa rejeita pose que a alta aceita', () => {
    const h = makeHand({ rotateDeg: 50 });
    const face = makeFace(tipOf(h));
    const strict = effectiveGestureParams({ ...DEFAULT_SETTINGS, gestureSensitivity: 0 });
    const loose = effectiveGestureParams({ ...DEFAULT_SETTINGS, gestureSensitivity: 1 });
    expect(checkHand(h, face, strict, 1).ok).toBe(false);
    expect(checkHand(h, face, loose, 1).ok).toBe(true);
  });

  it('sensibilidade alta exige menos quadros de confirmação', () => {
    const strict = effectiveGestureParams({ ...DEFAULT_SETTINGS, gestureSensitivity: 0 });
    const loose = effectiveGestureParams({ ...DEFAULT_SETTINGS, gestureSensitivity: 1 });
    expect(loose.confirmFrames).toBeLessThan(strict.confirmFrames);
  });
});

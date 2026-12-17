import { isGlogNoise } from '../src/engine/quietLogs';

describe('filtro de log do MediaPipe', () => {
  it('rebaixa info/aviso glog', () => {
    expect(isGlogNoise(['W1217 17:53:33.159000 2119184 gl_context.cc:1136] OpenGL error checking is disabled'])).toBe(true);
    expect(isGlogNoise(['I1217 17:53:33.159000 1 x.cc:1] info'])).toBe(true);
  });
  it('mantém erros reais e mensagens comuns', () => {
    expect(isGlogNoise(['E1217 17:53:33.159000 1 x.cc:1] falhou'])).toBe(false);
    expect(isGlogNoise(['Falha ao criar segmentador'])).toBe(false);
    expect(isGlogNoise([new Error('x')])).toBe(false);
  });
});

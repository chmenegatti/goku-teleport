import { decorateTrack, installHook, isWrapped, wrapStream, type HookDeps } from '../src/page/hook';

// ── fakes mínimos de MediaStream/MediaStreamTrack ────────────────
class FakeTrack extends EventTarget {
  readyState: 'live' | 'ended' = 'live';
  private _enabled = true;
  applied: unknown[] = [];
  constructor(
    public kind: 'audio' | 'video',
    public label = `${kind}-device`,
    public id = Math.random().toString(36).slice(2),
  ) {
    super();
  }
  get enabled() {
    return this._enabled;
  }
  set enabled(v: boolean) {
    this._enabled = v;
  }
  stop() {
    this.readyState = 'ended';
  }
  getSettings() {
    return { deviceId: 'cam-1', width: 1280, height: 720, frameRate: 30 };
  }
  getCapabilities() {
    return { width: { max: 1920 } };
  }
  getConstraints() {
    return { width: 1280 };
  }
  applyConstraints(c: unknown) {
    this.applied.push(c);
    return Promise.resolve();
  }
}
class FakeStream {
  constructor(private tracks: FakeTrack[]) {}
  getTracks() {
    return [...this.tracks];
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === 'video');
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === 'audio');
  }
}
const asTrack = (t: FakeTrack) => t as unknown as MediaStreamTrack;

function setup(opts: Partial<HookDeps> & { failWrap?: boolean } = {}) {
  const audio = new FakeTrack('audio');
  const video = new FakeTrack('video');
  const calls: unknown[] = [];
  const proto = {
    getUserMedia: async (c?: MediaStreamConstraints) => {
      calls.push(c);
      const t: FakeTrack[] = [];
      if (c?.audio) t.push(audio);
      if (c?.video) t.push(video);
      return new FakeStream(t) as unknown as MediaStream;
    },
  };
  const original = proto.getUserMedia;
  const errors: string[] = [];
  const outputs: FakeTrack[] = [];
  const deps: HookDeps = {
    shouldIntercept: () => true,
    wrapVideo: (src) => {
      if (opts.failWrap) throw new Error('pipeline quebrou');
      const out = new FakeTrack('video', '');
      outputs.push(out);
      return { track: decorateTrack(asTrack(out), src, { onStop: () => {}, size: () => ({ width: 1280, height: 720 }) }) };
    },
    onError: (w) => errors.push(w),
    MediaStreamCtor: FakeStream as unknown as typeof MediaStream,
    ...opts,
  };
  const uninstall = installHook(deps, proto);
  return { proto, original, audio, video, calls, errors, outputs, uninstall };
}

describe('substituição da trilha de vídeo', () => {
  it('troca o vídeo e mantém o MESMO objeto de áudio (áudio preservado)', async () => {
    const { proto, audio, video, outputs } = setup();
    const s = await proto.getUserMedia({ audio: true, video: true });
    const tracks = s.getTracks() as unknown as FakeTrack[];
    expect(tracks).toHaveLength(2);
    expect(tracks[0]).toBe(audio); // identidade: nenhuma cópia/processamento do áudio
    expect(tracks[1]).not.toBe(video);
    expect(tracks[1]).toBe(outputs[0]);
    expect(isWrapped(asTrack(tracks[1]))).toBe(true);
    expect(audio.readyState).toBe('live');
  });

  it('não toca em pedidos só de áudio', async () => {
    const { proto, outputs } = setup();
    const s = await proto.getUserMedia({ audio: true });
    expect(outputs).toHaveLength(0);
    expect((s.getTracks() as unknown as FakeTrack[])[0].kind).toBe('audio');
  });

  it('repassa as constraints originais ao navegador', async () => {
    const { proto, calls } = setup();
    const c = { video: { width: 1280, height: 720, deviceId: 'abc' }, audio: false };
    await proto.getUserMedia(c);
    expect(calls[0]).toBe(c);
  });

  it('extensão desativada: devolve o stream original intacto', async () => {
    const { proto, video, outputs } = setup({ shouldIntercept: () => false });
    const s = await proto.getUserMedia({ video: true });
    expect((s.getTracks() as unknown as FakeTrack[])[0]).toBe(video);
    expect(outputs).toHaveLength(0);
  });

  it('não reprocessa trilha já processada (evita loop de captura)', () => {
    const out = new FakeTrack('video');
    const deps = { shouldIntercept: () => true, wrapVideo: () => ({ track: asTrack(out) }), onError: () => {}, MediaStreamCtor: FakeStream as unknown as typeof MediaStream };
    const s1 = wrapStream(new FakeStream([new FakeTrack('video')]) as unknown as MediaStream, deps);
    const s2 = wrapStream(s1, deps);
    expect(s2).toBe(s1);
  });

  it('desinstalar restaura a função original', () => {
    const { proto, original, uninstall } = setup();
    expect(proto.getUserMedia).not.toBe(original);
    uninstall();
    expect(proto.getUserMedia).toBe(original);
  });
});

describe('recuperação de erros', () => {
  it('se o pipeline falhar, o Meet recebe a câmera original e o áudio', async () => {
    const { proto, audio, video, errors } = setup({ failWrap: true });
    const s = await proto.getUserMedia({ audio: true, video: true });
    const tracks = s.getTracks() as unknown as FakeTrack[];
    expect(tracks).toEqual([audio, video]);
    expect(errors).toEqual(['wrapStream']);
  });

  it('se shouldIntercept lançar, não intercepta e não quebra', async () => {
    const { proto, video, errors } = setup({
      shouldIntercept: () => {
        throw new Error('x');
      },
    });
    const s = await proto.getUserMedia({ video: true });
    expect((s.getTracks() as unknown as FakeTrack[])[0]).toBe(video);
    expect(errors).toEqual(['shouldIntercept']);
  });

  it('erro do próprio getUserMedia (permissão negada) é propagado ao Meet sem alteração', async () => {
    const err = new DOMException('Permission denied', 'NotAllowedError');
    const proto = { getUserMedia: async (_c?: MediaStreamConstraints): Promise<MediaStream> => Promise.reject(err) };
    installHook({ shouldIntercept: () => true, wrapVideo: () => ({ track: asTrack(new FakeTrack('video')) }), onError: () => {} }, proto);
    await expect(proto.getUserMedia({ video: true } as MediaStreamConstraints)).rejects.toBe(err);
  });
});

describe('trilha processada se comporta como a câmera', () => {
  function decorated() {
    const src = new FakeTrack('video', 'HD Webcam');
    const out = new FakeTrack('video', '');
    let stopped = 0;
    decorateTrack(asTrack(out), asTrack(src), { onStop: () => stopped++, size: () => ({ width: 640, height: 360 }) });
    return { src, out, stopped: () => stopped };
  }

  it('label, settings e capabilities vêm da câmera; tamanho da saída', () => {
    const { out } = decorated();
    expect(out.label).toBe('HD Webcam');
    expect(out.getSettings()).toMatchObject({ deviceId: 'cam-1', width: 640, height: 360, frameRate: 30 });
    expect(out.getCapabilities()).toEqual({ width: { max: 1920 } });
  });

  it('applyConstraints é encaminhado à câmera', async () => {
    const { src, out } = decorated();
    await out.applyConstraints({ width: 640 } as never);
    expect(src.applied).toEqual([{ width: 640 }]);
  });

  it('stop() desliga a câmera real e o pipeline, uma única vez', () => {
    const { src, out, stopped } = decorated();
    out.stop();
    out.stop();
    expect(src.readyState).toBe('ended');
    expect(out.readyState).toBe('ended');
    expect(stopped()).toBe(1);
  });

  it('desligar o vídeo (enabled=false) propaga para a câmera', () => {
    const { src, out } = decorated();
    out.enabled = false;
    expect(src.enabled).toBe(false);
    expect(out.enabled).toBe(false);
  });

  it('câmera encerrada pelo sistema encerra a trilha processada e emite ended', () => {
    const { src, out, stopped } = decorated();
    let ended = 0;
    out.addEventListener('ended', () => ended++);
    src.dispatchEvent(new Event('ended'));
    expect(out.readyState).toBe('ended');
    expect(ended).toBe(1);
    expect(stopped()).toBe(1);
  });
});

// Interceptação de getUserMedia. Instalada no mundo MAIN em document_start,
// antes de qualquer script do Meet. Só a trilha de VÍDEO é trocada; as trilhas
// de áudio voltam intactas (os mesmos objetos MediaStreamTrack).

export interface WrappedVideo {
  /** trilha entregue ao Meet */
  track: MediaStreamTrack;
}

export interface HookDeps {
  /** devolve false para não interceptar (ex.: extensão desativada) */
  shouldIntercept: () => boolean;
  /** cria o pipeline de processamento para uma trilha de câmera */
  wrapVideo: (source: MediaStreamTrack) => WrappedVideo;
  onError: (where: string, e: unknown) => void;
  /** construtor de MediaStream (injetável para testes) */
  MediaStreamCtor?: typeof MediaStream;
}

const WRAPPED = new WeakSet<MediaStreamTrack>();

export function isWrapped(t: MediaStreamTrack): boolean {
  return WRAPPED.has(t);
}

function wantsVideo(c: MediaStreamConstraints | undefined): boolean {
  return !!c && !!c.video;
}

/** Troca as trilhas de vídeo de um stream, preservando ordem e trilhas de áudio. */
export function wrapStream(stream: MediaStream, deps: HookDeps): MediaStream {
  const tracks = stream.getTracks();
  if (!tracks.some((t) => t.kind === 'video' && !WRAPPED.has(t))) return stream;
  const out: MediaStreamTrack[] = [];
  const created: MediaStreamTrack[] = [];
  try {
    for (const t of tracks) {
      if (t.kind === 'video' && !WRAPPED.has(t)) {
        const w = deps.wrapVideo(t);
        WRAPPED.add(w.track);
        created.push(w.track);
        out.push(w.track);
      } else {
        out.push(t); // áudio: o mesmo objeto, sem cópia nem processamento
      }
    }
  } catch (e) {
    // falhou no meio: desfaz o que criou e devolve o stream original
    created.forEach((t) => {
      try {
        t.stop();
      } catch {
        /* ignora */
      }
    });
    throw e;
  }
  const Ctor = deps.MediaStreamCtor ?? MediaStream;
  return new Ctor(out);
}

/**
 * Instala o hook em MediaDevices.prototype.getUserMedia. Retorna uma função que
 * desfaz a instalação (usada nos testes).
 */
export function installHook(
  deps: HookDeps,
  proto: { getUserMedia: (c?: MediaStreamConstraints) => Promise<MediaStream> } = (
    globalThis as unknown as { MediaDevices: { prototype: MediaDevices } }
  ).MediaDevices.prototype,
): () => void {
  const original = proto.getUserMedia;
  if (typeof original !== 'function') throw new Error('getUserMedia indisponível');

  const patched = async function (this: MediaDevices, constraints?: MediaStreamConstraints): Promise<MediaStream> {
    const stream = await original.call(this, constraints);
    if (!wantsVideo(constraints)) return stream;
    let intercept = false;
    try {
      intercept = deps.shouldIntercept();
    } catch (e) {
      deps.onError('shouldIntercept', e);
    }
    if (!intercept) return stream;
    try {
      return wrapStream(stream, deps);
    } catch (e) {
      // recuperação: o Meet recebe a câmera original e segue funcionando
      deps.onError('wrapStream', e);
      return stream;
    }
  };
  // mantém nome/arity para scripts que inspecionam a função
  Object.defineProperty(patched, 'name', { value: 'getUserMedia' });
  Object.defineProperty(patched, 'length', { value: original.length });
  proto.getUserMedia = patched;
  return () => {
    proto.getUserMedia = original;
  };
}

/**
 * Faz a trilha processada se comportar como a câmera para o Meet: label,
 * getSettings/getCapabilities/applyConstraints encaminhados à fonte, e
 * stop()/enabled propagados.
 */
export function decorateTrack(
  out: MediaStreamTrack,
  source: MediaStreamTrack,
  hooks: { onStop: () => void; size: () => { width: number; height: number } },
): MediaStreamTrack {
  const def = (name: string, desc: PropertyDescriptor) => {
    try {
      Object.defineProperty(out, name, { configurable: true, ...desc });
    } catch {
      /* propriedade não configurável: segue sem ela */
    }
  };
  const nativeStop = out.stop.bind(out);
  let stopped = false;
  def('label', { get: () => source.label });
  def('stop', {
    value: () => {
      if (stopped) return;
      stopped = true;
      try {
        nativeStop();
      } finally {
        try {
          source.stop();
        } finally {
          hooks.onStop();
        }
      }
    },
  });
  const enabledDesc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(out), 'enabled');
  if (enabledDesc?.get && enabledDesc.set) {
    def('enabled', {
      get: () => enabledDesc.get!.call(out),
      set: (v: boolean) => {
        enabledDesc.set!.call(out, v);
        source.enabled = v;
      },
    });
  }
  def('getSettings', {
    value: () => {
      const s = source.getSettings ? source.getSettings() : {};
      const { width, height } = hooks.size();
      return { ...s, ...(width && height ? { width, height, aspectRatio: width / height } : {}) };
    },
  });
  if (typeof source.getCapabilities === 'function') def('getCapabilities', { value: () => source.getCapabilities() });
  def('getConstraints', { value: () => source.getConstraints() });
  def('applyConstraints', { value: (c?: MediaTrackConstraints) => source.applyConstraints(c) });
  // câmera desconectada/encerrada pelo sistema → encerra a trilha processada também
  source.addEventListener('ended', () => {
    if (!stopped) {
      stopped = true;
      try {
        nativeStop();
      } finally {
        hooks.onStop();
      }
      out.dispatchEvent(new Event('ended'));
    }
  });
  return out;
}

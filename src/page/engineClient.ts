// Cliente do motor de inferência (iframe da extensão), visto da página.

import {
  ENGINE_FRAME_ID,
  ENGINE_HELLO,
  type EngineStatus,
  type FromEngine,
  type InferRequest,
  type InferResult,
} from '../shared/protocol';

type Pending = { resolve: (r: InferResult) => void; reject: (e: Error) => void; sentAt: number };

export class EngineClient {
  status: EngineStatus = 'loading';
  delegate: 'GPU' | 'CPU' | undefined;
  error: string | undefined;
  private port: MessagePort | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private timeouts = 0;

  constructor(
    private readonly onChange: () => void,
    private readonly requestReload: () => void,
    private readonly win: Window = window,
  ) {
    win.addEventListener('message', (ev) => this.onWindowMessage(ev));
    setInterval(() => this.watchdog(), 1000);
  }

  private frame(): HTMLIFrameElement | null {
    return this.win.document.getElementById(ENGINE_FRAME_ID) as HTMLIFrameElement | null;
  }

  private onWindowMessage(ev: MessageEvent): void {
    if (ev.data?.type !== ENGINE_HELLO || !ev.ports?.[0]) return;
    // só aceita a apresentação vinda do nosso iframe, com origem de extensão
    const f = this.frame();
    if (!f || ev.source !== f.contentWindow || !String(ev.origin).startsWith('chrome-extension://')) return;
    this.attach(ev.ports[0]);
  }

  private attach(port: MessagePort): void {
    this.port?.close();
    this.failAll('motor reconectado');
    this.port = port;
    this.status = 'loading';
    this.error = undefined;
    this.timeouts = 0;
    port.onmessage = (ev: MessageEvent<FromEngine>) => this.onPortMessage(ev.data);
    this.onChange();
  }

  /** Pede ao iframe uma nova apresentação (ex.: script da página carregou depois do iframe). */
  requestHello(): void {
    const f = this.frame();
    try {
      const origin = f?.src ? new URL(f.src).origin : '*';
      f?.contentWindow?.postMessage({ type: ENGINE_HELLO + '?' }, origin);
    } catch {
      /* iframe ainda não existe */
    }
  }

  private onPortMessage(m: FromEngine): void {
    switch (m.type) {
      case 'ready':
        this.status = 'ready';
        this.delegate = m.delegate;
        this.error = undefined;
        this.onChange();
        break;
      case 'error':
        this.status = 'error';
        this.error = m.error;
        this.onChange();
        break;
      case 'result': {
        const p = this.pending.get(m.id);
        if (p) {
          this.pending.delete(m.id);
          this.timeouts = 0;
          p.resolve(m);
        }
        break;
      }
    }
  }

  get ready(): boolean {
    return this.status === 'ready' && this.port !== null;
  }

  get busy(): boolean {
    return this.pending.size > 0;
  }

  infer(bitmap: ImageBitmap, opts: Omit<InferRequest, 'type' | 'id' | 'bitmap'>): Promise<InferResult> {
    if (!this.port) {
      bitmap.close();
      return Promise.reject(new Error('motor não conectado'));
    }
    const id = this.nextId++;
    const req: InferRequest = { type: 'infer', id, bitmap, ...opts };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, sentAt: performance.now() });
      this.port!.postMessage(req, [bitmap]);
    });
  }

  private failAll(reason: string): void {
    for (const [, p] of this.pending) p.reject(new Error(reason));
    this.pending.clear();
  }

  private watchdog(): void {
    if (!this.port) {
      this.requestHello();
      return;
    }
    const now = performance.now();
    let expired = false;
    for (const [id, p] of this.pending) {
      if (now - p.sentAt > 4000) {
        this.pending.delete(id);
        p.reject(new Error('motor não respondeu'));
        expired = true;
      }
    }
    if (expired && ++this.timeouts >= 2) {
      // motor travado: recria o iframe
      this.status = 'error';
      this.error = 'Motor não respondeu; recarregando.';
      this.port.close();
      this.port = null;
      this.timeouts = 0;
      this.onChange();
      this.requestReload();
    }
  }
}

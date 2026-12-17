// Pipeline de vídeo de uma trilha de câmera.
//
// Modo principal ("generator"): MediaStreamTrackProcessor lê VideoFrames da
// câmera e MediaStreamTrackGenerator produz a trilha de saída. É guiado pelos
// quadros da câmera (não por requestAnimationFrame), então continua rodando
// com a aba em segundo plano — essencial numa reunião.
//
// Fallback ("canvas"): <video> + canvas.captureStream(). Usado se as APIs de
// insertable streams não existirem.
//
// Em qualquer erro de processamento o quadro original é repassado, para que a
// transmissão nunca congele.

import { decorateTrack, type WrappedVideo } from './hook';

export interface FrameProcessor {
  /**
   * Processa um quadro. Retorna um VideoFrame novo (o original será fechado
   * pelo pipeline), ou `null` para repassar o original sem cópia.
   */
  process(frame: VideoFrame, pipeline: VideoPipeline): VideoFrame | null;
  pipelineStarted(p: VideoPipeline): void;
  pipelineStopped(p: VideoPipeline): void;
  pipelineError(p: VideoPipeline, e: unknown, fatal: boolean): void;
}

type Mode = 'generator' | 'canvas';

declare global {
  // APIs do Chrome ainda sem tipos no lib.dom
  // eslint-disable-next-line no-var
  var MediaStreamTrackProcessor: { new (init: { track: MediaStreamTrack; maxBufferSize?: number }): { readable: ReadableStream<VideoFrame> } } | undefined;
  // eslint-disable-next-line no-var
  var MediaStreamTrackGenerator: { new (init: { kind: 'video' }): MediaStreamTrack & { writable: WritableStream<VideoFrame> } } | undefined;
}

let seq = 0;

export class VideoPipeline implements WrappedVideo {
  readonly id = ++seq;
  readonly mode: Mode;
  readonly track: MediaStreamTrack;
  width = 0;
  height = 0;
  fps: number;
  stopped = false;
  framesOut = 0;
  lastFrameAt = 0;
  consecutiveErrors = 0;
  /** desligado após erros demais: só repassa quadros */
  bypass = false;

  private reader: ReadableStreamDefaultReader<VideoFrame> | null = null;
  private writer: WritableStreamDefaultWriter<VideoFrame> | null = null;
  private video: HTMLVideoElement | null = null;
  private canvasCtx: CanvasRenderingContext2D | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly source: MediaStreamTrack,
    private readonly proc: FrameProcessor,
  ) {
    const s = source.getSettings?.() ?? {};
    this.width = s.width ?? 0;
    this.height = s.height ?? 0;
    this.fps = s.frameRate && s.frameRate > 0 ? s.frameRate : 30;

    let track: MediaStreamTrack;
    if (typeof globalThis.MediaStreamTrackProcessor === 'function' && typeof globalThis.MediaStreamTrackGenerator === 'function') {
      const processor = new globalThis.MediaStreamTrackProcessor({ track: source, maxBufferSize: 2 });
      const gen = new globalThis.MediaStreamTrackGenerator({ kind: 'video' });
      this.reader = processor.readable.getReader();
      this.writer = gen.writable.getWriter();
      track = gen;
      this.mode = 'generator';
    } else {
      track = this.setupCanvas();
      this.mode = 'canvas';
    }
    this.track = decorateTrack(track, source, {
      onStop: () => this.stop(),
      size: () => ({ width: this.width, height: this.height }),
    });
    proc.pipelineStarted(this);
    if (this.mode === 'generator') void this.pump();
  }

  private handle(frame: VideoFrame): VideoFrame {
    this.width = frame.displayWidth;
    this.height = frame.displayHeight;
    if (this.bypass) return frame;
    try {
      const out = this.proc.process(frame, this);
      this.consecutiveErrors = 0;
      if (out) {
        frame.close();
        return out;
      }
      return frame;
    } catch (e) {
      this.consecutiveErrors++;
      const fatal = this.consecutiveErrors >= 30;
      if (fatal) this.bypass = true;
      this.proc.pipelineError(this, e, fatal);
      return frame; // repassa o original
    }
  }

  private async pump(): Promise<void> {
    const reader = this.reader!;
    const writer = this.writer!;
    try {
      for (;;) {
        const { value: frame, done } = await reader.read();
        if (done || this.stopped) {
          frame?.close();
          break;
        }
        const out = this.handle(frame);
        this.framesOut++;
        this.lastFrameAt = performance.now();
        try {
          await writer.write(out);
        } catch (e) {
          out.close?.();
          if (this.stopped) break;
          throw e;
        }
      }
    } catch (e) {
      if (!this.stopped) this.proc.pipelineError(this, e, true);
    } finally {
      try {
        await writer.close();
      } catch {
        /* já fechado */
      }
    }
  }

  private setupCanvas(): MediaStreamTrack {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = new MediaStream([this.source]);
    const canvas = document.createElement('canvas');
    canvas.width = this.width || 640;
    canvas.height = this.height || 480;
    this.canvasCtx = canvas.getContext('2d');
    this.video = video;
    const stream = canvas.captureStream(this.fps);
    void video.play().catch((e) => this.proc.pipelineError(this, e, false));
    const tick = () => {
      if (this.stopped) return;
      try {
        if (video.readyState >= 2 && video.videoWidth > 0) {
          if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
          }
          const frame = new VideoFrame(video, { timestamp: performance.now() * 1000 });
          const out = this.handle(frame);
          this.canvasCtx!.drawImage(out, 0, 0, canvas.width, canvas.height);
          out.close();
          this.framesOut++;
          this.lastFrameAt = performance.now();
        }
      } catch (e) {
        this.proc.pipelineError(this, e, false);
      }
      // setTimeout (e não rAF): rAF para em aba de fundo; abas com áudio ativo não são estranguladas
      this.timer = setTimeout(tick, 1000 / this.fps);
    };
    tick();
    return stream.getVideoTracks()[0];
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.reader?.cancel().catch(() => {});
    if (this.video) {
      this.video.srcObject = null;
      this.video = null;
    }
    this.proc.pipelineStopped(this);
  }
}

// Monitoramento de desempenho e degradação adaptativa da resolução de processamento.
// A resolução da SAÍDA nunca muda: só a da inferência e a frequência dos landmarks.

export interface PerfLevel {
  /** escala sobre o tamanho base da inferência */
  scale: number;
  /** roda mãos/rosto a cada N quadros de inferência */
  landmarkEvery: number;
}

export const PERF_LEVELS: PerfLevel[] = [
  { scale: 1, landmarkEvery: 1 },
  { scale: 0.75, landmarkEvery: 1 },
  { scale: 0.75, landmarkEvery: 2 },
  { scale: 0.5, landmarkEvery: 2 },
  { scale: 0.5, landmarkEvery: 3 },
];

export interface PerfSnapshot {
  fps: number;
  procMs: number;
  inferMs: number;
  level: number;
}

export class PerfMonitor {
  fps = 0;
  procMs = 0;
  inferMs = 0;
  level = 0;
  private lastFrameAt = -1;
  private badSince = -1;
  private goodSince = -1;

  constructor(
    private readonly opts = {
      ema: 0.9,
      degradeAfterMs: 2000,
      upgradeAfterMs: 6000,
      /** fração do intervalo entre quadros que o processamento pode consumir */
      budget: 0.6,
      minFps: 12,
    },
  ) {}

  private ema(prev: number, v: number): number {
    return prev === 0 ? v : prev * this.opts.ema + v * (1 - this.opts.ema);
  }

  /** Registra um quadro de saída. `sourceFps` = fps nominal da câmera. */
  frame(now: number, procMs: number, sourceFps: number): void {
    if (this.lastFrameAt >= 0) {
      const dt = now - this.lastFrameAt;
      if (dt > 0) this.fps = this.ema(this.fps, 1000 / dt);
    }
    this.lastFrameAt = now;
    this.procMs = this.ema(this.procMs, procMs);
    this.evaluate(now, sourceFps);
  }

  inference(ms: number): void {
    this.inferMs = this.ema(this.inferMs, ms);
  }

  private evaluate(now: number, sourceFps: number): void {
    const interval = 1000 / Math.max(1, sourceFps);
    const target = Math.max(this.opts.minFps, sourceFps * 0.8);
    const bad =
      (this.fps > 0 && this.fps < target) ||
      this.procMs > interval * this.opts.budget ||
      this.inferMs > interval * 2.5;
    if (bad) {
      this.goodSince = -1;
      if (this.badSince < 0) this.badSince = now;
      if (now - this.badSince >= this.opts.degradeAfterMs && this.level < PERF_LEVELS.length - 1) {
        this.level++;
        this.badSince = now;
      }
    } else {
      this.badSince = -1;
      if (this.goodSince < 0) this.goodSince = now;
      if (now - this.goodSince >= this.opts.upgradeAfterMs && this.level > 0) {
        this.level--;
        this.goodSince = now;
      }
    }
  }

  get current(): PerfLevel {
    return PERF_LEVELS[this.level];
  }

  snapshot(): PerfSnapshot {
    return {
      fps: Math.round(this.fps * 10) / 10,
      procMs: Math.round(this.procMs * 10) / 10,
      inferMs: Math.round(this.inferMs * 10) / 10,
      level: this.level,
    };
  }
}

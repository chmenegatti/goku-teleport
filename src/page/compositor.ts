// Composição do quadro de saída: vídeo vivo + cenário vazio na região do usuário
// (com feathering e dissolução) + efeitos. Canvases reaproveitados entre quadros.

import { dissolveMask, makeNoise, maskToRGBA, sampleEdgePoints, boundingBox } from '../core/mask';
import type { Look } from '../core/timeline';
import { Effects } from './effects';

type Ctx = OffscreenCanvasRenderingContext2D;

export interface RenderParams {
  look: Look;
  now: number;
  dt: number;
  /** ponto de foco normalizado (pontas dos dedos) para partículas convergentes */
  focus: { x: number; y: number } | null;
  featherPx: number;
  plateGain: number;
  /** 0..1 — cobre o quadro inteiro com o cenário (modo invisível sem sombra) */
  fullPlate?: number;
  /** debug/testes: trata o quadro inteiro como "pessoa" */
  fullMask?: boolean;
}

function ctx2d(c: OffscreenCanvas): Ctx {
  const g = c.getContext('2d', { alpha: true, desynchronized: true } as CanvasRenderingContext2DSettings);
  if (!g) throw new Error('Canvas 2D indisponível');
  return g as Ctx;
}

export class Compositor {
  readonly out: OffscreenCanvas;
  private ctx: Ctx;
  private layer: OffscreenCanvas;
  private lctx: Ctx;

  // máscara em resolução de inferência
  private mw = 0;
  private mh = 0;
  private mask: Uint8Array | null = null;
  private maskCanvas: OffscreenCanvas | null = null;
  private maskCtx: Ctx | null = null;
  private maskImg: ImageData | null = null;
  private dissCanvas: OffscreenCanvas | null = null;
  private dissCtx: Ctx | null = null;
  private dissImg: ImageData | null = null;
  private edgeBytes: Uint8Array | null = null;
  private edgeCanvas: OffscreenCanvas | null = null;
  private edgeCtx: Ctx | null = null;
  private edgeImg: ImageData | null = null;
  private featherCanvas: OffscreenCanvas | null = null;
  private featherCtx: Ctx | null = null;
  private noise: Float32Array | null = null;
  private edgePts = new Float32Array(160 * 2);
  private nEdge = 0;
  private center = { x: 0.5, y: 0.45 };
  private spawnCarry = 0;

  plate: ImageBitmap | null = null;
  readonly effects: Effects;

  constructor(private rand: () => number = Math.random) {
    this.out = new OffscreenCanvas(2, 2);
    this.ctx = ctx2d(this.out);
    this.layer = new OffscreenCanvas(2, 2);
    this.lctx = ctx2d(this.layer);
    this.effects = new Effects(rand);
  }

  resize(W: number, H: number): void {
    if (this.out.width !== W || this.out.height !== H) {
      this.out.width = W;
      this.out.height = H;
      this.layer.width = W;
      this.layer.height = H;
    }
  }

  get hasMask(): boolean {
    return this.mask !== null;
  }

  /** Recebe a máscara mais recente do motor (bytes 0..255, mw×mh). */
  setMask(bytes: Uint8Array, mw: number, mh: number): void {
    if (mw !== this.mw || mh !== this.mh || !this.maskCanvas) {
      this.mw = mw;
      this.mh = mh;
      this.maskCanvas = new OffscreenCanvas(mw, mh);
      this.maskCtx = ctx2d(this.maskCanvas);
      this.maskImg = new ImageData(mw, mh);
      this.dissCanvas = new OffscreenCanvas(mw, mh);
      this.dissCtx = ctx2d(this.dissCanvas);
      this.dissImg = new ImageData(mw, mh);
      this.edgeCanvas = new OffscreenCanvas(mw, mh);
      this.edgeCtx = ctx2d(this.edgeCanvas);
      this.edgeImg = new ImageData(mw, mh);
      this.edgeBytes = new Uint8Array(mw * mh);
      this.featherCanvas = new OffscreenCanvas(mw, mh);
      this.featherCtx = ctx2d(this.featherCanvas);
      this.noise = makeNoise(mw, mh, Math.max(4, Math.round(mw / 24)), this.rand);
    }
    this.mask = bytes;
    maskToRGBA(bytes, this.maskImg!.data);
    this.maskCtx!.putImageData(this.maskImg!, 0, 0);
    this.nEdge = sampleEdgePoints(bytes, mw, mh, 160, this.rand, this.edgePts);
    const bb = boundingBox(bytes, mw, mh);
    if (bb) this.center = { x: bb.x + bb.w / 2, y: bb.y + bb.h * 0.35 };
  }

  clearMask(): void {
    this.mask = null;
  }

  /** Máscara atual como bytes (para compensação de iluminação). */
  get maskBytes(): { bytes: Uint8Array; w: number; h: number } | null {
    return this.mask ? { bytes: this.mask, w: this.mw, h: this.mh } : null;
  }

  /** Há algo animando que exige composição (efeitos residuais)? */
  get busy(): boolean {
    return this.effects.alive > 0;
  }

  render(frame: CanvasImageSource, W: number, H: number, rp: RenderParams): OffscreenCanvas {
    this.resize(W, H);
    const { look } = rp;
    const ctx = this.ctx;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.drawImage(frame, 0, 0, W, H);

    const haveMask = !!this.mask && !rp.fullMask;

    // distorção: fatias horizontais deslocadas da região do usuário
    if (look.distortion > 0.001 && haveMask) this.drawDistortion(frame, W, H, look.distortion, rp.now);

    // cenário no lugar do usuário
    if (look.reveal > 0 && this.plate) {
      if (rp.fullMask) {
        ctx.globalAlpha = look.reveal;
        ctx.filter = rp.plateGain !== 1 ? `brightness(${rp.plateGain.toFixed(3)})` : 'none';
        ctx.drawImage(this.plate, 0, 0, W, H);
        ctx.filter = 'none';
        ctx.globalAlpha = 1;
      } else if (haveMask) {
        this.drawPlateReveal(W, H, look.reveal, rp);
      } else {
        // sem máscara (motor indisponível): cobre tudo com o cenário — nunca expõe o usuário
        ctx.globalAlpha = look.reveal;
        ctx.drawImage(this.plate, 0, 0, W, H);
        ctx.globalAlpha = 1;
      }
      const fp = Math.min(look.reveal, rp.fullPlate ?? 0);
      if (fp > 0.001 && !rp.fullMask) {
        ctx.globalAlpha = fp;
        ctx.filter = rp.plateGain !== 1 ? `brightness(${rp.plateGain.toFixed(3)})` : 'none';
        ctx.drawImage(this.plate, 0, 0, W, H);
        ctx.filter = 'none';
        ctx.globalAlpha = 1;
      }
    }

    // efeitos
    const fx = this.effects;
    if (look.aura > 0 && haveMask) fx.drawAura(ctx, this.maskCanvas!, W, H, look.aura, rp.now);
    if (look.lightning > 0 && haveMask) fx.drawLightning(ctx, this.edgePts, this.nEdge, W, H, Math.ceil(3 * look.lightning), look.lightning);

    if (look.spawnRate > 0) {
      this.spawnCarry += look.spawnRate * rp.dt;
      const n = Math.floor(this.spawnCarry);
      this.spawnCarry -= n;
      if (n > 0) fx.spawn(look.spawnMode, n, this.edgePts, haveMask ? this.nEdge : 0, rp.focus ?? this.center);
    }
    fx.update(rp.dt);
    fx.drawParticles(ctx, W, H, 1);

    if (look.flash > 0) {
      const c = rp.focus ?? this.center;
      fx.drawFlash(ctx, c.x, c.y, W, H, look.flash);
    }
    return this.out;
  }

  private drawPlateReveal(W: number, H: number, reveal: number, rp: RenderParams): void {
    const mw = this.mw;
    const mh = this.mh;
    const full = reveal >= 1;
    let src: OffscreenCanvas;
    if (full) {
      src = this.maskCanvas!;
    } else {
      dissolveMask(this.mask!, this.noise!, reveal, 0.12, this.dissImg!.data, this.edgeBytes!);
      this.dissCtx!.putImageData(this.dissImg!, 0, 0);
      src = this.dissCanvas!;
    }
    // feathering em resolução de máscara (barato) e depois ampliação suave
    const fpx = Math.max(0, (rp.featherPx * mw) / W);
    const fctx = this.featherCtx!;
    fctx.clearRect(0, 0, mw, mh);
    fctx.filter = fpx > 0.2 ? `blur(${fpx.toFixed(2)}px)` : 'none';
    fctx.drawImage(src, 0, 0);
    fctx.filter = 'none';

    const l = this.lctx;
    l.save();
    l.clearRect(0, 0, W, H);
    l.imageSmoothingEnabled = true;
    l.imageSmoothingQuality = 'high';
    l.drawImage(this.featherCanvas!, 0, 0, W, H);
    l.globalCompositeOperation = 'source-in';
    l.filter = rp.plateGain !== 1 ? `brightness(${rp.plateGain.toFixed(3)})` : 'none';
    l.drawImage(this.plate!, 0, 0, W, H);
    l.restore();
    this.ctx.drawImage(this.layer, 0, 0);

    // frente de energia da dissolução
    if (!full && rp.look.aura > 0) {
      const img = this.edgeImg!;
      const e = this.edgeBytes!;
      const d = img.data;
      for (let i = 0; i < e.length; i++) {
        const j = i * 4;
        d[j] = 120;
        d[j + 1] = 210;
        d[j + 2] = 255;
        d[j + 3] = e[i];
      }
      this.edgeCtx!.putImageData(img, 0, 0);
      const ctx = this.ctx;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.min(1, 0.6 + rp.look.aura * 0.4);
      ctx.drawImage(this.edgeCanvas!, 0, 0, W, H);
      ctx.restore();
    }
  }

  private drawDistortion(frame: CanvasImageSource, W: number, H: number, amp: number, now: number): void {
    // camada = usuário recortado; desenhada em fatias deslocadas por senoides
    const l = this.lctx;
    l.save();
    l.clearRect(0, 0, W, H);
    l.drawImage(this.maskCanvas!, 0, 0, W, H);
    l.globalCompositeOperation = 'source-in';
    l.drawImage(frame, 0, 0, W, H);
    l.restore();
    const slices = 24;
    const sh = Math.ceil(H / slices);
    const ctx = this.ctx;
    for (let s = 0; s < slices; s++) {
      const y = s * sh;
      const off = Math.sin(now * 0.025 + s * 0.9) * amp * W * (0.5 + this.rand() * 0.5);
      ctx.drawImage(this.layer, 0, y, W, sh, off, y, W, sh);
    }
  }
}

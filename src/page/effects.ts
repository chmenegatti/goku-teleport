// Efeitos visuais procedurais (Canvas 2D): aura azul elétrica, núcleo branco,
// partículas, raios e flash. Nada de sprites ou imagens externas.

type Ctx = OffscreenCanvasRenderingContext2D;

const MAX_PARTICLES = 260;

export type SpawnMode = 'burst' | 'converge' | 'rise';

function makeGlowSprite(size: number, inner: string, outer: string): OffscreenCanvas {
  const c = new OffscreenCanvas(size, size);
  const g = c.getContext('2d')!;
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.35, outer);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

export class Effects {
  // partículas em estrutura de arrays (sem alocação por quadro)
  private px = new Float32Array(MAX_PARTICLES);
  private py = new Float32Array(MAX_PARTICLES);
  private vx = new Float32Array(MAX_PARTICLES);
  private vy = new Float32Array(MAX_PARTICLES);
  private life = new Float32Array(MAX_PARTICLES);
  private maxLife = new Float32Array(MAX_PARTICLES);
  private size = new Float32Array(MAX_PARTICLES);
  private white = new Uint8Array(MAX_PARTICLES);
  private next = 0;

  private spriteBlue = makeGlowSprite(32, 'rgba(210,240,255,1)', 'rgba(40,150,255,0.55)');
  private spriteWhite = makeGlowSprite(32, 'rgba(255,255,255,1)', 'rgba(190,230,255,0.6)');
  private glow: OffscreenCanvas | null = null;
  private glowCtx: OffscreenCanvasRenderingContext2D | null = null;

  constructor(private rand: () => number = Math.random) {}

  get alive(): number {
    let n = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) if (this.life[i] > 0) n++;
    return n;
  }

  clear(): void {
    this.life.fill(0);
  }

  /**
   * Cria partículas. `points` = pares x,y normalizados (contorno da pessoa).
   * `focus` = ponto normalizado para onde convergem (modo converge).
   */
  spawn(mode: SpawnMode, count: number, points: Float32Array, nPoints: number, focus: { x: number; y: number } | null): void {
    const r = this.rand;
    for (let k = 0; k < count; k++) {
      const i = this.next;
      this.next = (this.next + 1) % MAX_PARTICLES;
      let x: number, y: number;
      if (nPoints > 0) {
        const j = (r() * nPoints) | 0;
        x = points[j * 2];
        y = points[j * 2 + 1];
      } else if (focus) {
        x = focus.x + (r() - 0.5) * 0.1;
        y = focus.y + (r() - 0.5) * 0.1;
      } else {
        x = 0.3 + r() * 0.4;
        y = 0.2 + r() * 0.6;
      }
      const life = 0.35 + r() * 0.55;
      if (mode === 'converge' && focus) {
        // nasce afastado e voa até o foco
        const a = r() * Math.PI * 2;
        const d = 0.08 + r() * 0.18;
        this.px[i] = focus.x + Math.cos(a) * d;
        this.py[i] = focus.y + Math.sin(a) * d;
        this.vx[i] = (focus.x - this.px[i]) / life;
        this.vy[i] = (focus.y - this.py[i]) / life;
      } else if (mode === 'burst') {
        const a = r() * Math.PI * 2;
        const sp = 0.15 + r() * 0.45;
        this.px[i] = x;
        this.py[i] = y;
        this.vx[i] = Math.cos(a) * sp;
        this.vy[i] = Math.sin(a) * sp - 0.15;
      } else {
        // rise: sobe com leve oscilação (aura)
        this.px[i] = x;
        this.py[i] = y;
        this.vx[i] = (r() - 0.5) * 0.05;
        this.vy[i] = -(0.08 + r() * 0.18);
      }
      this.life[i] = life;
      this.maxLife[i] = life;
      this.size[i] = 0.004 + r() * 0.01;
      this.white[i] = r() < 0.35 ? 1 : 0;
    }
  }

  update(dt: number): void {
    const s = Math.min(0.1, Math.max(0, dt));
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= s;
      this.px[i] += this.vx[i] * s;
      this.py[i] += this.vy[i] * s;
      this.vx[i] *= 0.985;
      this.vy[i] *= 0.985;
    }
  }

  drawParticles(ctx: Ctx, W: number, H: number, alpha: number): void {
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const base = Math.min(W, H);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const l = this.life[i];
      if (l <= 0) continue;
      const t = l / this.maxLife[i];
      ctx.globalAlpha = Math.min(1, alpha * t * 1.4);
      const sz = this.size[i] * base * (0.6 + t) * 4;
      ctx.drawImage(this.white[i] ? this.spriteWhite : this.spriteBlue, this.px[i] * W - sz / 2, this.py[i] * H - sz / 2, sz, sz);
    }
    ctx.restore();
  }

  /**
   * Aura ao redor da silhueta: a máscara (pequena) é borrada e tingida de azul,
   * e somada (lighter) à imagem. Um segundo passe mais estreito faz o núcleo branco.
   */
  drawAura(ctx: Ctx, mask: OffscreenCanvas, W: number, H: number, strength: number, t: number): void {
    if (strength <= 0.01) return;
    const mw = mask.width;
    const mh = mask.height;
    if (!this.glow || this.glow.width !== mw || this.glow.height !== mh) {
      this.glow = new OffscreenCanvas(mw, mh);
      this.glowCtx = this.glow.getContext('2d')!;
    }
    const g = this.glowCtx!;
    const flicker = 0.85 + 0.15 * Math.sin(t * 0.031) * Math.sin(t * 0.017 + 1.3);
    const pass = (blurPx: number, color: string, a: number) => {
      g.save();
      g.clearRect(0, 0, mw, mh);
      g.filter = `blur(${blurPx}px)`;
      g.drawImage(mask, 0, 0);
      g.filter = 'none';
      g.globalCompositeOperation = 'source-in';
      g.fillStyle = color;
      g.fillRect(0, 0, mw, mh);
      g.restore();
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.min(1, a * flicker);
      ctx.drawImage(this.glow!, 0, 0, W, H);
      ctx.restore();
    };
    const scale = mw / 256;
    pass(10 * scale, 'rgb(30,120,255)', strength * 0.85);
    pass(4 * scale, 'rgb(120,210,255)', strength * 0.6);
    pass(1.5 * scale, 'rgb(235,250,255)', strength * 0.35);
  }

  /** Raios elétricos curtos saindo do contorno. */
  drawLightning(ctx: Ctx, points: Float32Array, nPoints: number, W: number, H: number, count: number, strength: number): void {
    if (strength <= 0.01 || nPoints === 0 || count <= 0) return;
    const r = this.rand;
    const base = Math.min(W, H);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let k = 0; k < count; k++) {
      const j = (r() * nPoints) | 0;
      let x = points[j * 2] * W;
      let y = points[j * 2 + 1] * H;
      const ang = r() * Math.PI * 2;
      const segs = 4 + ((r() * 4) | 0);
      const len = base * (0.02 + r() * 0.05);
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let s = 0; s < segs; s++) {
        const a = ang + (r() - 0.5) * 1.6;
        x += Math.cos(a) * len / segs * 2;
        y += Math.sin(a) * len / segs * 2;
        ctx.lineTo(x, y);
      }
      ctx.globalAlpha = strength * (0.5 + r() * 0.5);
      ctx.strokeStyle = 'rgba(90,180,255,0.9)';
      ctx.lineWidth = Math.max(1.5, base * 0.006);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.lineWidth = Math.max(0.8, base * 0.002);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Flash luminoso radial centrado em (cx, cy) normalizados. */
  drawFlash(ctx: Ctx, cx: number, cy: number, W: number, H: number, a: number): void {
    if (a <= 0.01) return;
    const x = cx * W;
    const y = cy * H;
    const r = Math.max(W, H) * 0.9;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgba(255,255,255,${Math.min(1, a)})`);
    grad.addColorStop(0.25, `rgba(180,225,255,${Math.min(1, a * 0.7)})`);
    grad.addColorStop(1, 'rgba(40,120,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
}

/** Curva em sino 0..1..0 centrada em c com meia largura w. */
export function bump(p: number, c: number, w: number): number {
  const d = Math.abs(p - c) / w;
  return d >= 1 ? 0 : 0.5 + 0.5 * Math.cos(d * Math.PI);
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

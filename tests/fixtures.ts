// Construtores de landmarks sintéticos (espaço isotrópico, aspect = 1 por padrão).
import type { Pt } from '../src/core/gesture';

export interface HandOpts {
  wrist?: Pt;
  index?: 'up' | 'fold' | 'side';
  middle?: 'up' | 'fold' | 'side';
  ring?: 'up' | 'fold';
  pinky?: 'up' | 'fold';
  /** afastamento extra (x) das pontas do indicador/médio — sinal de "V" */
  spread?: number;
  /** rotação da mão inteira em graus (0 = dedos para cima) */
  rotateDeg?: number;
  scale?: number;
}

export function makeHand(o: HandOpts = {}): Pt[] {
  const w = o.wrist ?? { x: 0.5, y: 0.55 };
  const s = o.scale ?? 1;
  const pts: Pt[] = new Array(21);
  const rel = (dx: number, dy: number): Pt => ({ x: dx * s, y: dy * s });
  pts[0] = rel(0, 0);
  // polegar recolhido
  pts[1] = rel(-0.02, -0.02);
  pts[2] = rel(-0.035, -0.04);
  pts[3] = rel(-0.03, -0.06);
  pts[4] = rel(-0.015, -0.07);
  const finger = (base: number, mx: number, state: string, spreadX = 0) => {
    const mcp = rel(mx, -0.08);
    pts[base] = mcp;
    if (state === 'up') {
      pts[base + 1] = rel(mx + spreadX * 0.3, -0.12);
      pts[base + 2] = rel(mx + spreadX * 0.65, -0.15);
      pts[base + 3] = rel(mx + spreadX, -0.175);
    } else if (state === 'side') {
      pts[base + 1] = rel(mx + 0.04, -0.08);
      pts[base + 2] = rel(mx + 0.07, -0.08);
      pts[base + 3] = rel(mx + 0.095, -0.08);
    } else {
      // dobrado: sobe até a PIP e a ponta volta para a palma
      pts[base + 1] = rel(mx, -0.11);
      pts[base + 2] = rel(mx, -0.095);
      pts[base + 3] = rel(mx, -0.07);
    }
  };
  const sp = o.spread ?? 0;
  finger(5, -0.02, o.index ?? 'up', -sp);
  finger(9, 0, o.middle ?? 'up', sp);
  finger(13, 0.02, o.ring ?? 'fold');
  finger(17, 0.04, o.pinky ?? 'fold');
  const a = ((o.rotateDeg ?? 0) * Math.PI) / 180;
  const c = Math.cos(a);
  const sn = Math.sin(a);
  return pts.map((p) => ({ x: w.x + p.x * c - p.y * sn, y: w.y + p.x * sn + p.y * c, z: 0 }));
}

/** Ponto médio das pontas do indicador e médio da mão. */
export function tipOf(h: Pt[]): Pt {
  return { x: (h[8].x + h[12].x) / 2, y: (h[8].y + h[12].y) / 2 };
}

/** Rosto com o centro da testa em `forehead`. */
export function makeFace(forehead: Pt, eyeHalf = 0.06): Pt[] {
  const f: Pt[] = Array.from({ length: 478 }, () => ({ x: forehead.x, y: forehead.y + 0.1, z: 0 }));
  f[151] = { ...forehead };
  f[10] = { x: forehead.x, y: forehead.y - 0.04 };
  f[9] = { x: forehead.x, y: forehead.y + 0.035 };
  f[105] = { x: forehead.x - 0.035, y: forehead.y + 0.04 };
  f[334] = { x: forehead.x + 0.035, y: forehead.y + 0.04 };
  f[33] = { x: forehead.x - eyeHalf, y: forehead.y + 0.07 };
  f[263] = { x: forehead.x + eyeHalf, y: forehead.y + 0.07 };
  return f;
}

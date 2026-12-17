// Classificação do gesto de teletransporte: indicador e médio juntos,
// estendidos, apontando para cima e encostados na testa; anelar e mínimo
// dobrados. Funções puras sobre landmarks normalizados do MediaPipe.

import type { GestureParams } from '../shared/config';

export interface Pt {
  x: number;
  y: number;
  z?: number;
}

/** Índices dos landmarks da mão (MediaPipe Hand Landmarker). */
export const HAND = {
  WRIST: 0,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_TIP: 20,
} as const;

/** Índices do Face Landmarker (malha de 478 pontos). */
export const FACE = {
  FOREHEAD_TOP: 10,
  FOREHEAD_CENTER: 151,
  BETWEEN_BROWS: 9,
  RIGHT_EYE_OUTER: 33,
  LEFT_EYE_OUTER: 263,
  RIGHT_BROW_TOP: 105,
  LEFT_BROW_TOP: 334,
} as const;

export interface GestureCheck {
  ok: boolean;
  indexExtended: boolean;
  middleExtended: boolean;
  ringFolded: boolean;
  pinkyFolded: boolean;
  fingersTogether: boolean;
  pointingUp: boolean;
  onForehead: boolean;
  /** ponto médio das pontas dos dedos, em coordenadas normalizadas */
  tip: Pt | null;
}

const EMPTY: GestureCheck = {
  ok: false,
  indexExtended: false,
  middleExtended: false,
  ringFolded: false,
  pinkyFolded: false,
  fingersTogether: false,
  pointingUp: false,
  onForehead: false,
  tip: null,
};

/** Converte para espaço isotrópico (x multiplicado pela proporção da imagem). */
function iso(p: Pt, aspect: number): Pt {
  return { x: p.x * aspect, y: p.y };
}

function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Ângulo em b (graus) formado por a-b-c. */
function angleAt(a: Pt, b: Pt, c: Pt): number {
  const v1x = a.x - b.x;
  const v1y = a.y - b.y;
  const v2x = c.x - b.x;
  const v2y = c.y - b.y;
  const n = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (n === 0) return 0;
  const cos = Math.min(1, Math.max(-1, (v1x * v2x + v1y * v2y) / n));
  return (Math.acos(cos) * 180) / Math.PI;
}

function extended(h: Pt[], mcp: number, pip: number, tip: number, p: GestureParams): boolean {
  const w = h[HAND.WRIST];
  return (
    dist(w, h[tip]) > dist(w, h[pip]) * p.extendRatio && angleAt(h[mcp], h[pip], h[tip]) >= p.straightnessDeg
  );
}

function folded(h: Pt[], pip: number, tip: number, p: GestureParams): boolean {
  const w = h[HAND.WRIST];
  return dist(w, h[tip]) < dist(w, h[pip]) * p.foldRatio;
}

/**
 * Avalia uma mão contra o rosto. `aspect` = largura/altura da imagem de
 * inferência (landmarks são normalizados por eixo).
 */
export function checkHand(handRaw: Pt[], faceRaw: Pt[] | null, p: GestureParams, aspect: number): GestureCheck {
  if (!handRaw || handRaw.length < 21) return EMPTY;
  const h = handRaw.map((q) => iso(q, aspect));

  const indexExtended = extended(h, HAND.INDEX_MCP, HAND.INDEX_PIP, HAND.INDEX_TIP, p);
  const middleExtended = extended(h, HAND.MIDDLE_MCP, HAND.MIDDLE_PIP, HAND.MIDDLE_TIP, p);
  const ringFolded = folded(h, HAND.RING_PIP, HAND.RING_TIP, p);
  const pinkyFolded = folded(h, HAND.PINKY_PIP, HAND.PINKY_TIP, p);

  const handScale = dist(h[HAND.WRIST], h[HAND.MIDDLE_MCP]) || 1e-6;
  const fingersTogether = dist(h[HAND.INDEX_TIP], h[HAND.MIDDLE_TIP]) / handScale <= p.maxFingerGap;

  // direção média dos dois dedos (MCP → ponta); y cresce para baixo
  const dx = h[HAND.INDEX_TIP].x - h[HAND.INDEX_MCP].x + (h[HAND.MIDDLE_TIP].x - h[HAND.MIDDLE_MCP].x);
  const dy = h[HAND.INDEX_TIP].y - h[HAND.INDEX_MCP].y + (h[HAND.MIDDLE_TIP].y - h[HAND.MIDDLE_MCP].y);
  const tilt = (Math.atan2(Math.abs(dx), -dy) * 180) / Math.PI; // 0 = para cima
  const pointingUp = dy < 0 && tilt <= p.maxTiltDeg;

  const tipIso = {
    x: (h[HAND.INDEX_TIP].x + h[HAND.MIDDLE_TIP].x) / 2,
    y: (h[HAND.INDEX_TIP].y + h[HAND.MIDDLE_TIP].y) / 2,
  };
  const tip = { x: tipIso.x / aspect, y: tipIso.y };

  let onForehead = false;
  if (faceRaw && faceRaw.length > FACE.LEFT_BROW_TOP) {
    const f = (i: number) => iso(faceRaw[i], aspect);
    const faceScale = dist(f(FACE.RIGHT_EYE_OUTER), f(FACE.LEFT_EYE_OUTER)) || 1e-6;
    const center = f(FACE.FOREHEAD_CENTER);
    const top = f(FACE.FOREHEAD_TOP);
    const browY = (f(FACE.RIGHT_BROW_TOP).y + f(FACE.LEFT_BROW_TOP).y) / 2;
    const near = dist(tipIso, center) <= faceScale * p.foreheadRadius;
    // faixa vertical: um pouco acima da linha do cabelo até pouco abaixo das sobrancelhas
    const inBand = tipIso.y >= top.y - faceScale * 0.45 && tipIso.y <= browY + faceScale * 0.12;
    onForehead = near && inBand;
  }

  const ok =
    indexExtended && middleExtended && ringFolded && pinkyFolded && fingersTogether && pointingUp && onForehead;
  return { ok, indexExtended, middleExtended, ringFolded, pinkyFolded, fingersTogether, pointingUp, onForehead, tip };
}

/** Avalia todas as mãos detectadas; basta uma fazer o gesto. */
export function detectGesture(
  hands: Pt[][],
  face: Pt[] | null,
  p: GestureParams,
  aspect: number,
): GestureCheck {
  let best: GestureCheck = EMPTY;
  let bestScore = -1;
  for (const hand of hands) {
    const c = checkHand(hand, face, p, aspect);
    if (c.ok) return c;
    const score =
      +c.indexExtended + +c.middleExtended + +c.ringFolded + +c.pinkyFolded + +c.fingersTogether + +c.pointingUp + +c.onForehead;
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}

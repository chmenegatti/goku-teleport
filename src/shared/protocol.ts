// Mensagens trocadas entre os contextos da extensão.
//
//  popup ──chrome.tabs.sendMessage──▶ content (isolado) ──CustomEvent──▶ página (MAIN)
//                                                                         │ MessagePort
//                                                                         ▼
//                                                     iframe do motor (chrome-extension://)

import type { Settings } from './config';
import type { Phase } from '../core/stateMachine';
import type { PlateStatus } from '../core/plate';
import type { Pt } from '../core/gesture';

export const EVT_TO_PAGE = 'goku-teleport:to-page';
export const EVT_TO_CONTENT = 'goku-teleport:to-content';
export const ENGINE_FRAME_ID = 'goku-teleport-engine';
export const ENGINE_HELLO = 'goku-teleport:engine-hello';

export type Command = 'capturePlate' | 'clearPlate' | 'disappear' | 'appear';

export type CameraStatus = 'waiting' | 'connected' | 'stopped' | 'error';
export type EngineStatus = 'loading' | 'ready' | 'error';
export type PipelineMode = 'generator' | 'canvas' | 'passthrough' | 'none';

export interface Status {
  hook: 'installed' | 'error';
  camera: CameraStatus;
  cameraLabel?: string;
  resolution?: string;
  engine: EngineStatus;
  engineError?: string;
  delegate?: 'GPU' | 'CPU';
  plate: PlateStatus;
  plateReason?: string;
  /** diferença de fundo entre cenário e vídeo (0..1); alto sugere recapturar */
  sceneDiff?: number;
  phase: Phase;
  enabled: boolean;
  gestureEnabled: boolean;
  mode: PipelineMode;
  fps: number;
  procMs: number;
  inferMs: number;
  perfLevel: number;
  inferSize?: string;
  countdown?: number;
  lastError?: string;
  lastEvent?: string;
}

// ── página ⇄ content ─────────────────────────────────────────────
export type ToPage =
  | { type: 'settings'; settings: Settings }
  | { type: 'plate'; dataUrl: string | null; personCoverage?: number }
  | { type: 'command'; command: Command }
  | { type: 'engineReloaded' };

export type ToContent =
  | { type: 'status'; status: Status }
  | { type: 'savePlate'; dataUrl: string | null; personCoverage?: number }
  | { type: 'reloadEngine' }
  | { type: 'toast'; text: string; level: 'info' | 'warn' | 'error' }
  | { type: 'pageReady' };

// ── popup ⇄ content ──────────────────────────────────────────────
export type PopupRequest = { type: 'getStatus' } | { type: 'command'; command: Command };
export type PopupResponse = { ok: true; status: Status | null } | { ok: false; error: string };

// ── página ⇄ motor ───────────────────────────────────────────────
export interface InferRequest {
  type: 'infer';
  id: number;
  bitmap: ImageBitmap;
  timestamp: number;
  segment: boolean;
  landmarks: boolean;
  /** validação de cenário: sem suavização temporal, só cobertura */
  validate?: boolean;
  smoothing: number;
  dilate: number;
}

export interface InferResult {
  type: 'result';
  id: number;
  ms: number;
  width: number;
  height: number;
  /** máscara 0..255 (pessoa), width×height bytes; ausente se segment=false */
  mask?: ArrayBuffer;
  coverage?: number;
  hands?: Pt[][];
  face?: Pt[] | null;
  error?: string;
}

export type ToEngine = InferRequest | { type: 'ping'; id: number };
export type FromEngine =
  | InferResult
  | { type: 'ready'; delegate: 'GPU' | 'CPU' }
  | { type: 'error'; error: string }
  | { type: 'pong'; id: number };

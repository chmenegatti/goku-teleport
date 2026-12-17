// Orquestrador na página: configurações, cenário vazio, máquina de estados,
// inferência, composição, desempenho e status.

import { DEFAULT_SETTINGS, baseInferenceSize, effectiveGestureParams, type Settings } from '../shared/config';
import type { Command, Status, ToContent } from '../shared/protocol';
import { detectGesture, type Pt } from '../core/gesture';
import { initialState, isHiddenBase, phaseProgress, step, type TeleportEvent, type TeleportState } from '../core/stateMachine';
import { lookFor } from '../core/timeline';
import { validatePlate, type PlateInfo } from '../core/plate';
import { PerfMonitor } from '../core/perf';
import { computeLighting, smoothGain } from '../core/lighting';
import { Compositor } from './compositor';
import { EngineClient } from './engineClient';
import { VideoPipeline, type FrameProcessor } from './pipeline';

const CAPTURE_COUNTDOWN_S = 5;
/** duração da transição máscara ↔ cenário em tela cheia (s) */
const FULL_PLATE_FADE_S = 0.25;
const LIGHT_W = 64;
const LIGHT_H = 36;

const PHASE_TEXT: Record<string, string> = {
  IDLE: 'Aguardando gesto',
  DETECTING: 'Gesto detectado…',
  ACTIVATING: 'Teletransporte ativado',
  TELEPORTING_OUT: 'Desaparecendo',
  INVISIBLE: 'Usuário invisível',
  TELEPORTING_IN: 'Reaparecendo',
};

export class Controller implements FrameProcessor {
  settings: Settings = DEFAULT_SETTINGS;
  private settingsKnown = false;
  private state: TeleportState = initialState(performance.now());
  private readonly perf = new PerfMonitor();
  private readonly compositor = new Compositor();
  readonly engine: EngineClient;
  private pipelines = new Set<VideoPipeline>();
  private active: VideoPipeline | null = null;

  private plateInfo: PlateInfo | null = null;
  private plateGain = 1;
  /** 0..1 — mistura para o cenário em tela cheia enquanto invisível */
  private fullPlate = 0;
  private sceneDiff: number | undefined;
  private lastLightAt = 0;
  private lightCanvas = new OffscreenCanvas(LIGHT_W, LIGHT_H);
  private lightCtx = this.lightCanvas.getContext('2d', { willReadFrequently: true })!;
  private lightMask = new Uint8Array(LIGHT_W * LIGHT_H);
  private platePixels: Uint8ClampedArray | null = null;

  private captureAt = 0;
  private captureNext = false;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;

  private lastFrameAt = 0;
  private landmarkCounter = 0;
  private tip: Pt | null = null;
  private lastError: string | undefined;
  private lastErrorAt = 0;
  private lastEvent: string | undefined;
  private hookOk = true;
  private dirty = true;

  constructor(private readonly send: (m: ToContent) => void) {
    this.engine = new EngineClient(
      () => this.markDirty(),
      () => this.send({ type: 'reloadEngine' }),
    );
    setInterval(() => {
      this.failSafe();
      this.publish();
    }, 250);
  }

  private engineDownSince = 0;
  /**
   * Segurança: se o motor ficar indisponível por muito tempo com o usuário
   * oculto (ex.: extensão recarregada no meio da reunião, deixando o popup sem
   * acesso a esta aba), o usuário reaparece sozinho em vez de ficar preso.
   */
  private failSafe(): void {
    const now = performance.now();
    if (this.engine.ready) {
      this.engineDownSince = 0;
      return;
    }
    if (!this.engineDownSince) this.engineDownSince = now;
    if (now - this.engineDownSince > 8000 && isHiddenBase(this.state)) {
      this.advance({ now, command: 'appear' });
      this.send({ type: 'toast', level: 'warn', text: 'Motor de IA indisponível: reaparecendo por segurança.' });
    }
  }

  // ── hook ───────────────────────────────────────────────────────
  shouldIntercept(): boolean {
    // configuração ainda não carregada: intercepta (passthrough é barato e permite ligar depois)
    return !this.settingsKnown || this.settings.enabled;
  }

  wrapVideo(source: MediaStreamTrack): VideoPipeline {
    return new VideoPipeline(source, this);
  }

  hookFailed(e: unknown): void {
    this.hookOk = false;
    this.error('Falha ao instalar interceptação da câmera', e);
  }

  error(where: string, e: unknown): void {
    this.lastError = `${where}: ${String((e as Error)?.message ?? e)}`;
    this.lastErrorAt = performance.now();
    console.warn('[goku-teleport]', this.lastError, e);
    this.markDirty();
  }

  // ── FrameProcessor ─────────────────────────────────────────────
  pipelineStarted(p: VideoPipeline): void {
    this.pipelines.add(p);
    this.active = p;
    this.markDirty();
  }

  pipelineStopped(p: VideoPipeline): void {
    this.pipelines.delete(p);
    if (this.active === p) this.active = [...this.pipelines].pop() ?? null;
    this.markDirty();
  }

  pipelineError(_p: VideoPipeline, e: unknown, fatal: boolean): void {
    this.error(fatal ? 'Processamento desligado após erros (vídeo original sendo enviado)' : 'Erro no quadro', e);
  }

  process(frame: VideoFrame, p: VideoPipeline): VideoFrame | null {
    if (!this.settings.enabled) {
      if (this.state.phase !== 'IDLE') this.state = initialState(performance.now());
      return null;
    }
    if (p !== this.active) return null;
    const t0 = performance.now();
    const dt = this.lastFrameAt ? (t0 - this.lastFrameAt) / 1000 : 1 / 30;
    this.lastFrameAt = t0;
    const W = frame.displayWidth;
    const H = frame.displayHeight;

    if (this.captureNext) {
      this.captureNext = false;
      this.capturePlateFrom(frame, W, H);
    }

    this.maybeInfer(frame, W, H);
    this.advance({ now: t0 });

    const gp = effectiveGestureParams(this.settings);
    const prog = phaseProgress(this.state, t0, gp);
    const look = lookFor(this.state.phase, this.state.target, prog, this.settings.effectIntensity);
    const fpTarget = this.settings.fullPlateWhenInvisible && this.state.phase === 'INVISIBLE' ? 1 : 0;
    const fpStep = Math.min(1, dt / FULL_PLATE_FADE_S);
    this.fullPlate = fpTarget > this.fullPlate ? Math.min(1, this.fullPlate + fpStep) : Math.max(0, this.fullPlate - fpStep);
    const idle =
      this.fullPlate === 0 &&
      look.reveal === 0 && look.aura === 0 && look.flash === 0 && look.spawnRate === 0 && look.distortion === 0 && !this.compositor.busy;
    if (idle) {
      this.perf.frame(t0, performance.now() - t0, p.fps);
      return null; // repassa o quadro original sem cópia
    }

    if (look.reveal > 0 && this.settings.lightingCompensation && t0 - this.lastLightAt > 500) {
      this.lastLightAt = t0;
      this.updateLighting(frame);
    }

    const canvas = this.compositor.render(frame, W, H, {
      look,
      now: t0,
      dt,
      focus: this.tip,
      featherPx: this.settings.featherPx,
      plateGain: this.settings.lightingCompensation ? this.plateGain : 1,
      fullPlate: this.fullPlate,
      fullMask: this.settings.debugFullMask,
    });
    const out = new VideoFrame(canvas, { timestamp: frame.timestamp, duration: frame.duration ?? undefined });
    this.perf.frame(t0, performance.now() - t0, p.fps);
    return out;
  }

  // ── inferência ─────────────────────────────────────────────────
  private maybeInfer(frame: VideoFrame, W: number, H: number): void {
    if (!this.engine.ready || this.engine.busy) return;
    const ph = this.state.phase;
    const segment = ph !== 'IDLE' || (this.settings.debugFullMask === false && this.compositor.busy);
    const gestureNeeded = this.settings.gestureEnabled && (ph === 'IDLE' || ph === 'DETECTING' || ph === 'INVISIBLE');
    const level = this.perf.current;
    const landmarks = gestureNeeded && this.landmarkCounter++ % level.landmarkEvery === 0;
    if (!segment && !landmarks) return;

    const base = baseInferenceSize(this.settings.processingResolution, W / H);
    const scale = this.settings.processingResolution === 'auto' ? level.scale : 1;
    const w = Math.max(64, Math.round((base.w * scale) / 2) * 2);
    const h = Math.max(36, Math.round((base.h * scale) / 2) * 2);
    const clone = frame.clone();
    createImageBitmap(clone, { resizeWidth: w, resizeHeight: h, resizeQuality: 'low' })
      .then((bitmap) => {
        clone.close();
        return this.engine.infer(bitmap, {
          timestamp: performance.now(),
          segment,
          landmarks,
          smoothing: this.settings.maskSmoothing,
          dilate: this.settings.maskDilate,
        });
      })
      .then((r) => {
        this.perf.inference(r.ms);
        if (r.error) this.error('Inferência', r.error);
        if (r.mask) this.compositor.setMask(new Uint8Array(r.mask), r.width, r.height);
        if (r.hands) {
          const g = detectGesture(r.hands, r.face ?? null, effectiveGestureParams(this.settings), r.width / r.height);
          if (g.tip) this.tip = g.tip;
          this.advance({ now: performance.now(), gesture: g.ok });
        }
      })
      .catch((e) => {
        try {
          clone.close();
        } catch {
          /* já fechado */
        }
        // reconexão do motor é recuperação esperada, não erro
        if (!/reconectado|não conectado/.test(String((e as Error)?.message))) this.error('Inferência', e);
      });
    this.inferSize = `${w}×${h}`;
  }
  private inferSize: string | undefined;

  // ── máquina de estados ─────────────────────────────────────────
  private canHide(): boolean {
    const cam = this.active ? { width: this.active.width, height: this.active.height } : null;
    return validatePlate(this.plateInfo, cam, this.settings.plateMaxPersonCoverage).status === 'valid' && !!this.compositor.plate;
  }

  private advance(input: { now: number; gesture?: boolean; command?: 'disappear' | 'appear' }): void {
    const prevPhase = this.state.phase;
    const r = step(this.state, { ...input, canHide: this.canHide() }, effectiveGestureParams(this.settings));
    this.state = r.state;
    for (const ev of r.events) this.onEvent(ev);
    if (prevPhase !== this.state.phase) {
      if (this.state.phase === 'IDLE') this.compositor.clearMask();
      this.markDirty();
    }
  }

  private onEvent(ev: TeleportEvent): void {
    if (ev.type === 'blocked') {
      this.lastEvent = 'Bloqueado: capture o cenário vazio antes de desaparecer.';
      this.send({ type: 'toast', level: 'warn', text: 'Capture o cenário vazio antes de desaparecer.' });
    } else {
      this.lastEvent = PHASE_TEXT[ev.to];
    }
  }

  // ── comandos ───────────────────────────────────────────────────
  command(c: Command): void {
    switch (c) {
      case 'disappear':
        if (!this.active) {
          this.send({ type: 'toast', level: 'warn', text: 'Nenhuma câmera ativa no Meet.' });
          return;
        }
        this.advance({ now: performance.now(), command: 'disappear' });
        break;
      case 'appear':
        this.advance({ now: performance.now(), command: 'appear' });
        break;
      case 'capturePlate':
        this.startCapture();
        break;
      case 'clearPlate':
        this.setPlate(null, null);
        this.send({ type: 'savePlate', dataUrl: null });
        break;
    }
    this.markDirty();
  }

  private startCapture(): void {
    if (!this.active) {
      this.send({ type: 'toast', level: 'warn', text: 'Ligue a câmera no Meet antes de capturar o cenário.' });
      return;
    }
    if (!this.engine.ready) {
      this.send({ type: 'toast', level: 'warn', text: 'O motor de IA ainda está carregando. Tente em alguns segundos.' });
      return;
    }
    if (isHiddenBase(this.state)) {
      this.send({ type: 'toast', level: 'warn', text: 'Reapareça antes de capturar um novo cenário.' });
      return;
    }
    if (this.countdownTimer) clearInterval(this.countdownTimer);
    this.captureAt = performance.now() + CAPTURE_COUNTDOWN_S * 1000;
    const tick = () => {
      const left = Math.ceil((this.captureAt - performance.now()) / 1000);
      if (left <= 0) {
        clearInterval(this.countdownTimer!);
        this.countdownTimer = null;
        this.captureNext = true;
      } else {
        this.send({ type: 'toast', level: 'info', text: `Saia do quadro… capturando cenário em ${left}s` });
      }
      this.markDirty();
    };
    tick();
    this.countdownTimer = setInterval(tick, 1000);
  }

  private capturePlateFrom(frame: VideoFrame, W: number, H: number): void {
    const c = new OffscreenCanvas(W, H);
    c.getContext('2d')!.drawImage(frame, 0, 0, W, H);
    const base = baseInferenceSize('medium', W / H);
    void (async () => {
      try {
        const small = await createImageBitmap(c, { resizeWidth: base.w, resizeHeight: base.h });
        const r = await this.engine.infer(small, {
          timestamp: performance.now(),
          segment: true,
          landmarks: false,
          validate: true,
          smoothing: 0,
          dilate: 0,
        });
        if (r.error || r.coverage === undefined) throw new Error(r.error ?? 'segmentação sem resultado');
        const info: PlateInfo = { width: W, height: H, personCoverage: r.coverage };
        const check = validatePlate(info, { width: W, height: H }, this.settings.plateMaxPersonCoverage);
        if (check.status !== 'valid') {
          this.send({ type: 'toast', level: 'error', text: check.reason ?? 'Cenário inválido.' });
          this.lastEvent = check.reason;
          this.markDirty();
          return;
        }
        const bitmap = await createImageBitmap(c);
        this.setPlate(bitmap, info);
        const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
        const dataUrl = await blobToDataUrl(blob);
        this.send({ type: 'savePlate', dataUrl, personCoverage: r.coverage });
        this.send({ type: 'toast', level: 'info', text: 'Cenário capturado!' });
        this.lastEvent = 'Cenário capturado';
        this.markDirty();
      } catch (e) {
        this.error('Captura do cenário', e);
        this.send({ type: 'toast', level: 'error', text: 'Falha ao capturar o cenário.' });
      }
    })();
  }

  setPlate(bitmap: ImageBitmap | null, info: PlateInfo | null): void {
    this.compositor.plate?.close();
    this.compositor.plate = bitmap;
    this.plateInfo = bitmap ? info : null;
    this.platePixels = null;
    this.plateGain = 1;
    this.sceneDiff = undefined;
    if (bitmap) {
      this.lightCtx.drawImage(bitmap, 0, 0, LIGHT_W, LIGHT_H);
      this.platePixels = this.lightCtx.getImageData(0, 0, LIGHT_W, LIGHT_H).data.slice();
    }
    this.advance({ now: performance.now() }); // reavalia canHide (ex.: força reaparecer)
    this.markDirty();
  }

  async loadPlate(dataUrl: string | null, personCoverage = 0): Promise<void> {
    if (!dataUrl) {
      this.setPlate(null, null);
      return;
    }
    try {
      const bitmap = await createImageBitmap(dataUrlToBlob(dataUrl));
      this.setPlate(bitmap, { width: bitmap.width, height: bitmap.height, personCoverage });
    } catch (e) {
      this.error('Leitura do cenário salvo', e);
      this.setPlate(null, null);
    }
  }

  setSettings(s: Settings): void {
    this.settings = s;
    this.settingsKnown = true;
    this.markDirty();
  }

  // ── iluminação ─────────────────────────────────────────────────
  private updateLighting(frame: VideoFrame): void {
    if (!this.platePixels) return;
    const m = this.compositor.maskBytes;
    this.lightCtx.drawImage(frame, 0, 0, LIGHT_W, LIGHT_H);
    const live = this.lightCtx.getImageData(0, 0, LIGHT_W, LIGHT_H).data;
    let mask: Uint8Array | null = null;
    if (m && !this.settings.debugFullMask) {
      for (let y = 0; y < LIGHT_H; y++) {
        const sy = Math.min(m.h - 1, Math.floor(((y + 0.5) * m.h) / LIGHT_H));
        for (let x = 0; x < LIGHT_W; x++) {
          const sx = Math.min(m.w - 1, Math.floor(((x + 0.5) * m.w) / LIGHT_W));
          this.lightMask[y * LIGHT_W + x] = m.bytes[sy * m.w + sx];
        }
      }
      mask = this.lightMask;
    } else if (this.settings.debugFullMask) return;
    const r = computeLighting(live, this.platePixels, mask);
    if (r.sampled > 0.15) {
      this.plateGain = smoothGain(this.plateGain, r.gain, 0.6);
      this.sceneDiff = r.diff;
    }
  }

  // ── status ─────────────────────────────────────────────────────
  private markDirty(): void {
    this.dirty = true;
  }

  status(): Status {
    const cam = this.active;
    const camCheck = validatePlate(
      this.plateInfo,
      cam ? { width: cam.width, height: cam.height } : null,
      this.settings.plateMaxPersonCoverage,
    );
    const snap = this.perf.snapshot();
    const countdown = this.countdownTimer ? Math.max(0, Math.ceil((this.captureAt - performance.now()) / 1000)) : undefined;
    return {
      hook: this.hookOk ? 'installed' : 'error',
      camera: cam ? (cam.source.readyState === 'live' ? 'connected' : 'stopped') : 'waiting',
      cameraLabel: cam?.source.label,
      resolution: cam && cam.width ? `${cam.width}×${cam.height}` : undefined,
      engine: this.engine.status,
      engineError: this.engine.error,
      delegate: this.engine.delegate,
      plate: camCheck.status,
      plateReason: camCheck.reason,
      sceneDiff: this.sceneDiff,
      phase: this.state.phase,
      enabled: this.settings.enabled,
      gestureEnabled: this.settings.gestureEnabled,
      mode: cam ? (cam.bypass ? 'passthrough' : cam.mode) : 'none',
      fps: snap.fps,
      procMs: snap.procMs,
      inferMs: snap.inferMs,
      perfLevel: snap.level,
      inferSize: this.inferSize,
      countdown,
      // erros são transitórios: somem do status após 15 s sem repetição
      lastError: this.lastError && performance.now() - this.lastErrorAt < 15000 ? this.lastError : undefined,
      lastEvent: this.lastEvent,
    };
  }

  private lastPublish = 0;
  publish(force = false): void {
    const now = performance.now();
    // publica sempre que algo mudou, e a cada 1 s para atualizar FPS
    if (!force && !this.dirty && now - this.lastPublish < 1000) return;
    this.dirty = false;
    this.lastPublish = now;
    this.send({ type: 'status', status: this.status() });
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}

/** Decodifica data URL sem fetch (não depende do connect-src da página). */
export function dataUrlToBlob(dataUrl: string): Blob {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl);
  if (!m) throw new Error('data URL inválida');
  const mime = m[1] || 'application/octet-stream';
  const raw = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

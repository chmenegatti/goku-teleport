// Motor de inferência. Roda num iframe chrome-extension:// oculto dentro do Meet:
// origem própria, CSP da extensão (permite WASM) e sem Trusted Types do Meet.
// Recebe quadros reduzidos (ImageBitmap) pela MessagePort e devolve máscara + landmarks.
// Nenhuma imagem sai do computador: o MediaPipe roda 100% local (WASM/WebGL).

import './quietLogs';
import { FilesetResolver, FaceLandmarker, HandLandmarker, ImageSegmenter } from '@mediapipe/tasks-vision';
import { ENGINE_HELLO, type FromEngine, type InferRequest, type InferResult, type ToEngine } from '../shared/protocol';
import { coverage, dilate, temporalSmooth, toBytes } from '../core/mask';
import type { Pt } from '../core/gesture';

type Delegate = 'GPU' | 'CPU';

let segmenter: ImageSegmenter | null = null;
let hands: HandLandmarker | null = null;
let face: FaceLandmarker | null = null;
let delegate: Delegate = 'GPU';
let lastTs = 0;

// buffers reaproveitados
let smoothBuf = new Float32Array(0);
let tmpBuf = new Float32Array(0);
let dilBuf = new Float32Array(0);
let bufW = 0;
let bufH = 0;
let hasSmooth = false;

const url = (p: string) => chrome.runtime.getURL(p);

async function createAll(d: Delegate): Promise<void> {
  const fileset = await FilesetResolver.forVisionTasks(url('wasm'));
  const base = { delegate: d };
  segmenter = await ImageSegmenter.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: url('models/selfie_segmenter_landscape.tflite'), ...base },
    runningMode: 'VIDEO',
    outputConfidenceMasks: true,
    outputCategoryMask: false,
  });
  hands = await HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: url('models/hand_landmarker.task'), ...base },
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  face = await FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: url('models/face_landmarker.task'), ...base },
    runningMode: 'VIDEO',
    numFaces: 1,
    outputFaceBlendshapes: false,
    outputFacialTransformationMatrixes: false,
  });
}

function closeAll(): void {
  segmenter?.close();
  hands?.close();
  face?.close();
  segmenter = hands = face = null;
}

async function init(): Promise<Delegate> {
  try {
    await createAll('GPU');
    return 'GPU';
  } catch (e) {
    console.warn('[goku-teleport] GPU indisponível, usando CPU', e);
    closeAll();
    await createAll('CPU');
    return 'CPU';
  }
}

function ensureBuffers(w: number, h: number): void {
  if (w === bufW && h === bufH) return;
  const n = w * h;
  smoothBuf = new Float32Array(n);
  tmpBuf = new Float32Array(n);
  dilBuf = new Float32Array(n);
  bufW = w;
  bufH = h;
  hasSmooth = false;
}

function strip(list: { x: number; y: number; z: number }[]): Pt[] {
  return list.map((p) => ({ x: p.x, y: p.y, z: p.z }));
}

function run(req: InferRequest): { result: InferResult; transfer: Transferable[] } {
  const t0 = performance.now();
  const { bitmap } = req;
  const w = bitmap.width;
  const h = bitmap.height;
  // timestamps precisam ser estritamente crescentes no modo VIDEO
  const ts = Math.max(lastTs + 1, Math.round(req.timestamp));
  lastTs = ts;
  const result: InferResult = { type: 'result', id: req.id, ms: 0, width: w, height: h };
  const transfer: Transferable[] = [];

  try {
    if (req.segment && segmenter) {
      ensureBuffers(w, h);
      let raw: Float32Array | null = null;
      segmenter.segmentForVideo(bitmap, ts, (r) => {
        const m = r.confidenceMasks?.[0];
        if (m) raw = m.getAsFloat32Array().slice(0, w * h);
        r.close?.();
      });
      if (raw) {
        const cur = raw as Float32Array;
        let src: Float32Array;
        if (req.validate) {
          src = cur;
        } else {
          if (!hasSmooth) {
            smoothBuf.set(cur);
            hasSmooth = true;
          } else temporalSmooth(smoothBuf, cur, req.smoothing);
          src = smoothBuf;
        }
        const out = dilate(src, w, h, req.validate ? 0 : req.dilate, tmpBuf, dilBuf);
        const bytes = toBytes(out, new Uint8Array(w * h));
        result.coverage = coverage(bytes);
        result.mask = bytes.buffer as ArrayBuffer;
        transfer.push(bytes.buffer);
      }
    } else if (!req.segment) {
      hasSmooth = false; // ao voltar a segmentar, começa sem histórico velho
    }

    if (req.landmarks && hands) {
      const hr = hands.detectForVideo(bitmap, ts);
      result.hands = (hr.landmarks ?? []).map(strip);
      result.face = null;
      // rosto só quando há mão (economiza CPU/GPU)
      if (result.hands.length > 0 && face) {
        const fr = face.detectForVideo(bitmap, ts);
        result.face = fr.faceLandmarks?.[0] ? strip(fr.faceLandmarks[0]) : null;
      }
    }
  } catch (e) {
    result.error = String((e as Error)?.message ?? e);
  } finally {
    bitmap.close();
  }
  result.ms = performance.now() - t0;
  return { result, transfer };
}

// ── conexão com a página ────────────────────────────────────────
// A página pode pedir uma nova apresentação (ex.: recarregou o script); cada
// apresentação cria um MessageChannel novo e a porta anterior é descartada.
let port: MessagePort | null = null;
const send = (m: FromEngine, t: Transferable[] = []) => port?.postMessage(m, t);

let ready = false;
let initError: string | null = null;

function onPortMessage(ev: MessageEvent<ToEngine>): void {
  const m = ev.data;
  if (m.type === 'ping') {
    send({ type: 'pong', id: m.id });
    return;
  }
  if (m.type === 'infer') {
    if (!ready) {
      // ainda carregando: descarta o quadro (a página reenvia)
      m.bitmap.close();
      return;
    }
    const { result, transfer } = run(m);
    send(result, transfer);
  }
}

function hello(): void {
  port?.close();
  const channel = new MessageChannel();
  port = channel.port1;
  port.onmessage = onPortMessage;
  window.parent.postMessage({ type: ENGINE_HELLO }, '*', [channel.port2]);
  if (ready) send({ type: 'ready', delegate });
  else if (initError) send({ type: 'error', error: initError });
}

window.addEventListener('message', (ev) => {
  if (ev.source === window.parent && ev.data?.type === ENGINE_HELLO + '?') hello();
});
hello();

init()
  .then((d) => {
    delegate = d;
    ready = true;
    send({ type: 'ready', delegate });
  })
  .catch((e) => {
    console.error('[goku-teleport] falha ao carregar MediaPipe', e);
    initError = String((e as Error)?.message ?? e);
    send({ type: 'error', error: String((e as Error)?.message ?? e) });
  });

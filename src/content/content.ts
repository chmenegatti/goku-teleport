// Content script isolado: injeta o iframe do motor, guarda configurações e
// cenário no chrome.storage.local, retransmite comandos do popup e mostra
// avisos discretos na página (DOM local — não entram no vídeo transmitido).

import { normalizeSettings } from '../shared/config';
import {
  ENGINE_FRAME_ID,
  EVT_TO_CONTENT,
  EVT_TO_PAGE,
  type PopupRequest,
  type PopupResponse,
  type Status,
  type ToContent,
  type ToPage,
} from '../shared/protocol';

let lastStatus: Status | null = null;

function toPage(msg: ToPage): void {
  window.dispatchEvent(new CustomEvent(EVT_TO_PAGE, { detail: JSON.stringify(msg) }));
}

// ── iframe do motor ──────────────────────────────────────────────
function injectEngine(reload = false): void {
  const root = document.documentElement;
  if (!root) {
    requestAnimationFrame(() => injectEngine(reload));
    return;
  }
  const old = document.getElementById(ENGINE_FRAME_ID);
  if (old && !reload) return;
  old?.remove();
  const f = document.createElement('iframe');
  f.id = ENGINE_FRAME_ID;
  f.src = chrome.runtime.getURL('engine.html') + (reload ? `?r=${Date.now()}` : '');
  f.setAttribute('aria-hidden', 'true');
  f.tabIndex = -1;
  f.style.cssText =
    'position:fixed!important;width:1px!important;height:1px!important;left:-10px!important;top:-10px!important;' +
    'opacity:0!important;pointer-events:none!important;border:0!important;z-index:-1!important;';
  root.appendChild(f);
  if (reload) f.addEventListener('load', () => toPage({ type: 'engineReloaded' }), { once: true });
}

injectEngine();
// se o Meet remover o iframe, recoloca
new MutationObserver(() => {
  if (!document.getElementById(ENGINE_FRAME_ID)) injectEngine();
}).observe(document.documentElement ?? document, { childList: true });

// ── storage ──────────────────────────────────────────────────────
async function pushSettings(): Promise<void> {
  const { settings } = await chrome.storage.local.get('settings');
  toPage({ type: 'settings', settings: normalizeSettings(settings) });
}

async function pushPlate(): Promise<void> {
  const { plate } = await chrome.storage.local.get('plate');
  const p = plate as { dataUrl?: string; personCoverage?: number } | undefined;
  toPage({ type: 'plate', dataUrl: p?.dataUrl ?? null, personCoverage: p?.personCoverage ?? 0 });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) void pushSettings();
});

// ── mensagens da página ──────────────────────────────────────────
window.addEventListener(EVT_TO_CONTENT, (ev) => {
  const detail = (ev as CustomEvent).detail;
  if (typeof detail !== 'string') return;
  let msg: ToContent;
  try {
    msg = JSON.parse(detail);
  } catch {
    return;
  }
  switch (msg.type) {
    case 'pageReady':
      void pushSettings();
      void pushPlate();
      break;
    case 'status':
      lastStatus = msg.status;
      break;
    case 'savePlate':
      if (msg.dataUrl) {
        void chrome.storage.local.set({ plate: { dataUrl: msg.dataUrl, personCoverage: msg.personCoverage ?? 0, savedAt: Date.now() } });
      } else void chrome.storage.local.remove('plate');
      break;
    case 'reloadEngine':
      injectEngine(true);
      break;
    case 'toast':
      toast(msg.text, msg.level);
      break;
  }
});

// a página pode ter carregado antes deste script: envia mesmo assim
void pushSettings();
void pushPlate();

// ── popup ────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((req: PopupRequest, _sender, respond: (r: PopupResponse) => void) => {
  if (req?.type === 'getStatus') {
    respond({ ok: true, status: lastStatus });
  } else if (req?.type === 'command') {
    toPage({ type: 'command', command: req.command });
    respond({ ok: true, status: lastStatus });
  } else {
    respond({ ok: false, error: 'mensagem desconhecida' });
  }
  return false;
});

// ── aviso na página ──────────────────────────────────────────────
let toastHost: HTMLElement | null = null;
let toastBox: HTMLElement | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function toast(text: string, level: 'info' | 'warn' | 'error'): void {
  if (!document.body) return;
  if (!toastHost || !toastHost.isConnected) {
    toastHost = document.createElement('div');
    const shadow = toastHost.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `<style>
      .t{position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:2147483647;
         font:500 14px/1.4 system-ui,sans-serif;color:#eaf6ff;padding:10px 16px;border-radius:10px;
         background:rgba(10,22,40,.92);border:1px solid rgba(80,170,255,.5);box-shadow:0 6px 24px rgba(0,60,160,.35);
         transition:opacity .25s;max-width:min(90vw,520px)}
      .t.warn{border-color:rgba(255,190,80,.7)} .t.error{border-color:rgba(255,90,90,.8)}
      .t.hide{opacity:0}
    </style><div class="t hide" role="status" aria-live="polite"></div>`;
    toastBox = shadow.querySelector('.t');
    document.body.appendChild(toastHost);
  }
  toastBox!.textContent = '⚡ ' + text;
  toastBox!.className = `t ${level}`;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastBox?.classList.add('hide'), 3200);
}

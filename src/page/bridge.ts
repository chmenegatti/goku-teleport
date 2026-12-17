// Ponte página (MAIN) ⇄ content script (isolado) via CustomEvent com JSON.
// JSON porque objetos em `detail` não atravessam mundos de forma confiável.

import { EVT_TO_CONTENT, EVT_TO_PAGE, type ToContent, type ToPage } from '../shared/protocol';

export function sendToContent(msg: ToContent): void {
  window.dispatchEvent(new CustomEvent(EVT_TO_CONTENT, { detail: JSON.stringify(msg) }));
}

export function onFromContent(handler: (msg: ToPage) => void): void {
  window.addEventListener(EVT_TO_PAGE, (ev) => {
    const detail = (ev as CustomEvent).detail;
    if (typeof detail !== 'string') return;
    try {
      handler(JSON.parse(detail) as ToPage);
    } catch (e) {
      console.warn('[goku-teleport] mensagem inválida', e);
    }
  });
}

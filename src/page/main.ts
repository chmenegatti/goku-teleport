// Entrada do script no mundo MAIN do Meet (document_start).
// Ordem importa: o hook é instalado de forma síncrona, antes de qualquer
// script do Meet poder chamar getUserMedia.

import { installHook } from './hook';
import { Controller } from './controller';
import { onFromContent, sendToContent } from './bridge';
import { normalizeSettings } from '../shared/config';

declare global {
  interface Window {
    __gokuTeleport?: Controller;
  }
}

(() => {
  if (window.__gokuTeleport) return; // evita dupla instalação
  const ctl = new Controller(sendToContent);
  Object.defineProperty(window, '__gokuTeleport', { value: ctl, enumerable: false });

  try {
    installHook({
      shouldIntercept: () => ctl.shouldIntercept(),
      wrapVideo: (t) => ctl.wrapVideo(t),
      onError: (where, e) => ctl.error(`Interceptação (${where})`, e),
    });
  } catch (e) {
    ctl.hookFailed(e);
  }

  onFromContent((msg) => {
    switch (msg.type) {
      case 'settings':
        ctl.setSettings(normalizeSettings(msg.settings));
        break;
      case 'plate':
        void ctl.loadPlate(msg.dataUrl, msg.personCoverage ?? 0);
        break;
      case 'command':
        ctl.command(msg.command);
        break;
      case 'engineReloaded':
        ctl.engine.requestHello();
        break;
    }
  });
  sendToContent({ type: 'pageReady' });
  ctl.engine.requestHello();
})();

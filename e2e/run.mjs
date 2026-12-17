// Teste ponta a ponta automatizado (sem conta Google):
//  • Chromium real com a extensão de ./dist carregada;
//  • requisições a https://meet.google.com/* respondidas com uma página de teste
//    que usa os MESMOS cabeçalhos CSP do Meet (Trusted Types + script-src nonce);
//  • câmera e microfone falsos do Chromium;
//  • a página envia a câmera por WebRTC (loopback) e o teste lê o vídeo RECEBIDO.
// Não substitui o teste manual com duas contas no Meet real (ver docs/TESTES.md).

import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const DIST = resolve('dist');
const OUT = resolve('e2e/out');
mkdirSync(OUT, { recursive: true });
const NONCE = 'e2eNonce123';
const html = readFileSync('e2e/fixture.html', 'utf8').replaceAll('NONCE', NONCE);
const CSP = [
  "require-trusted-types-for 'script';report-uri /_/MeetingsUi/cspreport",
  `script-src 'nonce-${NONCE}' 'unsafe-inline' 'unsafe-eval' 'strict-dynamic' https: http:;object-src 'none';base-uri 'self';report-uri /_/MeetingsUi/cspreport`,
];

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✔' : '✘'} ${name}${detail ? ' — ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  // reaproveita um Chromium já baixado se indicado (evita download)
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  headless: process.env.HEADED ? false : true,
  args: [
    `--disable-extensions-except=${DIST}`,
    `--load-extension=${DIST}`,
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
  ],
  viewport: { width: 1000, height: 700 },
});

const consoleLines = [];
try {
  await ctx.route('https://meet.google.com/**', (route) =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP.join(', ') },
      body: html,
    }),
  );
  const page = await ctx.newPage();
  page.on('console', (m) => consoleLines.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => consoleLines.push(`[pageerror] ${e.message}`));
  await page.goto('https://meet.google.com/abc-defg-hij');

  await page.waitForFunction(() => window.__test?.ready || window.__test?.error, null, { timeout: 15000 });
  const fixtureErr = await page.evaluate(() => window.__test.error);
  check('getUserMedia funcionou na página com CSP do Meet', !fixtureErr, fixtureErr ?? '');

  const hooked = await page.evaluate(() => !!window.__gokuTeleport);
  check('script MAIN instalado antes do getUserMedia', hooked);

  const tracks = await page.evaluate(() => window.__test.stream.getTracks().map((t) => ({ kind: t.kind, label: t.label, state: t.readyState, s: t.getSettings() })));
  const v = tracks.find((t) => t.kind === 'video');
  const a = tracks.find((t) => t.kind === 'audio');
  check('stream tem áudio e vídeo', !!v && !!a, JSON.stringify(tracks.map((t) => `${t.kind}:${t.label}`)));
  check('trilha de áudio original e viva', a?.state === 'live' && /fake|default/i.test(a?.label ?? ''), a?.label);
  check('trilha de vídeo expõe label/resolução da câmera', !!v?.label && v.s.width === 1280 && v.s.height === 720, `${v?.label} ${v?.s.width}×${v?.s.height}`);

  // motor no iframe
  await page.waitForFunction(() => window.__gokuTeleport.status().engine !== 'loading', null, { timeout: 60000 }).catch(() => {});
  let st = await page.evaluate(() => window.__gokuTeleport.status());
  check('motor MediaPipe carregou no iframe da extensão', st.engine === 'ready', `${st.engine} ${st.delegate ?? ''} ${st.engineError ?? ''}`);
  check('pipeline em modo generator (insertable streams)', st.mode === 'generator', st.mode);
  check('câmera conectada', st.camera === 'connected', st.resolution);

  // extensão: id e página da extensão (para mexer no storage como o popup faz)
  let extId = null;
  for (let i = 0; i < 20 && !extId; i++) {
    extId = await page.evaluate(() => {
      const f = document.getElementById('goku-teleport-engine');
      return f ? new URL(f.src).host : null;
    });
    if (!extId) await sleep(200);
  }
  const ext = await ctx.newPage();
  await ext.goto(`chrome-extension://${extId}/popup.html`);
  const setSettings = (patch) =>
    ext.evaluate(async (p) => {
      const { settings } = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({ settings: { ...(settings ?? {}), ...p } });
    }, patch);
  await page.bringToFront();

  // vídeo recebido pelo "participante remoto"
  const diff = (x, y) => {
    let d = 0;
    for (let i = 0; i < x.length; i += 4) d += Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]);
    return d / (x.length / 4) / 3;
  };
  const remoteMotion = async () => {
    const f1 = await page.evaluate(() => window.__test.grabRemote());
    await sleep(700);
    const f2 = await page.evaluate(() => window.__test.grabRemote());
    return { motion: diff(f1, f2), frame: f2 };
  };
  await sleep(1500);
  const inb1 = await page.evaluate(() => window.__test.inbound());
  check('remoto recebe vídeo', inb1.video?.frames > 10, JSON.stringify(inb1.video));
  check('remoto recebe áudio', inb1.audio?.bytes > 0, JSON.stringify(inb1.audio));
  const before = await remoteMotion();
  check('vídeo recebido está em movimento antes do teletransporte', before.motion > 0.5, before.motion.toFixed(2));
  await page.screenshot({ path: `${OUT}/1-antes.png` });

  // popup com status real da aba do "Meet"
  const meetTabId = await ext.evaluate(async () => {
    for (const t of await chrome.tabs.query({})) {
      try {
        const r = await chrome.tabs.sendMessage(t.id, { type: 'getStatus' });
        if (r?.ok) return t.id;
      } catch {}
    }
    return null;
  });
  const pop = await ctx.newPage();
  await pop.setViewportSize({ width: 340, height: 640 });
  await pop.goto(`chrome-extension://${extId}/popup.html?tabId=${meetTabId}`);
  await sleep(1200);
  const popText = await pop.evaluate(() => ({ meet: document.getElementById('sMeet').textContent, cam: document.getElementById('sCamera').textContent, eng: document.getElementById('sEngine').textContent, plate: document.getElementById('sPlate').textContent }));
  check('popup mostra status da aba do Meet', popText.meet === 'Conectado' && popText.cam.startsWith('Conectada'), JSON.stringify(popText));
  await pop.screenshot({ path: `${OUT}/5-popup.png`, fullPage: true });
  await pop.close();
  await page.bringToFront();

  // sem cenário: desaparecer deve ser bloqueado
  await page.evaluate(() => window.__gokuTeleport.command('disappear'));
  await sleep(300);
  st = await page.evaluate(() => window.__gokuTeleport.status());
  check('sem cenário vazio, desaparecer é bloqueado', st.phase === 'IDLE' && st.plate === 'none', `${st.phase} / ${st.lastEvent}`);

  // captura do cenário (contagem de 5 s). A câmera falsa não tem pessoa.
  // o padrão sintético da câmera falsa às vezes é visto como ~3% "pessoa"
  // (círculo animado); o limite padrão é 2%, então o teste usa 10%
  await setSettings({ debugFullMask: false, plateMaxPersonCoverage: 0.1 });
  await page.evaluate(() => window.__gokuTeleport.command('capturePlate'));
  await page.waitForFunction(() => window.__gokuTeleport.status().plate !== 'none', null, { timeout: 15000 }).catch(() => {});
  st = await page.evaluate(() => window.__gokuTeleport.status());
  check('cenário vazio capturado e validado', st.plate === 'valid', `${st.plate} ${st.plateReason ?? ''} ${st.lastEvent ?? ''}`);
  // o JPEG é gravado de forma assíncrona logo após a validação
  let stored = null;
  for (let i = 0; i < 30 && !stored; i++) {
    stored = await ext.evaluate(async () => {
      const { plate } = await chrome.storage.local.get('plate');
      return plate ? { len: plate.dataUrl.length, cov: plate.personCoverage } : null;
    });
    if (!stored) await sleep(100);
  }
  check('cenário salvo no chrome.storage.local (via content script)', !!stored && stored.len > 1000, JSON.stringify(stored));

  // modo de teste: máscara = quadro inteiro, para tornar a substituição observável sem uma pessoa real
  await setSettings({ debugFullMask: true });
  await sleep(300);
  await page.evaluate(() => window.__gokuTeleport.command('disappear'));
  await sleep(500);
  await page.screenshot({ path: `${OUT}/2-transicao.png` });
  await sleep(2200); // fim da animação (1,1 s) + vida máxima das partículas (0,9 s)
  st = await page.evaluate(() => window.__gokuTeleport.status());
  check('estado INVISIBLE após desaparecer', st.phase === 'INVISIBLE', st.phase);
  const hidden = await remoteMotion();
  const l1 = await page.evaluate(() => window.__test.grabLocal());
  await sleep(700);
  const l2 = await page.evaluate(() => window.__test.grabLocal());
  const localHidden = diff(l1, l2);
  const inbH = await page.evaluate(() => window.__test.inbound());
  // a saída da extensão (pré-codec) deve ficar parada; no remoto sobra só o
  // refinamento do codec (qualidade/resolução sobem quando a imagem para)
  check('trilha processada vira o cenário estático (pré-codec)', localHidden < 0.05, `movimento ${localHidden.toFixed(2)}`);
  check('remoto recebe o cenário (movimento cai)', hidden.motion < before.motion * 0.4, `movimento ${hidden.motion.toFixed(2)} vs antes ${before.motion.toFixed(2)} @ ${inbH.video?.w}×${inbH.video?.h}`);
  await page.screenshot({ path: `${OUT}/3-invisivel.png` });
  const inb2 = await page.evaluate(() => window.__test.inbound());
  check('áudio continua chegando enquanto invisível', inb2.audio?.bytes > inb1.audio?.bytes, `${inb1.audio?.bytes} → ${inb2.audio?.bytes}`);
  // a resolução RECEBIDA varia com a banda do WebRTC; o que a extensão controla é a trilha enviada
  const sent = await page.evaluate(() => window.__test.stream.getVideoTracks()[0].getSettings());
  check('trilha enviada mantém 1280×720', sent.width === 1280 && sent.height === 720, `${sent.width}×${sent.height}`);
  check('proporção recebida mantida (16:9)', Math.abs(inb2.video?.w / inb2.video?.h - 16 / 9) < 0.02, `${inb2.video?.w}×${inb2.video?.h}`);

  // reaparecer
  await page.evaluate(() => window.__gokuTeleport.command('appear'));
  await sleep(1500);
  st = await page.evaluate(() => window.__gokuTeleport.status());
  check('volta a IDLE após reaparecer', st.phase === 'IDLE', st.phase);
  const after = await remoteMotion();
  check('remoto volta a receber o vídeo vivo', after.motion > 0.5, after.motion.toFixed(2));
  await page.screenshot({ path: `${OUT}/4-depois.png` });

  // recuperação: o iframe do motor some (ex.: DOM manipulado) → reinjetado e reconectado
  await setSettings({ debugFullMask: false });
  await page.evaluate(() => document.getElementById('goku-teleport-engine').remove());
  await sleep(500);
  const reinjected = await page.evaluate(() => !!document.getElementById('goku-teleport-engine'));
  await page.waitForFunction(() => window.__gokuTeleport.status().engine === 'ready', null, { timeout: 60000 }).catch(() => {});
  st = await page.evaluate(() => window.__gokuTeleport.status());
  check('motor removido é reinjetado e reconecta', reinjected && st.engine === 'ready', `${reinjected} ${st.engine}`);
  const stillFlowing = await remoteMotion();
  check('vídeo não congelou durante a recuperação', stillFlowing.motion > 0.5, stillFlowing.motion.toFixed(2));

  // segmentação real rodando (sem máscara forçada): desaparecer e medir custo
  await page.evaluate(() => window.__gokuTeleport.command('disappear'));
  await sleep(2500);
  st = await page.evaluate(() => window.__gokuTeleport.status());
  check('segmentação real roda durante INVISIBLE', st.phase === 'INVISIBLE' && st.inferMs > 0, `IA ${st.inferMs} ms @ ${st.inferSize}, composição ${st.procMs} ms, ${st.fps} fps, nível ${st.perfLevel}`);
  check('sem erros de processamento', !st.lastError, st.lastError ?? '');
  await page.evaluate(() => window.__gokuTeleport.command('appear'));
  await sleep(1200);

  // desativar → passthrough
  await setSettings({ enabled: false });
  await sleep(400);
  const off = await remoteMotion();
  st = await page.evaluate(() => window.__gokuTeleport.status());
  check('desativado: vídeo segue fluindo (passthrough)', off.motion > 0.5 && !st.enabled, off.motion.toFixed(2));

  // parar a trilha processada desliga a câmera real
  const stopped = await page.evaluate(async () => {
    const t = window.__test.stream.getVideoTracks()[0];
    t.stop();
    await new Promise((r) => setTimeout(r, 300));
    return { out: t.readyState, status: window.__gokuTeleport.status().camera };
  });
  check('stop() da trilha encerra pipeline e câmera', stopped.out === 'ended' && stopped.status !== 'connected', JSON.stringify(stopped));

  // ── fallback: sem insertable streams → canvas.captureStream ──────
  await setSettings({ enabled: true, debugFullMask: true });
  const fb = await ctx.newPage();
  await fb.addInitScript(() => {
    delete window.MediaStreamTrackGenerator;
    delete window.MediaStreamTrackProcessor;
  });
  fb.on('pageerror', (e) => consoleLines.push(`[fallback pageerror] ${e.message}`));
  await fb.goto('https://meet.google.com/fallback-test');
  await fb.waitForFunction(() => window.__test?.ready || window.__test?.error, null, { timeout: 15000 });
  await fb.waitForFunction(() => window.__gokuTeleport.status().engine === 'ready', null, { timeout: 60000 }).catch(() => {});
  await sleep(1500);
  let fst = await fb.evaluate(() => window.__gokuTeleport.status());
  check('fallback: pipeline em modo canvas', fst.mode === 'canvas', fst.mode);
  const fbMotion = async () => {
    const f1 = await fb.evaluate(() => window.__test.grabRemote());
    await sleep(700);
    const f2 = await fb.evaluate(() => window.__test.grabRemote());
    return diff(f1, f2);
  };
  const m1 = await fbMotion();
  check('fallback: remoto recebe vídeo vivo', m1 > 0.5, m1.toFixed(2));
  await fb.evaluate(() => window.__gokuTeleport.command('disappear'));
  await sleep(2700);
  fst = await fb.evaluate(() => window.__gokuTeleport.status());
  const fl1 = await fb.evaluate(() => window.__test.grabLocal());
  await sleep(700);
  const fl2 = await fb.evaluate(() => window.__test.grabLocal());
  const m2 = diff(fl1, fl2);
  check('fallback: desaparecer substitui pelo cenário (pré-codec)', fst.phase === 'INVISIBLE' && m2 < 0.05, `${fst.phase} movimento ${m2.toFixed(2)}`);
  // fail-safe: motor indisponível por >8 s com usuário oculto → reaparece sozinho
  await fb.evaluate(() => Object.defineProperty(window.__gokuTeleport.engine, 'ready', { get: () => false }));
  await sleep(10500);
  fst = await fb.evaluate(() => window.__gokuTeleport.status());
  check('fail-safe: sem motor por 8 s, usuário reaparece sozinho', fst.phase === 'IDLE' || fst.phase === 'TELEPORTING_IN', fst.phase);
  await fb.close();

  await ext.close();
} catch (e) {
  check('execução do teste', false, String(e?.stack ?? e));
} finally {
  writeFileSync(`${OUT}/console.log`, consoleLines.join('\n'));
  writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 2));
  await ctx.close();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} verificações passaram`);
process.exit(failed.length ? 1 : 0);

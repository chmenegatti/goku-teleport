// Popup: status em tempo real, comandos e configurações.

import { DEFAULT_SETTINGS, normalizeSettings, type GestureParams, type Settings } from '../shared/config';
import type { Command, PopupRequest, PopupResponse, Status } from '../shared/protocol';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let settings: Settings = DEFAULT_SETTINGS;
let tabId: number | null = null;

const PHASE: Record<string, string> = {
  IDLE: 'Aguardando gesto',
  DETECTING: 'Detectando gesto…',
  ACTIVATING: 'Teletransporte ativado',
  TELEPORTING_OUT: 'Desaparecendo…',
  INVISIBLE: 'Usuário invisível',
  TELEPORTING_IN: 'Reaparecendo…',
};

const ADVANCED: { key: keyof GestureParams | keyof Settings; label: string; step: number; gesture?: boolean }[] = [
  { key: 'confirmFrames', label: 'Quadros p/ confirmar', step: 1, gesture: true },
  { key: 'missTolerance', label: 'Falhas toleradas', step: 1, gesture: true },
  { key: 'releaseFrames', label: 'Quadros p/ rearmar', step: 1, gesture: true },
  { key: 'cooldownMs', label: 'Intervalo mínimo (ms)', step: 100, gesture: true },
  { key: 'activationMs', label: 'Carga de energia (ms)', step: 50, gesture: true },
  { key: 'teleportOutMs', label: 'Animação sumir (ms)', step: 50, gesture: true },
  { key: 'teleportInMs', label: 'Animação voltar (ms)', step: 50, gesture: true },
  { key: 'extendRatio', label: 'Dedo estendido (razão)', step: 0.01, gesture: true },
  { key: 'straightnessDeg', label: 'Dedo reto (graus)', step: 1, gesture: true },
  { key: 'foldRatio', label: 'Dedo dobrado (razão)', step: 0.01, gesture: true },
  { key: 'maxFingerGap', label: 'Distância entre dedos', step: 0.01, gesture: true },
  { key: 'maxTiltDeg', label: 'Inclinação máx. (graus)', step: 1, gesture: true },
  { key: 'foreheadRadius', label: 'Raio da testa', step: 0.05, gesture: true },
  { key: 'maskDilate', label: 'Dilatação da máscara (px)', step: 1 },
  { key: 'featherPx', label: 'Suavização do contorno (px)', step: 1 },
  { key: 'maskSmoothing', label: 'Suavização temporal', step: 0.05 },
  { key: 'plateMaxPersonCoverage', label: 'Pessoa máx. no cenário', step: 0.005 },
];

async function save(patch: Partial<Settings>): Promise<void> {
  settings = normalizeSettings({ ...settings, ...patch, gesture: { ...settings.gesture, ...(patch.gesture ?? {}) } });
  await chrome.storage.local.set({ settings });
  render(null);
}

function renderSettings(): void {
  $<HTMLInputElement>('enabled').checked = settings.enabled;
  $<HTMLInputElement>('gestureEnabled').checked = settings.gestureEnabled;
  $<HTMLInputElement>('fullPlateWhenInvisible').checked = settings.fullPlateWhenInvisible;
  $<HTMLInputElement>('intensity').value = String(settings.effectIntensity);
  $<HTMLOutputElement>('intensityOut').textContent = `${Math.round(settings.effectIntensity * 100)}%`;
  $<HTMLInputElement>('sensitivity').value = String(settings.gestureSensitivity);
  $<HTMLOutputElement>('sensitivityOut').textContent = `${Math.round(settings.gestureSensitivity * 100)}%`;
  $<HTMLSelectElement>('resolution').value = settings.processingResolution;
  for (const a of ADVANCED) {
    const el = document.getElementById(`adv-${a.key}`) as HTMLInputElement | null;
    if (!el || document.activeElement === el) continue;
    const v = a.gesture ? settings.gesture[a.key as keyof GestureParams] : (settings[a.key as keyof Settings] as number);
    el.value = String(v);
  }
}

function buildAdvanced(): void {
  const grid = $('advanced');
  for (const a of ADVANCED) {
    const label = document.createElement('label');
    label.htmlFor = `adv-${a.key}`;
    label.textContent = a.label;
    const input = document.createElement('input');
    input.type = 'number';
    input.id = `adv-${a.key}`;
    input.step = String(a.step);
    input.addEventListener('change', () => {
      const v = Number(input.value);
      if (!Number.isFinite(v)) return;
      if (a.gesture) void save({ gesture: { [a.key]: v } as unknown as GestureParams });
      else void save({ [a.key]: v } as Partial<Settings>);
    });
    grid.append(label, input);
  }
}

function dot(name: string, cls: string): void {
  const el = document.querySelector(`i[data-s="${name}"]`);
  if (el) el.className = cls;
}

function render(st: Status | null | undefined): void {
  renderSettings();
  if (st === null) return; // só configurações
  const has = !!st;
  $('sMeet').textContent = has ? (st!.hook === 'installed' ? 'Conectado' : 'Erro de integração') : 'Sem resposta';
  dot('meet', has ? (st!.hook === 'installed' ? 'ok' : 'err') : 'warn');

  const cam = st?.camera;
  $('sCamera').textContent =
    cam === 'connected' ? `Conectada${st?.resolution ? ' · ' + st.resolution : ''}` : cam === 'stopped' ? 'Desligada' : cam === 'error' ? 'Erro' : 'Aguardando câmera';
  dot('camera', cam === 'connected' ? 'ok' : cam === 'error' ? 'err' : 'warn');

  const eng = st?.engine;
  const gestureOn = settings.gestureEnabled;
  $('sEngine').textContent =
    eng === 'ready' ? (gestureOn ? `Detectando gestos · ${st?.delegate ?? ''}` : `Pronto (gesto desligado) · ${st?.delegate ?? ''}`) : eng === 'error' ? 'Erro' : 'Carregando IA…';
  dot('engine', eng === 'ready' ? (gestureOn ? 'active' : 'ok') : eng === 'error' ? 'err' : 'warn');

  const plate = st?.plate;
  $('sPlate').textContent = st?.countdown ? `Capturando em ${st.countdown}s` : plate === 'valid' ? 'Cenário capturado' : plate === 'invalid' ? 'Inválido' : 'Não capturado';
  dot('plate', plate === 'valid' ? 'ok' : plate === 'invalid' ? 'err' : 'warn');

  const reason = $('plateReason');
  const diffWarn = plate === 'valid' && st?.sceneDiff !== undefined && st.sceneDiff > 0.12;
  reason.hidden = !(plate === 'invalid' || diffWarn);
  reason.textContent = plate === 'invalid' ? st?.plateReason ?? '' : diffWarn ? 'O cenário mudou bastante desde a captura. Considere capturar de novo.' : '';

  const errEl = $('lastError');
  const err = st?.engineError ?? st?.lastError;
  errEl.hidden = !err;
  errEl.textContent = err ? `⚠ ${err}` : '';

  const phase = st?.phase ?? 'IDLE';
  const hidden = phase === 'INVISIBLE' || phase === 'TELEPORTING_OUT';
  document.body.classList.toggle('hidden-user', hidden);
  $('phaseText').textContent = !settings.enabled ? 'Desativado' : PHASE[phase] ?? phase;

  const live = has && cam === 'connected' && settings.enabled;
  $<HTMLButtonElement>('disappear').disabled = !live || plate !== 'valid' || phase !== 'IDLE';
  $<HTMLButtonElement>('disappear').title = plate !== 'valid' ? 'Capture o cenário vazio primeiro' : '';
  $<HTMLButtonElement>('appear').disabled = !live || !(phase === 'INVISIBLE' || phase === 'DETECTING' || phase === 'ACTIVATING');
  $<HTMLButtonElement>('capture').disabled = !live || eng !== 'ready' || !!st?.countdown || hidden;
  $<HTMLButtonElement>('clearPlate').disabled = plate === 'none';

  $('perf').textContent = st
    ? `${st.mode} · ${st.fps.toFixed(0)} fps · composição ${st.procMs.toFixed(1)} ms · IA ${st.inferMs.toFixed(1)} ms${st.inferSize ? ' @ ' + st.inferSize : ''} · nível ${st.perfLevel}`
    : '—';
}

async function request(req: PopupRequest): Promise<PopupResponse | null> {
  if (tabId === null) return null;
  try {
    return (await chrome.tabs.sendMessage(tabId, req)) as PopupResponse;
  } catch {
    return null;
  }
}

async function poll(): Promise<void> {
  const r = await request({ type: 'getStatus' });
  const notMeet = r === null;
  $('notMeet').hidden = !notMeet;
  $('main').hidden = notMeet;
  if (r && r.ok) render(r.status);
  else if (!notMeet) render(undefined);
}

async function command(c: Command): Promise<void> {
  await request({ type: 'command', command: c });
  setTimeout(poll, 150);
}

async function main(): Promise<void> {
  const { settings: s } = await chrome.storage.local.get('settings');
  settings = normalizeSettings(s);
  buildAdvanced();
  renderSettings();

  // ?tabId=N permite abrir o popup como página (depuração/testes automatizados)
  const forced = Number(new URLSearchParams(location.search).get('tabId'));
  if (forced > 0) tabId = forced;
  else {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = tab?.id ?? null;
  }

  $<HTMLInputElement>('enabled').addEventListener('change', (e) => void save({ enabled: (e.target as HTMLInputElement).checked }));
  $<HTMLInputElement>('gestureEnabled').addEventListener('change', (e) => void save({ gestureEnabled: (e.target as HTMLInputElement).checked }));
  $<HTMLInputElement>('fullPlateWhenInvisible').addEventListener('change', (e) =>
    void save({ fullPlateWhenInvisible: (e.target as HTMLInputElement).checked }),
  );
  $<HTMLInputElement>('intensity').addEventListener('input', (e) => void save({ effectIntensity: Number((e.target as HTMLInputElement).value) }));
  $<HTMLInputElement>('sensitivity').addEventListener('input', (e) => void save({ gestureSensitivity: Number((e.target as HTMLInputElement).value) }));
  $<HTMLSelectElement>('resolution').addEventListener('change', (e) =>
    void save({ processingResolution: (e.target as HTMLSelectElement).value as Settings['processingResolution'] }),
  );
  $('capture').addEventListener('click', () => void command('capturePlate'));
  $('clearPlate').addEventListener('click', () => void command('clearPlate'));
  $('disappear').addEventListener('click', () => void command('disappear'));
  $('appear').addEventListener('click', () => void command('appear'));
  $('reset').addEventListener('click', () => {
    settings = { ...DEFAULT_SETTINGS, gesture: { ...DEFAULT_SETTINGS.gesture } };
    void chrome.storage.local.set({ settings }).then(() => render(null));
  });

  await poll();
  setInterval(poll, 500);
}

void main();

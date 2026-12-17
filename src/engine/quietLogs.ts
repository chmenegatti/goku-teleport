// O WASM do MediaPipe escreve o log interno (glog) em stderr, que vira console.error/warn.
// Em páginas de extensão o Chrome lista isso como "Erros" em chrome://extensions, mesmo sendo
// só informação/aviso (ex.: "OpenGL error checking is disabled"). Rebaixa linhas glog de nível
// I (info) e W (warning) para console.debug; erros reais (E/F) e demais mensagens seguem intactos.

const GLOG_INFO_WARN = /^[IW]\d{4} \d{2}:\d{2}:\d{2}/;

export function isGlogNoise(args: unknown[]): boolean {
  return typeof args[0] === 'string' && GLOG_INFO_WARN.test(args[0]);
}

for (const level of ['error', 'warn'] as const) {
  const orig = console[level].bind(console);
  console[level] = (...args: unknown[]) => (isGlogNoise(args) ? console.debug(...args) : orig(...args));
}

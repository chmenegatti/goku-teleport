// Build da extensão para ./dist (carregar em chrome://extensions → "Carregar sem compactação").
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const watch = process.argv.includes('--watch');
const dist = 'dist';
rmSync(dist, { recursive: true, force: true });
mkdirSync(`${dist}/wasm`, { recursive: true });
mkdirSync(`${dist}/models`, { recursive: true });

const common = { bundle: true, format: 'iife', target: 'chrome116', sourcemap: 'linked', logLevel: 'info', legalComments: 'none' };
await build({
  ...common,
  entryPoints: {
    page: 'src/page/main.ts',
    content: 'src/content/content.ts',
    engine: 'src/engine/engine.ts',
    popup: 'src/popup/popup.ts',
  },
  outdir: dist,
});

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const manifest = JSON.parse(readFileSync('src/manifest.json', 'utf8'));
manifest.version = pkg.version;
writeFileSync(`${dist}/manifest.json`, JSON.stringify(manifest, null, 2));

for (const f of ['engine/engine.html', 'popup/popup.html', 'popup/popup.css']) cpSync(`src/${f}`, `${dist}/${f.split('/')[1]}`);
const mp = 'node_modules/@mediapipe/tasks-vision/wasm';
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) cpSync(`${mp}/${f}`, `${dist}/wasm/${f}`);
for (const f of ['hand_landmarker.task', 'face_landmarker.task', 'selfie_segmenter_landscape.tflite']) {
  if (!existsSync(`models/${f}`)) {
    console.error(`Modelo ausente: models/${f}. Rode: npm run fetch-models`);
    process.exit(1);
  }
  cpSync(`models/${f}`, `${dist}/models/${f}`);
}
execFileSync('node', ['scripts/make-icons.mjs', `${dist}/icons`]);
cpSync('node_modules/@mediapipe/tasks-vision/LICENSE', `${dist}/LICENSE-mediapipe.txt`);
console.log(`dist/ pronto (v${pkg.version})`);
if (watch) console.log('(--watch não implementado; rode de novo após editar)');

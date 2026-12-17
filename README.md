# Goku Teleport (v0.2)

## Ideia

Extensão do Chrome (Manifest V3) que faz você **sumir e reaparecer no Google Meet** com o gesto de teletransporte: indicador e médio juntos, encostados na testa. Os outros participantes passam a ver o cenário vazio no seu lugar, com animação de energia procedural. O áudio não é tocado.

## Problema

Um efeito divertido e "real" em reuniões: não é uma animação só na sua tela. A trilha de vídeo enviada ao Meet é trocada por uma trilha processada no navegador, sem OBS e sem câmera virtual.

## Status

`em-andamento`: o MVP 0.2 está implementado e passou nos testes automatizados (unitários e ponta a ponta no Chromium). **Ainda falta o teste no Meet real com duas contas e uma pessoa de verdade na câmera.** Veja o [relatório de testes](docs/TESTES.md).

---

## Instalação

Pré-requisitos: Node 20+ e Chrome 116+.

```bash
npm install
npm run fetch-models   # baixa os 3 modelos oficiais do MediaPipe (~12 MB) para ./models
npm run build          # gera ./dist
```

1. Abra `chrome://extensions` e ligue o **Modo do desenvolvedor**.
2. Clique em **Carregar sem compactação** e escolha a pasta `dist/`.
3. Se já havia uma aba do Meet aberta, **recarregue-a**. A interceptação só existe nas abas abertas depois da instalação.

## Como usar

1. Entre numa reunião (ou na tela de prévia) com a câmera ligada.
2. Abra o popup da extensão e confira que **Google Meet: Conectado**, **Câmera: Conectada** e **Detecção: Detectando gestos** estão verdes.
3. Clique em **📷 Capturar cenário**. Você tem 5 segundos para **sair do quadro**. A imagem só é aceita se a IA não encontrar pessoa nela (≤ 2% da imagem).
4. Volte ao quadro e faça o gesto: **indicador e médio juntos, esticados, apontando para cima, na testa**, com anelar e mínimo dobrados. Segure por cerca de meio segundo.
5. Para reaparecer, solte a mão por um instante e repita o gesto.
6. Os botões **Desaparecer** e **Reaparecer** funcionam sem o gesto.

Dicas:

- Câmera parada (tripé ou monitor). Se a câmera mexer, capture o cenário de novo. O popup avisa quando o fundo mudou muito.
- **Desligue os efeitos visuais do próprio Meet** (desfoque e plano de fundo). Eles são aplicados *depois* da extensão e estragam o cenário.
- Luz estável. A extensão compensa pequenas variações de brilho, mas não grandes mudanças de luz.

## Configurações (popup)

| Controle | O que faz |
|---|---|
| Liga/desliga | Desligado: o vídeo passa direto, sem processamento. Se estiver desligado *quando o Meet abre a câmera*, a câmera original é entregue sem intercepção. |
| Intensidade dos efeitos | Escala aura, partículas, raios, flash e distorção. Em 0%, sobra só a dissolução. |
| Sensibilidade do gesto | Ajusta juntas todas as tolerâncias do reconhecimento e o número de quadros para confirmar. |
| Resolução de processamento | Tamanho da imagem enviada à IA: Alta 384 px, Média 256 px, Baixa 192 px, ou **Automática** (reduz sozinha quando o desempenho cai). A resolução de **saída** não muda. |
| Detectar gesto automaticamente | Desligado: só os botões manuais funcionam, e a IA de mãos/rosto não roda. |
| Cenário inteiro quando invisível | **Ligado (padrão):** depois que a animação de sumir termina, o quadro inteiro vira o cenário capturado (transição de 0,25 s). Isso elimina sombra, reflexo e contorno do usuário que o recorte não pega, mas a cena fica parada: o que mexer atrás de você não aparece. Desligado: só a região do usuário é trocada e o resto continua ao vivo. |
| Avançado | Todos os limiares do gesto (razões dos dedos, ângulos, raio da testa, quadros para confirmar e para rearmar, cooldown), as durações das animações, a dilatação, o feathering e a suavização da máscara, e o limite de pessoa no cenário. |

Configurações e cenário ficam em `chrome.storage.local`.

---

## Arquitetura

```
┌──────────── aba meet.google.com ─────────────────────────────────────────────┐
│                                                                              │
│  page.js (mundo MAIN, document_start)          content.js (mundo isolado)    │
│  ┌───────────────────────────────┐  CustomEvent ┌─────────────────────────┐   │
│  │ hook getUserMedia             │◀────JSON────▶│ chrome.storage (config, │   │
│  │  └ VideoPipeline              │              │   cenário)              │   │
│  │     MediaStreamTrackProcessor │              │ ponte com o popup       │   │
│  │     → Controller.process()    │              │ injeta/recria o iframe  │   │
│  │     → MediaStreamTrackGenerator──▶ Meet/WebRTC  avisos (shadow DOM)    │   │
│  │ Controller: máquina de estados│              └─────────────────────────┘   │
│  │  compositor Canvas2D, efeitos │                                            │
│  └──────────────┬────────────────┘                                            │
│                 │ MessagePort (ImageBitmap reduzido ⇄ máscara + landmarks)    │
│  ┌──────────────▼────────────────┐                                            │
│  │ iframe chrome-extension://…/engine.html (oculto)                          │
│  │ MediaPipe Tasks Vision (WASM + WebGL):                                     │
│  │ Image Segmenter (selfie landscape), Hand Landmarker, Face Landmarker       │
│  └───────────────────────────────┘                                            │
└──────────────────────────────────────────────────────────────────────────────┘
popup.html ──chrome.tabs.sendMessage──▶ content.js
```

### Por que essa divisão

- **O hook precisa rodar no mundo MAIN e em `document_start`.** É o único jeito de trocar `MediaDevices.prototype.getUserMedia` antes de o Meet guardar uma referência a ela. O manifesto declara `"world": "MAIN"` (Chrome 111+), sem injetar `<script>`.
- **A inferência roda num iframe da extensão, não na página.** O Meet envia `require-trusted-types-for 'script'`, e o carregador do MediaPipe injeta `<script src>` para o WASM. Com Trusted Types ativos, essa injeção falha. O iframe tem a origem da extensão, a CSP da extensão (`'wasm-unsafe-eval'`) e fica isolado de mudanças futuras na CSP do Meet. A página manda um `ImageBitmap` reduzido pela `MessagePort` e recebe a máscara (bytes) e os landmarks. A apresentação é validada pela origem `chrome-extension://` e pela janela de origem (o nosso iframe).
- **Insertable streams em vez de `canvas.captureStream()`.** O `MediaStreamTrackProcessor` é guiado pelos quadros da câmera, não por `requestAnimationFrame`, então o vídeo continua com a aba em segundo plano. Com `MediaStreamTrackGenerator`, cada quadro sai com o timestamp original. Em repouso (`IDLE`), o quadro da câmera é repassado **sem cópia**. Se essas APIs não existirem, o fallback é `<video>` + `canvas.captureStream()` com `setTimeout`.
- **A trilha processada imita a câmera.** `label`, `getSettings()` (com `deviceId`), `getCapabilities()`, `getConstraints()` e `applyConstraints()` são encaminhados à câmera real. `stop()` e `enabled` também se propagam, e o fim da câmera encerra a trilha processada.
- **O áudio sai intacto.** O stream devolvido ao Meet contém os **mesmos objetos** de trilha de áudio do original.

### Fluxo por quadro

1. O quadro da câmera chega (`VideoFrame`).
2. Se o motor estiver livre, uma cópia reduzida vai para a inferência. A segmentação só roda fora do `IDLE`. Mãos e rosto só rodam quando o gesto pode disparar, e o rosto só quando há mão.
3. A máquina de estados avança no tempo. Cada resultado de gesto também a faz avançar.
4. `timeline.lookFor()` define, para a fase e o progresso atuais, o *reveal* (quanto do cenário aparece no lugar do usuário) e a força de cada efeito.
5. O compositor desenha o quadro vivo e depois o cenário recortado pela máscara (dilatada, suavizada no tempo, com feathering por blur em resolução de máscara, dissolução por ruído e ganho de brilho). Por cima vêm aura, raios, partículas e flash.
6. Sai um `VideoFrame` novo com o mesmo timestamp.

### Máquina de estados

```
IDLE ──gesto──▶ DETECTING ──N quadros──▶ ACTIVATING ──carga──▶ TELEPORTING_OUT ──▶ INVISIBLE
  ▲                 │ perdeu                                                          │
  └─────────────────┘                                                              gesto
  ▲                                                                                   ▼
  └──── TELEPORTING_IN ◀──carga── ACTIVATING(in) ◀──N quadros── DETECTING(in) ◀───────┘
```

- **Debounce:** o gesto precisa aparecer em `confirmFrames` quadros consecutivos, com `missTolerance` falhas permitidas.
- **Rearme:** depois de cada transição, o gesto só volta a valer após `releaseFrames` quadros **sem** ele e passado o `cooldownMs`.
- **Sem cenário válido,** o gesto e o botão são bloqueados com aviso. Se o cenário for apagado com você invisível, você reaparece.

### Reconhecimento do gesto (`src/core/gesture.ts`)

O gesto vale quando **todos** os critérios abaixo são atendidos (em espaço isotrópico, corrigido pela proporção da imagem):

- indicador e médio **estendidos**: ponta mais longe do pulso que a PIP × `extendRatio`, com ângulo MCP-PIP-ponta ≥ `straightnessDeg`;
- anelar e mínimo **dobrados**;
- pontas **juntas**: distância ≤ `maxFingerGap` × tamanho da mão;
- dedos **para cima**: inclinação ≤ `maxTiltDeg`;
- pontas **na testa**: perto do ponto 151 da malha facial (raio relativo à distância entre os olhos) e numa faixa vertical entre a linha do cabelo e as sobrancelhas.

Mão perto do rosto, sinal de "V", punho, dedo apontando, mão de lado ou de cabeça para baixo, ou dedos na boca **não** disparam (todos esses casos têm teste).

### Estrutura

```
src/
  core/      lógica pura e testável: gesto, estados, máscara, iluminação, desempenho, cenário, roteiro
  page/      mundo MAIN: hook, pipeline, controlador, compositor, efeitos, cliente do motor
  engine/    iframe com MediaPipe
  content/   content script isolado
  popup/     interface
  shared/    configuração e protocolo de mensagens
tests/       Vitest (unitários)
e2e/         Playwright: Chromium real + extensão + CSP do Meet + loopback WebRTC
scripts/     build, ícones procedurais, download dos modelos
```

Comandos: `npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e` (use `CHROMIUM_PATH=/caminho/do/chrome` para reaproveitar um Chromium já baixado) e `npm run check` (os três primeiros).

---

## Privacidade e dados

- Todo o processamento acontece no navegador: MediaPipe em WASM e WebGL, modelos empacotados na extensão. **Nenhuma imagem sai do computador** e não há requisições de rede.
- Nada da reunião é gravado. O único dado guardado é a **imagem do cenário vazio** (JPEG) em `chrome.storage.local`, apagável pelo botão ✕.
- O áudio não é capturado nem processado: as trilhas de áudio passam direto.
- Nenhuma informação dos participantes é lida. A extensão não toca no DOM do Meet, exceto pelo iframe oculto e pelo aviso local.
- Permissões: só `storage`. Os content scripts rodam apenas em `https://meet.google.com/*`. O popup fala com a aba ativa por `chrome.tabs.sendMessage`, que não pede permissão extra.

## Limitações conhecidas

1. **Depende de detalhes internos do Meet e do Chrome.** O Meet chama `navigator.mediaDevices.getUserMedia`, e a extensão intercepta isso. Não é uma API do Meet. Se o Meet passar a capturar a câmera de outro jeito (worker, iframe ou outra API), a interceptação deixa de funcionar. Nesse caso o Meet recebe a câmera normal, e o popup mostra *Câmera: Aguardando*.
2. **Timing:** abas do Meet abertas antes de instalar ou atualizar a extensão precisam ser recarregadas. Se a extensão estiver **desligada quando o Meet abre a câmera**, a câmera original é entregue. Para ativar depois, desligue e ligue a câmera no Meet.
3. **`MediaStreamTrackGenerator` está obsoleto** em favor de `VideoTrackGenerator` (que só existe em workers). Ele está presente no Chrome 159 (verificado). Se for removido, entra o fallback `canvas.captureStream()`, testado, que é mais caro e depende de timers.
4. **A máscara atrasa** em relação ao vídeo (tempo de inferência, tipicamente 1 a 3 quadros). Movimentos rápidos enquanto invisível podem expor bordas por um instante. A dilatação e o feathering atenuam isso.
5. **O cenário é uma foto.** Mudanças no fundo depois da captura (pessoa passando, luz, câmera mexida) aparecem como "remendo". Só o brilho global é compensado.
6. **Efeitos de fundo do próprio Meet** são aplicados depois da extensão e conflitam com ela. Desligue-os.
7. **Reconhecimento em 2D:** profundidade não é usada, então um gesto perfeito *na frente* da testa, sem encostar, também conta.
8. **Desempenho:** no Chromium headless, sem GPU real (renderização por software), a inferência levou ~300–400 ms e a composição ~35 ms por quadro a 720p. O ajuste automático desceu para o nível 3, com a saída mantida em ~20 fps. **Os números numa máquina com GPU não foram medidos**: confira o rodapé do popup.
9. **Fail-safe:** se o motor de IA ficar indisponível por mais de 8 s com você invisível (ex.: extensão recarregada no meio da reunião), você reaparece sozinho.
10. O MediaPipe registra o aviso `NORM_RECT without IMAGE_DIMENSIONS` para imagens não quadradas. É conhecido e não impede a detecção, mas pode reduzir levemente a precisão dos landmarks.
11. Nome e estética são uma homenagem de fã. Os efeitos são 100% procedurais, sem imagens, sprites ou sons de terceiros. O projeto não tem afiliação com os detentores de Dragon Ball.

## Funcionalidades

**Concluídas e verificadas por teste automatizado**

- Interceptação de `getUserMedia` em `document_start`, com troca só do vídeo e áudio intacto (mesmos objetos)
- Trilha processada entregue via WebRTC, com o vídeo recebido no outro lado verificado (loopback)
- Fallback `canvas.captureStream()`, recuperação de falhas (pipeline quebrado → câmera original; motor travado ou removido → iframe recriado; erros por quadro → quadro original repassado; 30 erros seguidos → passthrough)
- Captura, validação por segmentação, persistência e recarga do cenário vazio
- Fail-safe: reaparece sozinho se o motor cair com o usuário oculto
- Bloqueio de desaparecer sem cenário válido
- Desaparecer e reaparecer manuais, e substituição pelo cenário observada no lado remoto
- Máquina de estados com debounce, tolerância, rearme e cooldown
- Classificador do gesto com 17 casos, incluindo falsos positivos
- Pós-processamento da máscara (dilatação, suavização temporal, dissolução)
- Compensação de brilho, monitor de FPS e degradação adaptativa
- Popup com status real

**Implementadas, mas não validadas com pessoa real** (o ambiente de teste só tem a câmera falsa do Chromium, sem pessoa)

- Segmentação de uma pessoa real e a qualidade do contorno
- Reconhecimento do gesto a partir dos landmarks reais do MediaPipe
- Aparência da aura e dos raios sobre uma silhueta real (no teste, só flash e partículas ficaram visíveis)

**Pendentes**

- Teste no Meet real com duas contas ([roteiro](docs/TESTES.md#roteiro-manual-no-google-meet-duas-contas))
- Medição de desempenho numa máquina com GPU
- Opção de cobrir o quadro inteiro com o cenário quando invisível (mais robusta a movimento, mas com fundo estático)
- Mover a composição para um worker (`VideoTrackGenerator`)

## Notas

- Modelos: `selfie_segmenter_landscape`, `hand_landmarker` e `face_landmarker` (MediaPipe, Apache 2.0). Eles não vão para o git (`npm run fetch-models`).
- `dist/` e `models/` estão no `.gitignore`.

---

> Projeto pessoal e independente, sem fins comerciais. Não é afiliado, patrocinado nem endossado pelo Google nem pelos detentores dos direitos de Dragon Ball. "Goku" é citado apenas como referência ao gesto; nenhuma imagem, sprite ou som da obra é usado. Os efeitos são gerados por código. O MediaPipe é distribuído pelo Google sob a licença Apache 2.0.

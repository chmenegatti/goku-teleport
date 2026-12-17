# Relatório de testes — v0.2

Data: 2026-12-17. Ambiente: Linux, Node 25.8, Chrome do sistema 159.0.8154.107 e Chromium for Testing 153.0.8010.12 (Playwright 1.66).

## O que foi efetivamente executado

### 1. Checagem de tipos e build

```
npm run typecheck  → TypeScript: No errors found
npm run build      → dist/ pronto (v0.2.0)
```

### 2. Testes unitários (Vitest): 68 de 68 passando

| Arquivo | Cobre |
|---|---|
| `tests/gesture.test.ts` (17) | Reconhecimento do gesto (pose correta, proporção 16:9, inclinação, escala, várias mãos) e **falsos positivos**: mão aberta na testa, punho, só o indicador, "V", dedos de lado, mão invertida, gesto na boca, longe do rosto, sem rosto, landmarks incompletos. Também o efeito da sensibilidade. |
| `tests/stateMachine.test.ts` (13) | **Transições**: ciclo completo, debounce, tolerância de falhas, passos só de tempo, cooldown e rearme, bloqueio sem cenário (gesto e botão), comandos manuais, comandos ignorados durante animação, cenário removido com usuário invisível. |
| `tests/mask.test.ts` (8) | **Segmentação**: dilatação, suavização temporal, cobertura, caixa envolvente, pontos de contorno. **Aplicação do cenário**: dissolução monotônica, reveal 0 e 1 exatos, fundo nunca alterado. |
| `tests/misc.test.ts` (16) | Compensação de iluminação, validação do cenário, desempenho adaptativo, **alternância visível/invisível** no roteiro, normalização das configurações. |
| `tests/hook.test.ts` (14) | **Substituição da trilha**, **preservação do áudio** (identidade do objeto), pedidos só de áudio intocados, sem loop de reprocessamento, **recuperação** (pipeline quebrado → câmera original, exceções, permissão negada propagada), e a trilha processada imitando a câmera (label, settings, applyConstraints, stop, enabled, ended). |

### 3. Ponta a ponta automatizado (`npm run test:e2e`): 33 de 33 passando (4 de 4 rodadas seguidas)

Montagem: Chromium real com `dist/` carregada como extensão. As requisições a `https://meet.google.com/*` são respondidas pelo Playwright com uma página de teste que usa **os mesmos cabeçalhos CSP do Meet** (capturados com `curl` em 2026-12-17: `require-trusted-types-for 'script'` e `script-src 'nonce-…' 'strict-dynamic' …`). A página usa câmera e microfone falsos do Chromium e envia o stream por **RTCPeerConnection (loopback)** a um "participante remoto" na mesma página. O teste lê pixels do vídeo **recebido**.

Verificações:

```
✔ getUserMedia funcionou na página com CSP do Meet
✔ script MAIN instalado antes do getUserMedia
✔ stream tem áudio e vídeo
✔ trilha de áudio original e viva — Fake Default Audio Input
✔ trilha de vídeo expõe label/resolução da câmera — fake_device_0 1280×720
✔ motor MediaPipe carregou no iframe da extensão — ready GPU
✔ pipeline em modo generator (insertable streams)
✔ câmera conectada — 1280×720
✔ popup mostra status da aba do Meet
✔ remoto recebe vídeo / remoto recebe áudio
✔ vídeo recebido está em movimento antes do teletransporte
✔ sem cenário vazio, desaparecer é bloqueado
✔ cenário vazio capturado e validado (cobertura de pessoa 0)
✔ cenário salvo no chrome.storage.local (via content script)
✔ estado INVISIBLE após desaparecer
✔ trilha processada vira o cenário estático (pré-codec) — movimento 0.00
✔ remoto recebe o cenário (movimento cai) — ex.: 0.01 vs antes 3.79 @ 960×540
✔ áudio continua chegando enquanto invisível — bytes 6174 → 15987
✔ trilha enviada mantém 1280×720 / proporção recebida mantida (16:9)
✔ volta a IDLE após reaparecer / remoto volta a receber o vídeo vivo
✔ motor removido é reinjetado e reconecta / vídeo não congelou durante a recuperação
✔ segmentação real roda durante INVISIBLE — IA ~315 ms @ 128×72, composição ~34 ms, 21 fps, nível 3
✔ sem erros de processamento
✔ desativado: vídeo segue fluindo (passthrough)
✔ stop() da trilha encerra pipeline e câmera
✔ fallback: pipeline em modo canvas / remoto recebe vídeo vivo / desaparecer substitui pelo cenário (pré-codec)
✔ fail-safe: sem motor por 8 s, usuário reaparece sozinho
```

As capturas de tela e o log do console ficam em `e2e/out/`.

**Como a substituição foi provada sem uma pessoa:** a câmera falsa não tem ninguém, então a segmentação real devolve máscara vazia, como deveria. Para tornar a substituição observável, o teste liga a opção de depuração `debugFullMask`, que trata o quadro inteiro como "pessoa". Com ela, a trilha enviada ficou parada (movimento 0,00, medido antes do codec) e o lado remoto passou a receber a imagem do cenário (movimento caiu de ~4 para ~0) enquanto a câmera seguia animando. O teste seguinte desliga a opção e confirma que a segmentação real roda sem erro.

O Chrome 159 do sistema expõe `MediaStreamTrackGenerator` e `MediaStreamTrackProcessor` (verificado). A extensão não foi carregada nele, porque o Chrome de marca ignora `--load-extension` desde a versão 137.

### 4. Correções feitas a partir dos testes

- O primeiro E2E acusou "resolução recebida diferente" (640×360). Isso era a rampa de banda do WebRTC, não a extensão: o teste passou a checar a trilha enviada (1280×720) e a proporção recebida.
- A rejeição esperada "motor reconectado" (durante a recuperação) aparecia como erro. Agora é ignorada, e os erros reais somem do status após 15 s sem repetição.
- Ao escrever o caso 17 do roteiro, apareceu o risco de o usuário ficar preso invisível se a extensão fosse recarregada no meio da reunião (popup sem acesso à aba). Foi adicionado um fail-safe: com o motor indisponível por mais de 8 s e o usuário oculto, ele reaparece sozinho. Coberto pelo E2E.
- Instabilidades investigadas nas rodadas repetidas (todas do teste, não da extensão):
  - O padrão sintético da câmera falsa às vezes é segmentado como ~3% "pessoa", acima do limite padrão de 2%, e a validação recusa o cenário (comportamento correto). O E2E usa limite de 10%.
  - A gravação do JPEG no storage é assíncrona: o teste agora espera por ela.
  - Partículas residuais (até 0,9 s após a animação) apareciam na janela de medição: o teste agora espera.
  - O movimento residual no lado remoto vinha do **codec WebRTC** refinando qualidade e resolução quando a imagem para (a saída pré-codec media 0,00). A asserção principal passou a ser a da trilha processada.

## O que NÃO foi testado (limitações declaradas)

- **Meet real com duas contas:** não executado. Não há contas nem pessoa disponíveis neste ambiente. A integração com o Meet de verdade **não está declarada como funcional** até o roteiro abaixo ser cumprido.
- **Pessoa real na câmera:** qualidade da segmentação, reconhecimento do gesto com landmarks reais do MediaPipe, aparência da aura e dos raios.
- **Desempenho com GPU real:** os números acima vêm de renderização por software (headless).
- **Aba em segundo plano por longos períodos:** coberto pelo desenho (pipeline guiado pela câmera), mas não medido.

---

## Roteiro manual no Google Meet (duas contas)

Material: duas contas Google (A e B), dois dispositivos ou dois perfis do Chrome. A conta A usa a extensão. **A verificação vale pelo que B vê.**

### Preparação

1. No perfil A: `npm run build` e carregue `dist/` em `chrome://extensions` (modo desenvolvedor).
2. No perfil A, desligue os efeitos visuais do Meet (desfoque e plano de fundo).
3. Câmera fixa, cenário com algum detalhe (estante, quadro), luz estável.

### Casos

| # | Passo | Esperado em A | Esperado em B (remoto) | OK? |
|---|---|---|---|---|
| 1 | A cria a reunião e B entra | Popup: Meet Conectado, Câmera Conectada (resolução), Detecção verde | Vê e ouve A normalmente | |
| 2 | A fala por 30 s | — | Áudio contínuo, sem cortes | |
| 3 | A clica em **Desaparecer** sem cenário | Aviso "Capture o cenário vazio…", botão desabilitado | Nada muda | |
| 4 | A clica em **Capturar cenário** e sai do quadro | Contagem de 5 s e depois "Cenário capturado" | Vê A saindo e o cenário vazio | |
| 5 | Repetir o 4 **sem** sair do quadro | "Pessoa detectada no cenário…" e cenário não salvo | — | |
| 6 | A faz o gesto (dois dedos na testa) por ~0,5 s | Popup: Detectando → Teletransporte ativado → Desaparecendo → Invisível | Aura, partículas e flash, depois A **some** e só fica o cenário | |
| 7 | A fala enquanto invisível | — | **Ouve A normalmente** | |
| 8 | A se mexe devagar enquanto invisível | — | Nenhuma parte de A visível (ou bordas mínimas e momentâneas) | |
| 9 | A repete o gesto | Reaparecendo → Aguardando gesto | Flash e energia, depois A **reaparece** | |
| 10 | Falsos positivos: A coça a testa, ajeita o cabelo, faz "V", apoia o queixo na mão, acena | Nada dispara | Nada muda | |
| 11 | Botões **Desaparecer** e **Reaparecer** com o gesto desligado | Funcionam | A some e volta | |
| 12 | Intensidade em 0% e repetir o 6 e o 9 | — | Só a dissolução, sem aura nem flash | |
| 13 | A muda para outra aba por 2 min, invisível | — | Continua vendo o cenário, **sem congelar** (relógio ou movimento no fundo) | |
| 14 | A desliga e religa a câmera no Meet | Câmera Desligada → Conectada | Vídeo volta processado | |
| 15 | A troca de câmera nas configurações do Meet (se houver duas) | Nova resolução no popup; cenário fica inválido se a proporção mudar | Vídeo da nova câmera | |
| 16 | A desativa a extensão no switch do popup | "Desativado" | Vídeo normal, sem efeitos | |
| 17 | Em `chrome://extensions`, A recarrega a extensão durante a reunião | — | O vídeo **não trava** (pode ser preciso recarregar a aba para voltar a ter os efeitos) | |
| 18 | Durante 10 min de reunião, anotar o rodapé do popup (fps, composição, IA, nível) | — | Vídeo fluido | |

Registre para cada caso: OK/falha, print da tela de B e, se falhar, o console da aba do Meet (`[goku-teleport]`) e o console do iframe do motor (DevTools → seletor de contexto → `engine.html`).

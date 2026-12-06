# Auditoria do renderer: ruídos, paredes e desempenho

**Data:** 01/11/2026  
**Backend de produção:** Canvas 2D. Nenhuma migração para WebGL foi feita.

## Resumo executivo

- **Desempenho:** o custo dominante reproduzido em terrenos, rios e estradas é a composição do ruído com leituras síncronas de pixels (`getImageData`) da máscara de cobertura e do destino. Foi adicionado um cache LRU, limitado a 32 entradas/16 MiB, que reduz o tempo de renderizações estáticas repetidas na mesma vista. Pan, prévias de terreno e o primeiro render continuam lentos; o problema de interação **não está resolvido**.
- **Paredes:** as linhas internas reproduzidas eram lacunas de antialias entre clips de triângulos da malha, não linhas de debug nem contornos da máscara. A sobreposição de 0,75 pixel de dispositivo na cobertura dos triângulos removeu as lacunas testadas sem alterar a máscara estrutural ou a silhueta externa.
- **Ruídos:** não foram encontrados os PNGs históricos. O gerador e os quatro assets atuais não foram alterados; a causa da perda percebida e a recuperação da aparência anterior **não estão verificadas**.

## Metodologia e ambiente

O benchmark reproduzível está em `/renderer-benchmark.html`; `?quick=1` executa a matriz comparativa no zoom 1. A execução reportada usou Chromium 150 / Electron 43.8.3, Windows x64, viewport de 960 × 640, quatro aquecimentos e doze amostras por célula. Incluiu cena vazia, 1/3 terrenos, prévia/desenho de terreno, 1/3 rios, 1/3 estradas, asset importado, combinações com iluminação, curvas sem ruído, camada oculta e objetos fora do viewport.

Os valores são tempos síncronos de `renderMap` medidos com `performance.now()`. Não representam FPS, conclusão da GPU ou latência física de mouse. Medianas e p95 abaixo comparam a mesma fixture com o cache de composição ignorado e habilitado. O cache só pode ajudar depois de a mesma cena ter sido renderizada na mesma vista.

### Comparação de renderização estática repetida

Valores em milissegundos (`mediana / p95`):

| Fixture | Sem cache | Cache exato | Redução da mediana |
|---|---:|---:|---:|
| 1 terreno | 100,4 / 101,2 | 50,0 / 51,7 | 50,2% |
| 3 terrenos | 306,1 / 352,8 | 150,2 / 156,2 | 50,9% |
| Prévia/desenho de terreno | 100,0 / 104,7 | 100,0 / 101,4 | nenhuma |
| 1 rio | 33,4 / 35,2 | 16,5 / 17,4 | 50,6% |
| 3 rios | 99,8 / 101,9 | 49,8 / 50,6 | 50,1% |
| 1 estrada | 33,3 / 34,0 | 16,5 / 17,4 | 50,5% |
| 3 estradas | 100,0 / 100,5 | 50,0 / 52,1 | 50,0% |
| Terreno + rio + estrada | 166,7 / 167,3 | 83,3 / 84,1 | 50,0% |
| Combinação + iluminação | 166,7 / 170,7 | 83,3 / 84,1 | 50,0% |

Durante pan simulado, as fixtures com caminhos permaneceram em torno do custo sem cache: 1 rio, 33,4 ms; 1 estrada, 33,4 ms; três rios, 100,1 ms; três estradas, 100,0 ms; combinação, 167,0 ms. O terreno único ficou em 100,1 ms com cache (100,1 ms sem); três terrenos, 302,3 ms com cache (318,7 ms sem). As diferenças nessa situação não demonstram ganho consistente. A prévia de terreno ficou em torno de 100 ms nos dois modos: 100,0 ms no desenho, independentemente do cache.

Esses resultados mostram uma redução reproduzível de cerca de metade no rerender estático exato, mas não satisfazem a meta de 16,7 ms por quadro para terrenos, cenas combinadas ou prévias. Mesmo um rio/estrada isolado fica no limite ou acima do orçamento.

## Causa e correção do custo de ruído

`applyNoiseVariation` desenha a máscara e a amostra do ruído e lê pixels da cobertura e do destino antes do loop de composição RGB. No probe de um terreno, a máscara cobriu 805.608 pixels por amostra. As fases de leitura tiveram médias de 44,4 ms (cobertura) e 54,1 ms (destino); o loop de pixels ficou em 1,3 ms e a escrita em cerca de 0,03 ms. Para um rio, as médias foram 15,5 ms (cobertura), 15,1 ms (destino), 1,3 ms (amostra do ruído) e 1,3 ms (loop). Achatamento de curvas e preparo de geometria foram insignificantes nessa fixture. A evidência aponta para sincronização/readback do Canvas, não para excesso de segmentos de Bézier.

O renderer agora guarda o patch `ImageData` já composto para uma revisão de projeto, objeto, transformação de viewport, dimensão do canvas e estado de composição idênticos. O LRU é limitado a 32 entradas/16 MiB; mudanças relevantes de cena, assets, ruído, projeto ou limpeza integral invalidam os dados. Cache de vista não é usado para exportação PNG nem para prévias/overlays transitórios. Reutilização aproximada entre posições de câmera foi rejeitada porque alterava alguns canais de pixels.

**Limite:** o cache evita os readbacks repetidos apenas quando a saída pode ser reutilizada exatamente. Não otimiza a primeira composição, pan/zoom, desenho contínuo ou prévia ativa. A próxima investigação de desempenho deve reduzir ou eliminar os readbacks síncronos sem sacrificar equivalência visual, começando por terreno e prévias.

## Linhas internas das paredes

A reprodução com material sólido encontrou pixels parcialmente cobertos nas bordas internas de triângulos recortados separadamente. A rasterização antialias de cada clip deixava pequenas lacunas ao longo de arestas compartilhadas. O passe de material expande cada clip em 0,75 pixel de dispositivo e volta a restringi-lo pela máscara estrutural original; a malha e o mapeamento do material permanecem intactos.

Regressões pixel-level cobrem paredes Bézier, poligonais e fechadas. Também passaram as verificações existentes de material transparente e exportação PNG em bandas. Uma inspeção visual no navegador, com material sintético, mostrou curvas Bézier, polilinha e parede fechada sem lacunas internas evidentes. Isso não substitui a matriz manual de junções L/T/cruzamento, espessuras, fases de textura, portas/janelas, iluminação e fronteiras de exportação; essa matriz permanece pendente.

## Qualidade dos ruídos

O arquivo de geração mantém sementes determinísticas e geração offline; os quatro padrões atuais têm testes de manifesto/dimensões, continuidade periódica, detalhe multiescala, determinismo no renderer e preservação de alfa. Não há cópia anterior dos PNGs no arquivo local disponível. Portanto:

- não foi possível comparar frequência, contraste, repetição ou detalhe com a versão que o usuário considera anterior;
- o gerador, os parâmetros e os PNGs não foram modificados;
- a causa da mudança percebida é desconhecida e nenhuma restauração de qualidade é declarada;
- a inspeção visual do navegador usou apenas os assets atuais, sem referência lado a lado aprovada.

## Validação

- `tools/scripts/check-js.cmd`: passou após as alterações finais.
- `/tests.html`: **141/141 aprovados**, sem falhas, skips ou pendências; inclui as regressões do cache, seams de paredes, persistência IndexedDB, histórico, caminhos e exportação.
- Benchmark: a matriz rápida descrita acima foi executada; não foram medidos FPS nem latência física. A matriz completa de zoom 0,5/1/2 não foi executada nesta validação.
- Inspeção visual manual no Chromium: fixture sintética de três paredes texturizadas e dois caminhos com ruído; nenhuma lacuna de malha evidente foi observada. Não foi feita uma sessão completa de interação no editor, salvamento/reabertura manual, undo/redo manual ou inspeção visual dos PNGs baixados. A suíte cobre automaticamente persistência, histórico e exportação, mas não substitui essas verificações manuais.
- Console do navegador emitiu o aviso do Canvas sobre leituras repetidas e `willReadFrequently`; o aviso é coerente com a causa medida, mas não é uma medição de latência física.

## Arquivos alterados

- `wwwroot/src/renderer.js`: cache exato de composição do ruído, contadores/fases de diagnóstico, invalidação e cobertura antialias da malha de paredes.
- `wwwroot/src/tests.js`: equivalência pixel-level, limites/invalidação do cache e regressão de seam.
- `wwwroot/renderer-benchmark.html` e `wwwroot/src/renderer-benchmark.js`: matriz comparativa reproduzível.
- `README.md`, `docs/RENDERER-PERFORMANCE.md`, `docs/TEXTURES-WALLS-NOISE.md`, `docs/RENDERER-NEXT-STEPS.md` e `docs/ETAPA-7-PLANO.md`: referências, evidências e limitações.

## Escopo e pendências

- Canvas 2D continua sendo o renderer de produção. Nenhuma alteração foi feita no WebGL experimental.
- A Ferramenta 5 não foi iniciada; a Etapa 7 não foi declarada concluída.
- O desempenho de terreno durante pan/desenho/prévias permanece acima da meta e precisa de uma otimização adicional validada.
- A causa da regressão artística dos ruídos permanece indeterminada sem assets históricos ou referência aprovada.
- A inspeção manual de junções, abertura, iluminação, persistência, histórico e exportação ainda precisa ser concluída antes de qualquer aprovação ampla da matriz visual.

## Continuação da auditoria (01/11/2026)

### Junções texturizadas

A matriz visual anterior revelou um losango de material/fase divergente no patch opaco da junção. `drawWallJunctionPatch` agora deriva o mapeamento do quad terminal da malha da parede representativa e usa o mesmo pattern, escala, rotação e offsets da superfície. O bloqueio existente para parede/camada translúcida foi preservado; `blocksLight` não mudou. A regressão compara o interior do ramo conectado com a mesma parede isolada: 42 pixels internos ficam idênticos; os sete pixels da borda antialiasada variam no máximo um canal.

Reinspeção no Chromium após a mudança: parede reta, L alinhada, T com espessuras diferentes, cruzamento com fases/materiais distintos, L translúcida e parede fechada. Não foi observado novamente o losango interno nas junções opacas. A L translúcida permanece sem patch, conforme a política atual. Esta inspeção é parcial: Bézier/poligonal em combinações adicionais, portas/janelas, movimento do nó, undo/redo, iluminação e PNG dos cenários continuam pendentes; não aprova a matriz universal.

### Ruído e alternativas controladas

Os quatro PNGs atuais foram comparados pixel a pixel com uma reconstrução independente das fórmulas, sementes e contrastes do gerador. Para cada padrão, os 262.144 valores de luminância coincidiram exatamente; alfa é 255. Isso confirma que os PNGs atuais correspondem ao gerador inspecionado, não que correspondam à aparência histórica desejada.

Uma comparação temporária no navegador usou o mesmo contorno/cor de terreno, escala 0,75 e composição de `applyNoiseVariation` para baixa (4/10 células), intermediária (24/56), alta (120/240), multiescala atual, contraste ×0,6/×1,4 e intensidade 0,14/0,42. A imagem multiescala reconstruída coincide com o asset. Nenhuma alternativa foi escolhida ou gravada: sem PNG histórico ou referência visual aprovada, não há critério objetivo para declarar uma delas superior. Não houve alteração dos quatro PNGs, do manifesto ou do gerador.

### Benchmark rápido e validação atual

O harness agora inclui corretamente a fixture de preview de terreno rasterizado, mede a cópia do snapshot separadamente do render da fonte e acumula 300 chamadas de pan por amostra. A execução `?quick=1` cobriu 33 células, zoom 1, duas aquecidas e oito amostras; p95 com oito amostras é uma estimativa grosseira. Ambiente: VS Code Chromium 150.0.7871.250 / Electron 43.8.3, Windows x64, canvas 960 × 640. Tempos em ms, mediana / p95, sempre `cache bypass` / `editor cache`:

| Cenário | Sem cache | Cache do editor |
|---|---:|---:|
| 1 terreno, primeiro render | 235,4 / 252,5 | 234,5 / 250,0 |
| 1 terreno, estático | 99,6 / 101,1 | 50,8 / 52,4 |
| 3 terrenos vetoriais, pan | 336,0 / 349,4 | 312,1 / 333,5 |
| 3 terrenos vetoriais, zoom | 300,7 / 301,2 | 319,6 / 335,4 |
| Preview com 3 terrenos vetoriais, ruído completo | 402,0 / 446,4 | 249,9 / 252,1 |
| Preview com 3 terrenos vetoriais, ruído adiado | 316,4 / 347,3 | 152,2 / 163,3 |
| Preview de 3 terrenos rasterizados, ruído completo | 103,7 / 116,8 | 102,5 / 112,5 |
| Preview rasterizado, ruído adiado | 0,1 / 0,2 | 0,1 / 0,2 |
| Preview de rio, ruído completo → adiado | 33,3 / 34,6 → 0,0 / 0,2 | 33,4 / 35,6 → 0,0 / 0,1 |
| Preview de estrada, ruído completo → adiado | 33,6 / 34,6 → 0,0 / 0,1 | 32,9 / 37,4 → 0,1 / 0,1 |
| 3 rios, estático → pan | 100,0 / 103,0 → 100,5 / 101,8 | 50,3 / 50,4 → 100,1 / 102,1 |
| 3 estradas, estático → pan | 100,0 / 101,4 → 98,5 / 104,8 | 50,0 / 51,5 → 100,0 / 101,1 |
| Terreno + rio + estrada, estático → pan | 166,9 / 169,5 → 169,0 / 185,0 | 83,3 / 86,6 → 169,4 / 183,4 |
| Combinação com iluminação, estático | 166,7 / 166,9 | 83,6 / 85,2 |

O pan por snapshot produziu valores arredondados abaixo de 0,01 ms por quadro (limite de resolução do harness), com cópia medida em até 0,1 ms. A medição de `drawPanPreviewFrame` é Canvas submission síncrona, não FPS nem latência física; o custo de renderizar uma cena para preparar a fonte do benchmark não ocorre no início do gesto real, que copia o canvas já exibido. O cache exato reduz rerender estático, mas não pan/zoom de conteúdo vetorial nem preview vetorial de terreno; a meta de 16,7 ms não foi atingida nesses casos. O adiamento ajuda previews rasterizadas e de caminhos, mas o preview vetorial de terreno ainda excede muito o orçamento.

Este quick run não substitui a matriz completa nos zooms 0,5/1/2 nem um A/B pareado com a revisão anterior. Os números históricos em seções anteriores permanecem baselines separados; não devem ser tratados como comparação controlada idêntica.

`tools/scripts/check-js.cmd` passou e `/tests.html` concluiu **144/144 aprovados**, sem falhas, skips ou pendências. Persistência, histórico e exportação PNG tiveram cobertura automatizada, inclusive IndexedDB real, parede em fronteira de mosaico, renderização em múltiplas escalas e bandas. Salvamento/reabertura, undo/redo e inspeção de PNG não foram repetidos manualmente nesta continuação. O incremento 3 permanece bloqueado; Ferramenta 5 e WebGL de produção não foram iniciados.

Arquivos alterados nesta continuação: `wwwroot/src/renderer.js`, `wwwroot/src/tests.js`, `wwwroot/src/renderer-benchmark.js`, `wwwroot/renderer-benchmark.html`, `docs/RENDERER-AUDIT-2026-11.md`, `docs/RENDERER-PERFORMANCE.md`, `docs/TEXTURES-WALLS-NOISE.md`, `docs/RENDERER-NEXT-STEPS.md` e `docs/ETAPA-7-PLANO.md`. As alterações de `wwwroot/src/app.js` descritas no histórico da sessão continuam presentes; não foram reeditadas nesta etapa.

## Auditoria técnica geral: primeiro ajuste de interação (01/11/2026)

A inspeção do ciclo de ponteiro confirmou trabalho redundante na ferramenta de caminho livre: cada amostra coalescida reconstruía o preview a partir de toda a lista de pontos, embora o quadro fosse agendado separadamente por `requestAnimationFrame`. O preview agora é normalizado durante `render()`, uma vez por quadro agendado; os pontos coletados, a rasterização final e o formato persistido não mudaram. `normalizePointsToBounds` também removeu quatro arrays temporários e o spread do cálculo de limites, além de evitar limite de argumentos para traçados longos.

Microbenchmark sintético em Chromium 150 / Electron 43.8.3, viewport 960 × 640, sete repetições sem aquecimento, com uma lista fixa de 4.000 pontos: algoritmo anterior, 35,2 ms/120 reconstruções; novo helper, 4,7 ms/120 reconstruções e 0,4 ms/8 reconstruções. Isso mede somente construção geométrica, sem dispatch real do ponteiro, Canvas, rasterização, GPU ou latência física. Não é uma alegação de FPS ou ganho end-to-end.

Um probe separado de renderização estática sem ruído e sem iluminação encontrou medianas/p95 de 0,1/0,1 ms para uma estrada, 0,1/0,2 ms para três estradas, 0,1/0,1 ms para um rio, 0,1/0,3 ms para três rios, 0,2/0,3 ms para uma parede reta e 1,1/1,3 ms para três paredes Bézier. O cenário não cobre interação completa e não atribui toda a lentidão relatada à rasterização estática. Ruído, preview de terreno, movimento de nós de parede e latência real ainda precisam ser medidos separadamente.

### Baseline stage 5.5 coletado

Chromium 150 / Electron 43.8.3, Windows x64, viewport 960 × 640, mapa 2.400 × 1.800, zoom 0,55. Cada cenário executou três repetições, com cinco aquecimentos e vinte amostras medidas por repetição (60 amostras); a câmera mudou a cada quadro. Os valores medem submissão síncrona de `renderMap`, não GPU ou interação física.

| Cenário | Objetos | Mediana / p95 / p99 (ms) | Cache estimado (MiB) | Imagens decodificadas |
|---|---:|---:|---:|---:|
| Simples | 60 | 0,2 / 0,4 / 0,5 | 0,00 | 0 |
| 25 assets | 85 | 0,3 / 0,4 / 0,6 | 0,09 | 6 |
| 100 assets | 160 | 0,6 / 0,8 / 1,0 | 0,41 | 26 |
| 250 assets pequenos | 310 | 0,5 / 0,7 / 0,7 | 1,13 | 72 |
| 4 assets 2.048² | 28 | 0,1 / 0,3 / 0,5 | 64,00 | 4 |
| 24 luzes | 84 | 0,7 / 1,0 / 1,2 | 0,06 | 0 |
| 24 luzes + 180 paredes | 284 | 1,2 / 3,5 / 4,0 | 0,12 | 0 |
| 100 assets + 24 luzes + 100 paredes | 304 | 1,1 / 1,3 / 1,4 | 1,77 | 26 |
| 100 assets + 24 luzes + 180 paredes | 424 | 1,5 / 1,8 / 2,2 | 1,80 | 26 |
| 250 assets + 48 luzes + 260 paredes | 778 | 2,6 / 3,0 / 3,5 | 4,76 | 72 |

No último cenário, `drawLighting` somou 94,3 ms nas 60 amostras e chegou a 16,5 ms em uma amostra; no cenário de 24 luzes e 180 paredes, o máximo foi 13,2 ms. Os 64 MiB dos quatro assets grandes são a estimativa dos bitmaps ativos, não uma medida de memória total do processo. O benchmark distribui objetos sobre o mapa, portanto sua contagem não equivale à quantidade efetivamente visível em cada quadro. Ele é uma linha de base de pan sintético e não substitui profiling de eventos, arraste de nós ou mudanças topológicas.

A regressão adicionada verifica geometria normalizada e limites com 20.000 pontos. `tools/scripts/check-js.cmd` passou; `/tests.html` concluiu **145/145 testes**, sem falhas. Um smoke test no navegador desenhou um rio livre com 100 movimentos do ponteiro; o canvas mudou, undo ficou disponível e nenhum alerta foi exibido. Os dois projetos descartáveis criados no teste foram removidos. Isso não é uma comparação de qualidade visual nem uma sessão prolongada. A auditoria ampla segue incompleta: inventário integral do projeto, perfil de interação real, benchmark integral, memória, persistência/exportação manual e matriz visual continuam pendentes. Não iniciar novas funcionalidades nem declarar a base estabilizada.

Arquivos alterados neste incremento: `wwwroot/src/geometry.js`, `wwwroot/src/app.js`, `wwwroot/src/tests.js`, `docs/RENDERER-PERFORMANCE.md` e `docs/RENDERER-AUDIT-2026-11.md`.

## Coalescimento de renders de controles (05/11/2026)

O primeiro incremento de desempenho substitui renders síncronos de handlers `input` de cor do pincel/caminho, opacidade/escala do caminho, tamanho da borracha, ruído, borda do caminho, iluminação ambiente e dia/noite pelo scheduler `requestAnimationFrame` já existente. Estado e controles continuam sendo atualizados no próprio evento; autosave e histórico mantêm suas semânticas. Um render imediato cancela o frame visual pendente, e a reinicialização do editor também o cancela. Não foram alterados dados persistidos, pixels do renderer, ruído, blend ou rasterização de caminhos.

No Chromium 150 / Electron 43.8.3, um mapa sintético vazio de 1.400 × 1.000 recebeu 10 eventos de cor no mesmo task: 10 solicitações, 9 coalescidas, 1 execução agendada e 1 chamada `renderMap` (0,2 ms para esse mapa vazio). Antes da alteração, cada handler executava `render()` diretamente; portanto, o baseline de submissões para o mesmo burst seria 10. Um segundo probe intercalou três eventos com um comando de zoom imediato e confirmou uma única renderização, um cancelamento de frame pendente e nenhuma duplicação. A comparação 10→1 é contagem de submissões, não benchmark pareado de latência; não demonstra que o custo de um render individual diminuiu nem que mapas reais ficaram fluídos.

Foi adicionada regressão automatizada do scheduler para coalescimento, leitura do valor final e cancelamento. `/tests.html` passou **156/156** e `tools/scripts/check-js.cmd` passou. O projeto sintético foi removido. Não foi feita inspeção visual manual de mapa preenchido, PNG, save/reopen ou undo/redo; não havia projeto real do usuário disponível. Custos de rasterização por mudança de cor, readbacks de ruído, preview/blend vetorial e custo integrado de iluminação/histórico continuam sem intervenção neste incremento. O gate de terreno não mudou: **Etapa 7.4.0.3 permanece bloqueada; Etapa 7.4.0.4 não foi iniciada.**

### Recoloração de caminho livre

Não foi feita otimização de cor isolada: `updateObject()` classifica `color` como campo que altera o raster de caminhos livres com `pathRaster`; `rasterizePathObject()` regenera os PNGs. O rasterizador compõe o estilo completo em cada canvas de 512 × 512 e persiste os pixels em PNG, portanto a cor já está incorporada aos tiles. O teste existente `caminho livre rasteriza em tiles persistentes sem perder sua geometria original` confirma que mudar a cor gera PNGs diferentes. Ignorar essa rasterização deixaria render/export com a cor antiga; separar a cor exigiria alterar a representação persistida, proibida neste escopo. Nenhuma comparação temporal foi feita porque não há alternativa compatível que preserve os pixels.

### Perfis sintéticos ainda não otimizados

Os diagnósticos anteriores usaram projetos sintéticos e não o mapa do usuário. Uma cena de 234 objetos (192 paredes, 32 luzes, 10 caminhos ruidosos) durante arraste real do ponteiro produziu 19 renders e 706 ms acumulados, com máximo de 64,1 ms. A fase aninhada `noiseDestinationReadback` somou 375,8 ms em 120 leituras; a composição processou 1.286.016 pixels. Fases aninhadas não devem ser somadas ao tempo total do renderer. O código já reutiliza um canvas de readback de destino limitado por bytes; cada região exata diferente ainda exige leitura dos pixels. Nenhuma alteração de buffers/composição foi feita sem alternativa com equivalência exata e resultado pareado.

Em outra fixture de terreno sintética, sem ruído e com 12 frames, preview com smart blend mediu mediana 13,9 ms / p95 22,8 ms / máximo 26 ms; sem blend, 9,8 / 13,1 / 14,1 ms. A amostra pequena não confirma que o blend domine mapas reais. Um probe de 12 alternâncias dia/noite mediu renders completos em 18,2 ms mediana / 27,7 ms p95 / 47,6 ms máximo; `drawDayNight` ficou em 0,5–2,9 ms, e a reconstrução de máscara provocada por ângulo em 2,4–2,9 ms. A composição completa pesa mais nesses samples, então a iluminação não foi reescrita. Um probe separado de 30 alterações de cor do pincel mediu mediana de 12,8 ms / p95 de 26 ms / máximo de 29,6 ms; não é comparável diretamente ao probe posterior do scheduler em mapa vazio. Nenhuma dessas fixtures reproduz ou resolve a lentidão extrema do mapa real.

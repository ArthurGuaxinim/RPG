# ATLAS — Etapa 7.4.0: relatório de auditoria

**Atualizado:** 06/11/2026  
**Renderer de produção:** Canvas 2D  
**Escopo deste ciclo:** baseline 7.4.0.1, implementação/validação da composição de ruído 7.4.0.2 e correção focada do cold miss em terrenos ruidosos na 7.4.0.3.

## Progresso

| ID | Problema | Diagnóstico | Implementação | Testes | Validação visual | Benchmark | Situação |
|---|---|---|---|---|---|---|---|
| 7.4.0.1 | Baseline | Baseline medido; limitações abaixo | — | 145/145 aprovados | Não realizada neste ciclo | Medições síncronas por cenário; componentes parcialmente isolados | Diagnóstico concluído |
| 7.4.0.2 | Composição de ruído | Leituras síncronas dominavam; uma leitura redundante foi removida | Máscara combinada com `destination-in`; fórmula visual preservada dentro de 1 nível RGB | 146/146 aprovados | Comparação lado a lado aprovada; alfa idêntico | Mediana 33,4 → 11,4 ms em execução pareada; repetição posterior 11,1 ms | Validação manual aprovada |
| 7.4.0.3 | Terrenos | Fallback ruidoso por tile escrevia fora do clip e era misturado com tiles residentes durante pressão/evicção | Bypass de camada inteira quando o working set não cabe; composição ruidosa regional só após todos os tiles visíveis estarem prontos | 161/161; pressão LRU e exportação após evicção cobertas; persistência/PNG automatizados | Comparação sintética direta/regional 0,5×/1×/2× repetida; diferenças RGB não aprovadas; smoke test adicional em mapa raster real; fixture real vetorial e matriz manual completas pendentes | Usuário relata melhora significativa de fluidez (qualitativa; sem benchmark novo) | Parcialmente corrigida; bloqueada por diferenças RGB residuais e validação manual incompleta |
| 7.4.0.4 | Caminhos livres | Preview agendado por quadro; raster final agora reutiliza canvas de trabalho | Incremento isolado; raster PNG igual à referência por tile | Suíte anterior: 161/161 | Smoke visível de gesto real, Canvas 2D, Undo/Redo, salvar/reabrir e validação de PNG concluído nesta retomada | A/B sintético e smoke operacional | Validação operacional concluída no escopo exercitado; download físico não confirmado |
| 7.4.0.5 | Rios e estradas | Renderização vetorial com ruído medida | Nenhuma otimização iniciada | Sem alteração/teste automatizado | Perfil sintético atual de 80 pontos; sem inspeção visual de resultado | Perfil pareado por first render, pan, zoom e preview | Baseline complementar medido; sem otimização justificada por esta amostra |
| 7.4.0.6 | Desempenho das paredes | Render, atualização topológica e movimento local/global medidos | Não iniciada | 145/145 incluem regressões de topologia | Não realizada neste ciclo | Matriz 50/200/600 paredes | Não iniciado |
| 7.4.0.7 | Emendas internas das paredes | Correção anterior preservada; matriz completa pendente | Não iniciada | Testes de seam existentes aprovados na suíte | Matriz visual completa pendente | Não iniciado | Não iniciado |
| 7.4.0.8 | Qualidade dos ruídos | Referência histórica confiável indisponível | Não iniciada | Cobertura determinística existente | Comparação histórica indisponível | Não iniciado | Não iniciado |
| 7.4.0.9 | Culling e regiões visíveis | Fixture 3 visíveis / 3 fora de tela medida | Não iniciada | — | — | Custo e pixels processados registrados | Não iniciado |
| 7.4.0.10 | Workers e OffscreenCanvas | Não avaliado | Não iniciada | — | — | — | Não iniciado |
| 7.4.0.11 | GPU e WebGL | Migração não autorizada; sem prova de conceito | Não iniciada | — | — | — | Não iniciado |
| 7.4.0.12 | Regressão integrada | Não executada como matriz integrada | Não iniciada | Suíte geral aprovada | — | — | Não iniciado |
| 7.4.0.13 | Documentação | Este baseline foi registrado; documentação final continua pendente | Parcial | — | — | — | Não iniciado |

## Ambiente e interpretação

As medições históricas desta auditoria foram feitas localmente em Chromium 150 / Electron 43.8.3, Windows x64. Nos probes diretos, o viewport e o canvas eram 960 × 640; os mapas de terreno/caminho tinham 1.800 × 1.200, zoom base 1, Canvas `willReadFrequently: true`, cinco aquecimentos e trinta amostras medidas. A validação atual da 7.4.0.3 usou o contexto padrão da aplicação (`willReadFrequently: false`), cinco aquecimentos e trinta amostras por caminho. As diferenças de atributos de contexto são explicitadas em cada seção e não são comparadas como se fossem uma mesma configuração.

Os percentis de renderização são calculados sobre 30 amostras; p99 é, na prática, próximo do máximo e não deve ser interpretado como estimativa estável de cauda. As fases de renderer são médias acumuladas por chamada; fases internas são inclusivas e **não devem ser somadas** para reconstruir o tempo total. Os tempos medem JavaScript síncrono e submissão ao Canvas, não conclusão da GPU, FPS ou latência física do ponteiro. O rasterizador assíncrono inclui o tempo aguardado de desenho e codificação PNG.

`estimatedCacheBytes` é uma estimativa dos caches do renderer, não da memória total do processo, dos canvases transitórios ou da GPU. O benchmark de Stage 5.5 registrou `performance.memory` quando disponível, mas variação de heap entre amostras não é uma medição de vazamento.

## Baseline: ruído, materiais e caminhos

Os objetos de ruído usaram pattern local `transition-erosion` (512 × 512), exceto os cenários de terreno texturizado, que usaram `terrain-grain` (512 × 512). Objetos visíveis por quadro foram contados pelo contador de desenho, após o culling do viewport.

| Cenário | Objetos / visíveis | Condições | Pixels com ruído por render | Mediana / p95 / p99 (ms) |
|---|---:|---|---:|---:|
| Rio Bézier, ruído desligado | 1 / 1 | 4 pontos, largura 48, textura stone, zoom 1 | 0 | 0,1 / 0,3 / 0,4 |
| Mesmo rio, ruído 0,3 | 1 / 1 | Fixture idêntica; cache de composição ignorado | 78.400 | 7,4 / 10,1 / 10,6 |
| Caminho livre com ruído | 1 / 1 | 80 pontos, 420 × 180, largura 48, zoom 1 | 68.992 | 33,3 / 34,1 / 34,6 |
| Rio com ruído | 1 / 1 | 80 pontos, 420 × 180, largura 48, zoom 1 | 68.992 | 33,4 / 39,7 / 41,2 |
| Estrada com ruído | 1 / 1 | 80 pontos, 420 × 180, largura 48, zoom 1 | 68.992 | 33,4 / 34,5 / 34,5 |
| Terreno com ruído em pan | 1 / 1 | 380 × 190, ruído 0,28, zoom 1 | 81.452 | 99,9 / 102,8 / 105,1 |
| Terreno com ruído em zoom | 1 / 1 | zoom alternado 0,5 / 0,75 / 1 / 1,5 / 2 | 129.148 | 100,9 / 113,3 / 127,4 |
| Três materiais de terreno em pan | 3 / 3 | grass, sand e stone; ruído 0,28; zoom 1 | 222.839 | 97,9 / 317,5 / 332,3 |
| Terreno + estrada + parede + luz | 4 objetos no documento; 3 geometria visível | Ruído nos materiais; uma luz ativa; zoom 1 | 135.712 | 39,5 / 46,3 / 47,7 |

No rio pareado, a única variável alterada foi a intensidade do ruído. A mudança de 0 para 0,3 elevou a mediana de 0,1 para 7,4 ms no mesmo viewport. Isso comprova o custo do passe de ruído nessa fixture; não generaliza o valor para todas as dimensões.

No caminho livre com 80 pontos e ruído, as médias instrumentadas foram: máscara `noiseCoverageReadback` 14,2 ms; amostra `noisePatternReadback` 1,5 ms; destino `noiseDestinationReadback` 16,1 ms; loop `noisePixelComposite` 1,5 ms; `applyNoiseVariation` 33,3 ms. No terreno com um objeto em pan: máscara 43,1 ms; padrão 0,5 ms; destino 54,2 ms; loop 1,7 ms. Os números são médias de fases coletadas durante 35 renders (incluindo os cinco aquecimentos) e apresentam variabilidade nativa do Canvas; as leituras síncronas são a parcela dominante observada.

O caso combinado teve média de iluminação `drawLighting` de 0,069 ms por render, enquanto a composição de ruído permaneceu dominante. Uma luz e uma parede não representam cargas grandes de iluminação.

## 7.4.0.2 — otimização da composição de ruído

A causa confirmada era a leitura síncrona separada da máscara de cobertura. `applyNoiseVariation` agora aplica a máscara ao canvas da amostra com `globalCompositeOperation = "destination-in"` e lê uma única imagem que já contém o alfa combinado. A leitura do destino permanece, preservando a aplicação do efeito sobre o conteúdo previamente composto. O padrão, a cobertura vetorial e o cache de composição não foram substituídos; formato de projeto e exportação não mudaram.

**Comparação visual/pixel:** a máscara composta pode quantizar os canais RGB do padrão em pixels parcialmente transparentes (um probe intermediário registrou até 39 níveis no buffer do padrão). No resultado final, a intensidade do ruído é também multiplicada pelo alfa; com o PNG `terrain-grain` e uma curva antialiasada, a comparação completa encontrou diferença máxima de **1 nível RGB** e nenhum delta de alfa. Uma regressão automatizada reproduz a fórmula anterior com pattern real, curva, destino parcialmente transparente, opacidade e tint; exige alfa idêntico e delta de cor máximo de 1. A inspeção lado a lado da referência e do novo resultado não mostrou diferença visual perceptível.

**Benchmark pareado:** Chromium 150 / Electron 43.8.3, Windows x64; viewport 960 × 640; mapa 1.800 × 1.200; caminho com 80 pontos em 420 × 180, largura 48, ruído `terrain-grain` (512 × 512), zoom 1, `willReadFrequently: true`, cache exato ignorado. Com três aquecimentos e oito amostras, a mediana caiu de **33,4 ms** para **11,4 ms** (**65,9%**); o máximo observado caiu de 36,2 ms para 16,8 ms. Essa amostra curta não é usada para inferir p95/p99. Uma repetição posterior, com cinco aquecimentos e trinta amostras, mediu **11,1 / 15,1 / 16,5 ms** (mediana/p95/p99). A comparação pareada curta é a base da redução; os percentis posteriores são uma caracterização independente.

Na repetição de 30 amostras, as fases médias por render foram: composição da máscara `noiseCoverageMaskComposite` **3,02 ms**; leitura da amostra `noisePatternReadback` **1,69 ms**; leitura do destino `noiseDestinationReadback` **3,68 ms**; loop `noisePixelComposite` **2,41 ms**; `applyNoiseVariation` **10,86 ms**. As fases internas são inclusivas e variam entre renders; não devem ser somadas para reconstruir o total. A operação removida (`noiseCoverageReadback`) não ocorre mais.

**Testes e limites:** `check-js.cmd` passou; `/tests.html` passou **146/146**, incluindo cache e invalidação, pan/zoom, exportação PNG, preview, terreno, caminho e preservação de transparência. A nova regressão compara a composição com a fórmula de referência e cobre pixels antialiasados/translúcidos. A comparação visual manual lado a lado foi aprovada. O passe ainda lê o destino e pode ultrapassar 16,7 ms em caudas curtas; a subetapa demonstra redução reproduzível, não garante orçamento de 60 FPS em todos os cenários. O cache quente, rasterização final e medição de latência física não foram reavaliados aqui.

**Situação 7.4.0.2:** Validação manual aprovada. **Próxima subetapa autorizada: 7.4.0.3 — desempenho dos terrenos durante pan e zoom.**

## 7.4.0.3 — diagnóstico inicial de terrenos e identificação de gargalo maior

O probe usou a configuração efetiva de contexto do aplicativo (`canvas.getContext("2d")`, sem `willReadFrequently`), viewport 960 × 640, mapa 1.800 × 1.200, zoom 1, três strokes orgânicos de 340 × 150 com materiais grass/sand/stone, opacidade 0,84 e pattern local `terrain-grain`. Pan quente teve doze amostras depois de cinco aquecimentos; o cache de tiles foi limpo antes de medir cada fixture. A medição de zoom foi feita em contexto `willReadFrequently: true` e por isso não é reportada como benchmark de produção.

| Fixture de pan | Cache | Primeiro render frio | Mediana de 12 pans quentes | Máximo quente | Tiles residentes |
|---|---|---:|---:|---:|---:|
| 1 terreno com ruído | Vetorial direto | 234 ms | 183 ms | 201,1 ms | 0 |
| 1 terreno com ruído | Tiles | 266,9 ms | abaixo da resolução útil (~0,1 ms) | 0,2 ms | 4 / 4,55 MiB |
| 3 terrenos com ruído | Vetorial direto | 780 ms | 530 ms | 590,8 ms | 0 |
| 3 terrenos com ruído | Tiles | 1.078,9 ms | abaixo da resolução útil (~0,1 ms) | 0,1 ms | 4 / 6,02 MiB |

O cache de tiles comprovou ganho líquido enorme durante pan quente, mas a construção inicial ficou muito acima de 16,7 ms. Em uma comparação fria controlada de três terrenos, sem ruído o desenho direto levou **355,5 ms** e a construção dos tiles **351,4 ms**; com ruído, foram **789,9 ms** e **1.093,8 ms**, respectivamente. A cache construiu quatro tiles e rasterizou sete instâncias de strokes para três objetos, pois os strokes podem cruzar limites de tiles. A memória estimada permaneceu abaixo do orçamento de 48 MiB, mas isso não reduz o bloqueio de thread principal.

Na execução fria com tiles e ruído, sete chamadas de composição de ruído consumiram em média **96,7 ms cada**; `noiseCoverageMaskComposite` teve média **59,8 ms** e `noiseDestinationReadback` **35,2 ms** por chamada. Sem ruído, a fase inclusiva `getPattern` consumiu 349,4 ms em sete chamadas; com ruído, 399,7 ms em catorze chamadas. As fases são inclusivas e variáveis; não se deve somá-las ao tempo total. Elas apontam como alvos comprovados a composição de ruído em cada tile e o preparo/criação de padrões durante a construção, mas não isolam o custo interno de cada API Canvas. A invalidação após uma edição de stroke ainda precisa ser medida; não se afirma que o probe frio reproduz exatamente a latência de um gesto de edição.

**Comparação visual:** no contexto 2D padrão do produto, direct vs tiles com ruído teve alfa idêntico e diferença zero em zoom 1; zoom 2 teve delta máximo 2 em 371 canais. Em contextos de teste `willReadFrequently: true`, a mesma comparação apresentou até 5 níveis e milhares de canais diferentes, inclusive sem ruído. Como [app.js](../wwwroot/src/app.js) cria o contexto sem essa opção, esses resultados não são evidência de divergência visual do caminho de produção; validadores de pixels devem manter os atributos de contexto equivalentes.

**Atualização da investigação (2026-11-01):** `makeTile` cria canvases procedurais de 96 × 96 com base opaca; a preparação genérica, contudo, desenhava cópias espelhadas e executava leituras/escritas intermediárias. Foi adicionado um caminho por pixels somente para essa fonte explicitamente marcada como opaca e com dimensões até 128 × 128. Texturas semitransparentes, assets e fontes maiores continuam no caminho anterior: os protótipos não preservaram precisamente a saída ou foram mais lentos para esses casos. A nova regressão compara a preparação otimizada com a referência genérica e exige igualdade de todos os canais.

No Chromium 150 / Electron 43.8.3, Windows x64, doze amostras alternadas e com cache limpo por amostra, a preparação de um canvas procedural 96 × 96 caiu de **14,0 ms** para **3,4 ms** de mediana (**75,7%**); a diferença máxima foi **0** em todos os canais. O conjunto de teste também passou pelo teste existente de tiles de terreno: editar um stroke invalidou apenas a região atingida, o tile foi reconstruído e a região distante continuou em cache. `check-js.cmd` passou e `/tests.html` passou **146/146**.

### Histórico do bloqueio e correção 7.4.0.3 (2026-11-01)

A comparação anterior, no contexto padrão (`willReadFrequently: false`), mediu **69,1 ms** de mediana para desenho direto e **132,0 ms** para cold tiles com `terrain-grain` a 0,28. O tile builder repetia a rasterização e a composição de ruído a cada interseção stroke/tile; houve seis chamadas a `applyNoiseVariation` em tiles contra três no caminho direto. A saída tinha alfa idêntico, mas delta RGB máximo de **7** em **79 canais**. A tentativa experimental de tiles maiores foi descartada porque ampliou a divergência visual.

A correção não altera dados persistidos: quando há um stroke de terreno com pattern e ruído ativo (exceto o preset `scattered`, que não usa esse passe), `drawTerrainLayerTiles` abandona os tiles da camada e usa o caminho direto. Terrenos sem ruído continuam no cache seletivo. A exportação PNG já solicita desenho direto e não foi alterada. A causa do custo redundante foi confirmada; a solução escolhida evita a recomposição por interseção, em vez de tentar compartilhar máscaras/pixels com semântica de composição diferente.

**A/B repetido:** Chromium 150.0.7871.250 / Electron 43.8.3, Windows x64; viewport 960 × 640, mapa 1.800 × 1.200, zoom 1, Canvas 2D padrão (`willReadFrequently: false`), tiles de 512 px, três strokes de 340 × 150 com cinco pontos, pincel orgânico de 64 px, opacity 0,84, roughness 0,35, softness 2, materiais grass/sand/stone e pattern local `terrain-grain`. O caso ruidoso usou 0,28 em todos os strokes; cache limpo antes de cada cold sample; dez amostras alternadas por condição. Com dez amostras, o p95 nearest-rank coincide com o máximo observado.

| Caminho | Mediana / p95 / máximo (ms) | Trabalho/resultado |
|---|---:|---|
| Direto, com ruído | 94,75 / 106,7 / 106,7 | 3 composições de ruído e 3 readbacks do destino |
| Automático, com ruído | 97,05 / 100,9 / 100,9 | Bypass de tiles; 3 composições; nenhuma reconstrução de tile |
| Direto, sem ruído | 17,9 / 31,4 / 31,4 | Sem tiles |
| Tiles frios, sem ruído | 12,95 / 20,1 / 20,1 | 4 misses/reconstruções; 7 rasterizações stroke/tile |
| Ruído, mesma viewport aquecida | 58,2 / 62,3 / 62,3 | 3 hits de composição; ainda rasteriza a geometria |
| Ruído, pan com viewport mudando | 67,65 / 78,8 / 78,8 | 3 composições; sem hits da composição e sem tiles |
| Sem ruído, pan com tiles aquecidos | <0,1 / 0,2 / 0,2 | 4 hits de tiles por quadro |

O fallback ruidoso ficou **2,4%** acima do desenho direto na mediana do novo A/B e removeu a antiga construção de tiles mais lenta. Os resultados antigos e novos são dados efetivamente medidos; os números variam com o Canvas e não devem ser interpretados como latência física ou FPS. A preparação/composição do ruído no render frio levou 62,69 ms (direto) e 63,29 ms (fallback), distribuídos em três chamadas; a fase de leitura do destino somou 49,88 ms e 50,85 ms, respectivamente. A leitura da amostra ocorreu três vezes por render. Fases internas são inclusivas.

**Memória estimada:** no-noise tile cache residente: **6.310.144 bytes** (6,02 MiB), com estimativa total de caches de **6.863.104 bytes** (6,55 MiB). No fallback ruidoso não houve tiles residentes; o cache geral estimado foi **4.747.264 bytes**. No render ruidoso aquecido, três resultados de composição ocuparam **805.608 bytes** (0,77 MiB), com estimativa total de **5.552.872 bytes** (5,29 MiB). São estimativas do renderer, não do processo, GPU ou canvases transitórios.

**Pixels e inspeção visual:** depois de uma renderização direta de aquecimento no mesmo canvas/contexto padrão, o fallback automático foi exatamente igual à referência direta em zoom 1 e 2: delta máximo **0**, zero canais divergentes e alfa idêntico. A comparação manual lado a lado em zoom 1 não mostrou diferença perceptível nem emendas. Há uma ressalva ainda não explicada: no mesmo fixture, a primeira renderização direta e a segunda renderização direta diferiram em até **5** níveis em **91.560 canais** (primeiro ponto divergente em 158,82); o controle sem ruído foi estável, e um contexto `willReadFrequently: true` também foi estável. Portanto, a causa dessa transição do primeiro render no contexto padrão não foi isolada; a igualdade pós-aquecimento não prova equivalência do primeiro frame frio.

**Testes:** `check-js.cmd` passou; `/tests.html` passou **147/147**. A nova regressão usa o contexto padrão, três materiais, intensidades distintas, um stroke que cruza fronteiras, zoom 1/2, confirma o bypass e a igualdade pixel a pixel após aquecimento, e confirma hits do cache quente de composição. A suíte mantém os testes existentes de invalidação seletiva, histórico, serialização, reabertura e exportação PNG. A inspeção manual side-by-side foi feita para a fixture; não houve teste manual de pan prolongado.

### Retomada da 7.4.0.3 — cache regional incremental (2026-11-02)

Esta seção substitui o status e as medições de pan/fallback registrados em 01/11. As seções anteriores permanecem como histórico das tentativas.

**Causas e correções.** O cold miss síncrono recompunha ruído para cada interseção stroke/tile. A preparação agora acontece uma região por tarefa ociosa; o primeiro quadro mantém o desenho direto, tiles disponíveis são reutilizados e somente regiões ausentes recebem fallback direto durante a preparação. Tiles ruidosos têm variantes LRU por região e resolução; a posição da câmera não participa da chave. A edição invalida seletivamente regiões afetadas. A resolução continua fazendo parte da variante raster para não escalar uma imagem de baixa resolução em zooms diferentes, o que produziu divergências visíveis acima da tolerância nos probes.

A divergência fria do caminho direto foi reproduzida antes da alteração e deixou de ocorrer após copiar o recorte do destino para um canvas reutilizável de leitura (`willReadFrequently: true`) antes do `getImageData`; o canvas de apresentação continua no contexto padrão (`willReadFrequently: false`). O teste determinístico agora exige igualdade entre o primeiro e o segundo desenho direto em zoom 0,5×, 1× e 2×, com alfa idêntico. A evidência isola a leitura do canvas visível como gatilho; o mecanismo interno de troca de backend do Chromium não é observável e permanece uma explicação técnica, não uma afirmação sobre implementação interna.

**Benchmark A/B.** Chromium 150.0.7871.250 / Electron 43.8.3, Windows x64; 960 × 640, mapa 1.800 × 1.200, Canvas 2D padrão, `willReadFrequently: false`, 512 px por tile, três strokes grass/sand/stone com `terrain-grain` a 0,28. Foram cinco aquecimentos e 30 amostras alternadas por caminho; renderização síncrona e espera de preparação assíncrona são reportadas separadamente. `p99` usa 30 amostras e não estima uma cauda estável.

| Cenário | Mediana / p95 / p99 / máximo (ms) | Amostras |
|---|---:|---:|
| Desenho direto frio, ruído | 45,4 / 59,7 / 60,2 / 60,2 | 30 |
| Primeiro quadro regional frio (direto enquanto prepara) | 46,1 / 58,2 / 65,6 / 65,6 | 30 |
| Espera total até quatro regiões prontas | 211,2 / 245,6 / 249,0 / 249,0 | 30 |
| Fase de construção dos quatro tiles | 49,3 / 59,2 / 61,8 / 61,8 | 30 |
| Desenho direto frio, sem ruído | 98,6 / 106,1 / 122,2 / 122,2 | 30 |
| Tiles frios, sem ruído | 100,8 / 116,8 / 118,9 / 118,9 | 30 |
| Render quente com ruído | 0,0 / 0,1 / 0,1 / 0,1 | 30 |
| Pan quente dentro de regiões prontas | 0,0 / 0,1 / 0,1 / 0,1 | 30 |

O primeiro quadro regional não bloqueia para construir tiles e ficou próximo ao direto; a preparação leva mais tempo de parede porque é fracionada em tarefas ociosas. Um render direto da fixture realizou três cópias/readbacks de destino e processou 201.402 pixels de ruído. A preparação de quatro tiles realizou sete composições/readbacks e processou 292.982 pixels de ruído; os strokes cruzam regiões e cada um é rasterizado apenas nas regiões candidatas. Os tiles ocuparam **6.310.144 bytes** (6,02 MiB), abaixo do limite LRU de **50.331.648 bytes** (48 MiB). Na amostra completa, o diagnóstico total estimado de caches foi 11.325.944 bytes; isso não inclui memória transitória, heap total nem GPU.

**Pixels e inspeção visual.** No fixture com intensidades 0,12/0,28/0,45, o alfa foi idêntico. Direto vs. tile totalmente preparado: zoom 0,5×, 5 canais RGB divergentes (máximo 1); 1×, 47 canais (máximo 1); 2×, 489 canais (máximo 2). Em pan que cruza a fronteira com tiles prontos e ausentes, houve 101 canais divergentes (máximo 1). A comparação visual lado a lado em 1× não mostrou diferença perceptível nem emendas. A igualdade absoluta não foi alcançada; a diferença é pequena e concentrada em arredondamento/antialiasing entre canvases regionais, mas ainda requer aprovação explícita.

**Limitações e próximos passos.** Pan dentro de uma resolução já preparada não reconstrói geometria e fica no piso do timer. Um zoom cuja variante ainda não foi preparada usa desenho direto até a variante incremental ficar pronta; retornar a uma resolução já armazenada reutiliza seus tiles. Isso preserva qualidade em vez de mostrar a imagem escalada, mas não prova reutilização imediata entre resoluções arbitrárias. Não foi demonstrado que OffscreenCanvas/Workers compensariam transferência de geometria, patterns e bitmaps: a preparação já é dividida em tarefas ociosas, e não foi feito A/B de worker; nenhuma migração foi implementada. Não houve smoke test manual dedicado de salvar/fechar/reabrir e exportar PNG desta fixture regional; a suíte completa continua cobrindo IndexedDB, histórico e PNG, e o cache é volátil, sem alterar dados do projeto.

**Verificação do checkpoint anterior:** `tools/scripts/check-js.cmd` passou; `/tests.html` passou **148/148**, incluindo primeira renderização estável, zooms, retorno a uma escala preparada, pan, região fronteiriça, edição localizada e limite de memória. Um novo teste de integração salva e reabre um projeto com terreno ruidoso no IndexedDB e exporta PNG em 2×, confirmando que a exportação recarrega o pattern e não usa hits do cache regional do editor. A inspeção manual side-by-side foi feita em 1×; a comparação de pixels automatizada cobre 0,5×/1×/2×. Naquele checkpoint, aprovação explícita e inspeção manual de salvar/reabrir/exportar permaneciam pendentes; a revalidação abaixo atualiza esse estado.

**Situação naquele checkpoint: bloqueada.** O pan quente e a inconsistência do primeiro frame foram corrigidos, mas o cache ainda constrói uma variante quando uma nova resolução é visitada e há delta RGB de até 2 níveis. A revalidação final abaixo não elimina essa diferença; a etapa permanece bloqueada. **Não iniciar a 7.4.0.4.**

### Revalidação final — 2026-11-02

**Investigação visual.** A comparação usou o mesmo Canvas 2D padrão para desenho direto e cache (`alpha: true`, `srgb`, `unorm8`, `willReadFrequently: false`), com um canvas reutilizável de readback. No fixture de três materiais com `terrain-grain` a 0,28, as diferenças direto/regional foram: 0,5×, 3 canais RGB com máximo 1; 1×, 41 canais com máximo 1; 2×, 489 canais com máximo 2. Alfa permaneceu idêntico. Sem noise pattern, 0,5× e 1× foram idênticos, mas 2× ainda diferiu em 488 canais, máximo 1. A causa técnica delimitada é a rasterização/composição em etapas distintas: o caminho regional rasteriza em superfícies separadas antes de compô-las, enquanto o caminho direto não introduz essa mesma etapa intermediária. A divergência sem ruído confirma que a fórmula de ruído não é a causa principal. A API Canvas não permite separar, por pixel, quanto vem de cobertura antialiasada versus arredondamento de alfa/RGB; o mecanismo interno do navegador também não é observável. Uma experiência movendo a translação da região para a matriz de transformação não reduziu os deltas e foi revertida.

Não houve emenda perceptível na inspeção visual. A diferença é localizada, exclusivamente RGB e de no máximo 2 níveis no fixture principal (o retorno a uma variante preparada ainda chegou a 3 no teste de regressão). A causa e a abrangência estão delimitadas, mas a igualdade de pixels não foi alcançada; a diferença permanece sem aprovação explícita.

**Benchmark final.** Chromium 150.0.7871.250 / Electron 43.8.3, Windows x64; viewport/canvas 960 × 640, mapa 1.800 × 1.200, Canvas padrão, `willReadFrequently: false`, três strokes grass/sand/stone com `terrain-grain` 0,28, cinco aquecimentos e 30 amostras por cenário. O A/B frio foi alternado e cada amostra começou com cache limpo. Valores são submissões síncronas ao Canvas, não FPS nem latência física; p99 com 30 amostras é próximo ao máximo.

| Cenário | Mediana / p95 / p99 / máximo (ms) | Amostras |
|---|---:|---:|
| Direto frio com ruído | 114,9 / 133,4 / 134,1 / 134,1 | 30 |
| Primeiro quadro regional com ruído | 116,0 / 136,0 / 150,1 / 150,1 | 30 |
| Pan quente dentro das regiões preparadas | 0,1 / 0,1 / 0,2 / 0,2 | 30 |
| Pan para nova coluna de tiles, primeiro quadro / quadro aquecido | 0,2 / 0,4 / 0,7 / 0,7; 0,1 / 0,4 / 0,4 / 0,4 | 30 cada |
| Edição local, primeiro quadro após invalidação | 49,2 / 66,1 / 98,8 / 98,8 | 30 |
| Retorno a escala previamente preparada | 0,1 / 0,1 / 0,2 / 0,2 | 30 |
| Primeira visita à escala 1,5× | 96,6 / 129,5 / 129,7 / 129,7 | 30 |
| Direto frio sem ruído | 48,6 / 59,7 / 60,6 / 60,6 | 30 |
| Tiles frios sem ruído | 51,1 / 60,4 / 70,5 / 70,5 | 30 |

O pan de benchmark para a coluna nova não tinha geometria na coluna recém-exposta; o teste automatizado de pan/fronteira é a validação de correção para a composição parcial. A edição local invalidou exatamente uma região em cada amostra. Quatro regiões residentes estimaram 6.310.144 bytes; 17 variantes preparadas em 0,5×/1×/2× estimaram 16.327.872 bytes, abaixo do limite de 50.331.648 bytes (48 MiB). A preparação de escala nova continua assíncrona; o primeiro quadro mantém o desenho direto.

**Validação manual integrada.** No editor local, criei um mapa 1.800 × 1.200 com três materiais ruidosos, salvei, naveguei a página do editor para `about:blank`, abri uma nova página e reabri o projeto do IndexedDB. Inspecionei a imagem após reabertura e fiz pan/zoom em 56%, 96% e 200%. Uma edição local foi desfeita e refeita; os estados dos controles de histórico mudaram como esperado e o projeto foi salvo novamente. Exportei PNG pelas ações do editor em 1× (1.800 × 1.200, 0,4 MB) e 2× (3.600 × 2.400, 1,1 MB). O raster exportado foi comparado pixel a pixel com `renderMap` direto: 1× teve 71 canais RGB diferentes, máximo 1; 2× teve 118, máximo 1; alfa idêntico em ambas. A prévia visual da exportação 2× não mostrou cortes ou emendas. A fixture manual usa superfícies de terreno rasterizadas; invalidação regional seletiva e isolamento do cache de viewport na exportação são cobertos pelo teste automatizado específico de terreno vetorial.

**Verificação final:** `tools/scripts/check-js.cmd` passou; `/tests.html` passou **148/148**. Duas leituras de fixtures de teste passaram a decodificar diretamente os PNGs Base64 em `Blob`, evitando `fetch(data:)` bloqueado pela CSP local; o código de produção e o formato persistido não mudaram. Persistência, histórico e exportação foram exercitados manualmente no fluxo acima. As comparações mostram alfa idêntico, mas não igualdade RGB regional.

**Decisão:** a Etapa 7.4.0.3 permanece **bloqueada** até uma decisão explícita sobre os deltas RGB residuais. A preparação incremental e o cache quente são reutilizados; não foi demonstrado benefício em escalar variantes entre resoluções, portanto essa alternativa não foi adotada. **A Etapa 7.4.0.4 não está autorizada e não foi iniciada.**

**Arquivos alterados nesta revalidação final:** [tests.js](../wwwroot/src/tests.js), [ETAPA-7.4.0-AUDITORIA.md](./ETAPA-7.4.0-AUDITORIA.md) e [RENDERER-PERFORMANCE.md](./RENDERER-PERFORMANCE.md). A experiência em [renderer.js](../wwwroot/src/renderer.js) foi revertida por não reduzir a diferença; não há alteração líquida nele. O [README.md](../README.md) não foi alterado porque já descreve a etapa como bloqueada.

### Repetição experimental e proposta de decisão — 2026-11-02

Uma reprodução adicional usou o Canvas 2D padrão de produção (`alpha: true`, `srgb`, `unorm8`, `willReadFrequently: false`) e um contexto separado apenas para leitura de pixels. Nesta fixture, desenho direto repetido foi pixel-idêntico; direto versus regional com ruído diferiu em 5/47/489 canais RGB em 0,5×/1×/2×, com delta máximo 1/1/2 e alfa idêntico. Sem ruído, 0,5× e 1× foram idênticos; 2× diferiu em 488 canais, delta máximo 1. Os valores 5/47 nesta repetição não coincidem com os 3/41 registrados na comparação anterior; ambos os conjuntos permanecem documentados, sem ampliar tolerância nem atribuir a variação a uma causa não demonstrada. A repetição sem ruído confirma que o passe de noise não explica sozinho a divergência.

**Tentativa reversível:** hipótese de que preservar coordenadas de mundo e aplicar o deslocamento regional por transformação mudaria a ordem/arredondamento das coordenadas e aproximaria a rasterização direta. A alteração experimental no construtor dos tiles não mudou a contagem nem o delta máximo, inclusive os 488 canais divergentes sem ruído a 2×; foi revertida. Não houve alteração líquida em `renderer.js`.

Na fixture ruidosa 2× (viewport 960 × 640), os 489 canais divergentes representam 0,01990% dos 2.457.600 canais RGBA; 340 de 614.400 pixels (0,05534%) foram afetados. A distribuição observada ficou no retângulo x=129–959, y=259–639; 486 canais diferiram por 1 e três por 2. Sem ruído, 488 canais (0,01986%) em 339 pixels (0,05518%) diferiram, todos por no máximo 1. Alfa permaneceu idêntico nos dois casos. Não havia uma fronteira interna de tile dentro do viewport 2× observado; portanto, esses pixels não demonstram uma emenda interna. A inspeção lado a lado anterior não revelou diferença perceptível nem costura, mas não substitui aprovação da tolerância.

**Benchmark complementar da tentativa (não é um A/B pareado):** cinco aquecimentos e 30 submissões síncronas por cenário, no contexto Canvas padrão. A execução teve variabilidade relevante e foi medida durante a alteração experimental; os números não demonstram regressão ou ganho frente ao baseline sem uma execução de controle intercalada nas mesmas condições.

| Cenário | Mediana / p95 / p99 / máximo (ms) |
|---|---:|
| Direto frio, com ruído | 116,8 / 136,1 / 152,4 / 152,4 |
| Primeiro quadro regional frio | 116,7 / 134,2 / 137,4 / 137,4 |
| Pan quente | 0,0 / 0,1 / 0,1 / 0,1 |
| Pan cruzando fronteira | 0,1 / 0,1 / 0,2 / 0,2 |
| Primeira visita a 1,5× | 215,6 / 234,0 / 235,9 / 235,9 |
| Retorno à escala preparada | 0,1 / 0,2 / 0,2 / 0,2 |
| Edição local após invalidação | 100,1 / 117,5 / 119,7 / 119,7 |

Uma região ainda estava pendente ao final; a estimativa de cache observada foi 8.282.064 bytes. O resultado de 1,5× e edição local difere bastante das referências históricas (96,6 ms e 49,2 ms), mas, sem controle pareado na mesma execução, não permite concluir regressão. Os tempos medem submissão síncrona ao Canvas, não FPS, latência física ou conclusão da GPU.

**Validação manual complementar:** a fixture salva de 1.400 × 1.000 foi consultada no IndexedDB e contém quatro `terrainSurfaces` rasterizadas e zero objetos vetoriais; ela não foi usada como substituta da fixture vetorial pixelar. A validação visual e as comparações abaixo usam a fixture determinística definida pelo teste `cache regional de terrenos ruidosos mantém pixels estáveis em zoom, pan e edição local`, recriada em memória com os mesmos dados.

**Proposta anterior de tolerância suspensa:** a proposta limitada ao viewport de 960 × 640 (delta máximo 2 e até 0,02% de canais a 2×) não abrange o resultado do mapa inteiro descrito abaixo. Não foi aprovada nem deve ser aplicada como critério; nenhum teste foi relaxado.

`/tests.html` passou novamente em 148/148, sem falhas ou pendências, após a experiência temporária ser revertida. `tools/scripts/check-js.cmd` passou. A suíte cobre o viewport parcial, mas não cobre a comparação regional de todo o documento a 2× que revelou o delta máximo 73. **A Etapa 7.4.0.3 permanece bloqueada; a Etapa 7.4.0.4 não está autorizada.**

### Validação final da fixture vetorial, escala integral e PNG — 2026-11-02

**Fixture e procedimento reproduzível.** Recriada em memória conforme `tests.js`: mapa 1.800 × 1.200, fundo sólido `#b9a17c`, grade e iluminação desligadas; três strokes de terreno no layer background, bounds 340 × 150, pincel orgânico 64 px, opacity 0,84, roughness 0,35, softness 2, seeds 47/48/49, pattern local `terrain-grain` scale 0,75 e materiais grass/sand/stone nas posições (80,80), (270,240) e (460,400), intensidades de ruído 0,12/0,28/0,45. Cada stroke usou os cinco pontos normalizados idênticos ao teste existente. O cenário sem ruído clonou a mesma fixture e apenas zerou `noiseIntensity`.

Para a comparação direta/regional, ambos os caminhos usaram Canvas 2D com `alpha:true`, `colorSpace:"srgb"`, `colorType:"unorm8"` e `willReadFrequently:false`; o desenho direto bypassou tiles, enquanto o caminho regional aguardou o preparo e reutilizou as regiões. O viewport de referência foi 960 × 640, câmera na origem. Além dos zooms cobertos pelo teste, renderizei o mapa inteiro a 1× (1.800 × 1.200) e 2× (3.600 × 2.400), com a mesma transformação nos dois caminhos. A leitura pixelar usou as mesmas rotas e dimensões, sem alterar dados do projeto.

| Saída | Ruído | Zoom | Canais RGB divergentes | Pixels afetados | Delta RGB máx. | Alfa divergente |
|---|---|---:|---:|---:|---:|---:|
| Viewport 960 × 640 | On | 0,5× | 5 | 5 | 1 | 0 |
| Viewport 960 × 640 | On | 1× | 47 | 26 | 1 | 0 |
| Viewport 960 × 640 | On | 2× | 489 | 340 | 2 | 0 |
| Viewport 960 × 640 | Off | 0,5× | 0 | 0 | 0 | 0 |
| Viewport 960 × 640 | Off | 1× | 0 | 0 | 0 | 0 |
| Viewport 960 × 640 | Off | 2× | 488 | 339 | 1 | 0 |
| Mapa inteiro 1.800 × 1.200 | On | 1× | 47 | 26 | 1 | 0 |
| Mapa inteiro 1.800 × 1.200 | Off | 1× | 0 | 0 | 0 | 0 |
| Mapa inteiro 3.600 × 2.400 | On | 2× | 359.003 | 122.411 (1,4168%) | 73 | 0 |
| Mapa inteiro 3.600 × 2.400 | Off | 2× | 2.638 | 1.908 (0,0221%) | 2 | 0 |

No mapa inteiro 2× com ruído, 359.003/34.560.000 canais RGBA divergiram (1,0388%); a caixa das diferenças foi x=128–1.634, y=178–1.090, concentrada sobre strokes de terreno, principalmente stone. Sem ruído, foram 2.638/34.560.000 canais (0,00763%), na caixa x=128–1.627, y=178–1.090. Alfa foi idêntico em todas as comparações. O viewport 2× de 960 × 640 cobre apenas a origem do documento (480 × 320 em coordenadas de mapa) e não avalia o terceiro stroke stone por inteiro; essa lacuna explica por que o delta maior não aparecia na fixture de viewport usada antes.

O mapa inteiro 2× preparou 10 tiles de 12 regiões visíveis; a estimativa residente foi 46.701.056 bytes, abaixo mas próxima do limite de 50.331.648 bytes (48 MiB). A saída regional foi repetida após recarga/recriação da fixture e reproduziu os mesmos 359.003 canais e delta máximo 73. A captura lado a lado confirma perda visível de partes do stroke stone no caminho regional com ruído; não se trata apenas de uma diferença RGB imperceptível. Sem ruído, o stroke é visualmente preservado.

**PNG de exportação no mesmo documento.** `renderFullMap` foi executado a 1×/2×, noise on/off, com `tileSize:512`, grade/iluminação desligadas. A referência direta de mapa inteiro usou os mesmos atributos de contexto que os canvases de exportação (`alpha:true`, `srgb`, `unorm8`, `willReadFrequently:true`); a comparação PNG foi decodificada sem redimensionamento.

| PNG vs. desenho direto inteiro | Ruído | Canais RGB divergentes | Pixels afetados | Percentual de pixels | Delta RGB máx. | Alfa divergente |
|---|---|---:|---:|---:|---:|---:|
| 1×, 1.800 × 1.200 | On | 1.294 | 936 | 0,0433% | 2 | 0 |
| 1×, 1.800 × 1.200 | Off | 961 | 737 | 0,0341% | 1 | 0 |
| 2×, 3.600 × 2.400 | On | 5.864 | 4.029 | 0,0466% | 9 | 0 |
| 2×, 3.600 × 2.400 | Off | 4.855 | 3.298 | 0,0382% | 10 | 0 |

As diferenças PNG ficaram nas caixas x=120–809, y=90–536 (1× com ruído), x=120–803, y=90–513 (1× sem ruído), x=141–1.623, y=180–1.080 (2× com ruído) e x=141–1.613, y=180–1.036 (2× sem ruído). A comparação adicional com referência `willReadFrequently:false` não é equivalente ao contexto interno da exportação e ampliou as diferenças; não foi usada para aceitar tolerância. A inspeção visual das imagens completas PNG/direto não revelou emendas, halos ou cortes óbvios, embora a diferença pixelar permaneça.

**Experimentos reversíveis.** A hipótese de compensar o offset do noise pattern pelo deslocamento local do tile (origem do tile menos bleed) foi testada temporariamente no `buildTerrainTile`. Ela piorou as comparações e foi revertida: no mapa inteiro 2× com ruído, canais divergentes aumentaram de 359.003 para 382.840 (máximo continuou 73); sem ruído, de 2.638 para 351.076 (máximo 7). Em 1× com ruído, passou de 47 para 162.386 canais (máximo 8). Não há alteração líquida em `renderer.js`.

Como experimento apenas na opção de mosaico de saída já disponível, `tileSize:2048` reduziu o delta PNG/direct, mas não o eliminou: em 1×, 219 canais divergentes (máximo 2 com ruído; 1 sem); em 2×, 2.385 (máximo 3 com ruído) e 2.356 (máximo 2 sem ruído). Isso reduziu a contagem de tiles exportados de 40 para 10 a 1× e de 152 para 38 a 2×, mantendo bandas de 128 px. O estimador de pico aumentou 680.064 bytes a 1× e 811.008 bytes a 2×. Não foi adotado como padrão: permaneceu diferença não zero e o benchmark pareado abaixo mostrou custo maior.

**Benchmark A/B do mosaico PNG 2×.** Chromium 150 / Electron 43.8.3, mesma fixture e exportação completa, cinco aquecimentos e 30 amostras por combinação, tamanhos de tile alternados. Os tempos incluem rasterização, bandas, compressão PNG e yields assíncronos do exportador; não representam FPS nem latência física.

| Ruído | Tile de saída | Mediana / p95 / p99 / máximo (ms) |
|---|---:|---:|
| On | 512 px | 246,0 / 263,6 / 277,5 / 277,5 |
| On | 2.048 px | 271,6 / 309,4 / 310,7 / 310,7 |
| Off | 512 px | 184,5 / 204,0 / 211,7 / 211,7 |
| Off | 2.048 px | 215,0 / 244,3 / 260,5 / 260,5 |

O tile maior ficou mais lento nesta fixture (+10,4% de mediana com ruído; +16,5% sem ruído) e consumiu até 0,81 MB adicionais no estimador conservador. Não foi usada mudança de mosaico para contornar o critério visual.

**Conclusão e gate.** A equivalência regional continua boa no viewport parcial já testado, mas não se mantém no mapa inteiro a 2× com ruído: 73 níveis RGB de delta e perda visual localizada em um material/stroke. A exportação direta também não é pixel-idêntica à referência de canvas único, embora visualmente contínua; aumentar tiles melhora o número de pixels, mas piora o tempo e ainda deixa diferenças. A causa exata entre rasterização/composição regional, coordenadas locais, clipping e pressão de LRU não foi isolada; a hipótese de offset testada foi refutada. `/tests.html` passou 148/148, mas a suíte não cobre a renderização regional de mapa inteiro 2× que expôs a divergência. **Recomendação C: validação final inconclusiva quanto à aceitação; manter a Etapa 7.4.0.3 bloqueada. Nenhuma tolerância foi aprovada, nenhum critério foi relaxado e a Etapa 7.4.0.4 não está autorizada.**

## Rasterização final de caminho livre

Fixture de rio livre com 120 pontos, bounds de 440 × 180, largura 48, pattern `transition-erosion`, intensidade 0,3 e tiles de 512 px. O rasterizador criou três tiles por operação; a medição incluiu desenho, leituras necessárias, inspeção alfa e codificação PNG:

| Mediana | p95 | p99 | Amostras |
|---:|---:|---:|---:|
| 26,2 ms | 30,0 ms | 30,9 ms | 30 |

Médias de fase: máscara 3,6 ms; padrão 0,4 ms; destino 7,5 ms; loop de pixels 1,1 ms. Cada tile temporário foi reduzido a 1 × 1 após o uso. A amostra mede rasterização final, não a latência do gesto, e não mede serialização em IndexedDB.

## Paredes, junções e iluminação

O benchmark topológico usou viewport 960 × 640, zoom 0,6, três aquecimentos e dez renders medidos; atualização de topologia/oclusão usou vinte amostras. As fixtures contêm junções em cruz com espessuras variadas, portas/janelas vinculadas, bloqueadores adicionais e quatro luzes. O p95 de dez amostras aproxima-se do máximo; o harness não calcula p99.

| Paredes | Nós | Aberturas | Geometria visível por frame | Render sem luz mediana / p95 (ms) | Render com luz mediana / p95 (ms) | Topologia mediana / p95 (ms) | Movimento local do bloqueador mediana / p95 (ms) | Movimento global mediana / p95 (ms) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 50 | 64 | 5 | 48 | 1,0 / 1,3 | 0,8 / 1,1 | 0,4 / 0,7 | 0,3 / 0,7 | 0,6 / 0,9 |
| 200 | 253 | 20 | 98 | 1,4 / 1,8 | 1,7 / 2,2 | 1,2 / 1,5 | 0,9 / 1,1 | 2,3 / 2,9 |
| 600 | 753 | 60 | 245 | 5,2 / 6,1 | 5,7 / 6,9 | 3,3 / 3,7 | 2,1 / 2,7 | 11,2 / 24,5 |

Com 600 paredes, o passe de geometria das aberturas consumiu em média 2,48 ms por render com luz, junções 0,69 ms e `drawLighting` 2,04 ms. No movimento global, o cache de bloqueadores reconstruiu 13.200 objetos e 50.400 segmentos nas vinte repetições; o movimento local reconstruiu 20 objetos e 80 segmentos. Um microcaso separado de movimento de nó compartilhado em três paredes ficou abaixo da resolução útil do timer (< 0,2 ms máximo reportado após arredondamento), sem renderização incluída; não é uma medida confiável de gesto completo.

## Culling e cenas com assets

Fixture controlada com seis caminhos no documento: três dentro do viewport e três completamente fora da tela. A cada render, `objectsSubmittedToRenderer` contou seis e `objectsDrawn` contou três; foram processados 59.784 pixels de ruído por render nos objetos visíveis. Com cinco aquecimentos e trinta amostras: 10,2 ms mediana, 16,4 ms p95 e 19,3 ms p99. Esse custo varia pela composição de ruído e serve apenas para demonstrar a contagem do culling nessa fixture.

O benchmark Stage 5.5, Chromium 150 / Electron 43.8.3, Windows x64, viewport 960 × 640, mapa 2.400 × 1.800, zoom 0,55, executou três repetições com cinco aquecimentos e vinte frames medidos por repetição (60 amostras). A câmera mudou a cada frame. Os tempos abaixo são mediana/p95/p99 da submissão síncrona:

| Cenário | Objetos | Mediana / p95 / p99 (ms) | Cache estimado | Imagens decodificadas |
|---|---:|---:|---:|---:|
| 60 desenhos | 60 | 0,2 / 0,4 / 0,5 | 0,00 MiB | 0 |
| 100 assets | 160 | 0,6 / 0,8 / 1,0 | 0,41 MiB | 26 |
| 250 assets pequenos | 310 | 0,5 / 0,7 / 0,7 | 1,13 MiB | 72 |
| 4 assets de 2.048 × 2.048 | 28 | 0,1 / 0,3 / 0,5 | 64,00 MiB | 4 |
| 24 luzes | 84 | 0,7 / 1,0 / 1,2 | 0,06 MiB | 0 |
| 24 luzes + 180 paredes | 284 | 1,2 / 3,5 / 4,0 | 0,12 MiB | 0 |
| 100 assets + 24 luzes + 180 paredes | 424 | 1,5 / 1,8 / 2,2 | 1,80 MiB | 26 |
| 250 assets + 48 luzes + 260 paredes | 778 | 2,6 / 3,0 / 3,5 | 4,76 MiB | 72 |

No último caso, `drawLighting` somou 94,3 ms nas 60 amostras e chegou a 16,5 ms em um frame. Os 64 MiB são estimativa dos bitmaps RGBA decodificados ativos, não memória total do processo. O harness não calcula objetos visíveis por cenário; não se deve inferir visibilidade apenas da quantidade total.

## Causa comprovada e limitações do baseline

- **Causa reproduzida:** para objetos com ruído, a composição sincroniza leituras `getImageData()` da cobertura e do destino. No caminho de 80 pontos, as leituras combinadas tomaram aproximadamente 30 ms de uma mediana de render de 33 ms. O loop de pixels foi menor nessa fixture.
- **Pan/zoom:** cache de composição exato não evita recomputação quando a transformação muda. Os casos de terreno com cache de ruído e tiles deliberadamente ignorados excederam o orçamento de 16,7 ms; são cenário de recomposição, não medida direta da interface de produção com todos os caches habilitados.
- **Paredes:** para a fixture de 600 paredes, abertura/segmentação, junções e iluminação foram mais relevantes que flattening das curvas. Movimento global de bloqueadores escala muito mais que movimento local.
- **Limitações:** o benchmark `/renderer-benchmark.html?quick=1` executado nesta coleta não terminou dentro de 120 segundos; não gerou relatório completo. Os probes diretos e os harnesses Stage 5.5/topologia forneceram as medições acima. Não há percentis p99 para fases internas nem medição separada de preparação de padrões, memória total/GPU, apresentação física, nem edição real de rio/estrada medida por latência de evento. A matriz integral em zooms 0,5/1/2 e comparação visual de ruído permanecem pendentes.
- **Escopo:** este ciclo não alterou comportamento de produção, formatos de projeto ou dependências. Workers, OffscreenCanvas e GPU não foram testados. Nenhuma otimização foi iniciada.

## Verificação e próximo passo autorizado

- `tools/scripts/check-js.cmd`: passou no ciclo anterior; nenhum arquivo de código foi alterado neste ciclo.
- `/tests.html`: **145/145 aprovados**, sem falhas, incluindo regressões de ruído, transparência, paredes, topologia, histórico e exportação.
- A validação visual manual não foi realizada nesta subetapa. A aprovação automatizada não substitui comparação visual.
- **Situação 7.4.0.1:** Diagnóstico concluído. Este documento é a linha de base reproduzível para comparação pareada, com limitações explicitadas.
- **Próxima subetapa autorizada:** 7.4.0.2 — composição de ruído. Não iniciar 7.4.0.3 ou seguintes antes de concluir, medir e registrar 7.4.0.2.

### Revalidação da perda visual regional — 2026-11-02

Esta atualização preserva os resultados e conclusões históricos acima; ela registra a investigação posterior que reproduziu e isolou a perda do stroke de pedra.

**Causa comprovada.** Na fixture completa anterior, o cache manteve 10 de 12 regiões visíveis (46.701.056 bytes de uma cota de 50.331.648) e misturou tiles residentes com fallback ruidoso por tile. `applyNoiseVariation` finaliza a composição com `putImageData`; essa operação não respeita o clip do contexto. Assim, o fallback podia escrever pixels fora do tile/região pretendido e sobrepor conteúdo já rasterizado. A saída integral 2× anterior diferia em 359.003 canais RGB, 122.411 pixels e delta máximo 73, com alfa idêntico; partes do stroke stone desapareciam visualmente. A evidência causal foi a comparação controlada: impedir a composição híbrida e usar a camada direta integralmente zerou as diferenças da mesma fixture 2× ruidosa. Não se alteraram a fase do ruído, o bleed, o tamanho do tile ou a cota de memória.

**Correção.** `drawTerrainLayerTiles` estima conservadoramente o working set visível usando expansão máxima dos strokes, resolução e contagem de tiles. Se excede 48 MiB, não agenda tiles e usa o caminho direto para a camada completa. Se cabe, agenda os tiles visíveis e só compõe a camada ruidosa quando todos estão residentes; enquanto houver falta ou evicção, a camada inteira usa o renderer direto. O fallback ruidoso parcial foi removido. Modelo persistido, ordem de desenho, renderer direto, chave/invalidação do cache e exportação não foram alterados.

No mapa integral 2×, a estimativa é 75.721.728 bytes, acima do limite de 50.331.648; a correção mantém zero tiles residentes e o desenho direto. A comparação por faixas do mapa completo teve **0 canais diferentes**, alfa idêntico. A regressão também muda escala para forçar evicção real; a camada ruidosa não compõe parcialmente e a comparação integral permanece exata. Em viewport 1×, 12 tiles aquecidos ocuparam 14.830.336 bytes (working set estimado 18.930.432).

**Matriz de pixels após a correção.** As comparações mantêm fixture, atributos Canvas 2D e dados equivalentes. As diferenças RGB remanescentes não foram aceitas como tolerância:

| Saída | Ruído | Escala | Canais RGB diferentes | Pixels afetados | Delta máximo | Alfa diferente |
|---|---|---:|---:|---:|---:|---:|
| Mapa integral | Ligado | 1× | 47 | 26 | 1 | 0 |
| Mapa integral | Desligado | 1× | 0 | 0 | 0 | 0 |
| Mapa integral | Ligado | 2× | 0 | 0 | 0 | 0 |
| Mapa integral | Desligado | 2× | 2.638 | 1.908 | 2 | 0 |
| Viewport 960 × 640 | Ligado | 0,5× | 5 | 5 | 1 | 0 |
| Viewport 960 × 640 | Ligado | 1× | 47 | 26 | 1 | 0 |
| Viewport 960 × 640 | Ligado | 2× | 489 | 340 | 2 | 0 |
| Viewport 960 × 640 | Desligado | 0,5× | 0 | 0 | 0 | 0 |
| Viewport 960 × 640 | Desligado | 1× | 0 | 0 | 0 | 0 |
| Viewport 960 × 640 | Desligado | 2× | 488 | 339 | 1 | 0 |

O mapa integral 2× sem ruído e os viewports com tiles ainda apresentam deltas RGB pequenos: a comparação regional envolve rasterização intermediária que não existe no caminho direto. Nenhum limite RGB foi ampliado ou aprovado. A regressão permanente exige igualdade exata no mapa integral 2× ruidoso e no caso com pressão/evicção; o teste anterior de viewport conserva seu critério histórico de delta máximo 3, que **não** é decisão de aprovação desta etapa.

**Testes e verificação.** `tools/scripts/check-js.cmd` passou (sintaxe JavaScript válida). `/tests.html` passou **149/149**, sem falhas ou pendências. A cobertura inclui a fixture dos três materiais, primeiro frame direto enquanto tiles são preparados, cache aquecido, zoom/pan/fronteira, edição localizada, invalidação, evicção/reconstrução, reabertura IndexedDB e exportação PNG 2× sem hits do cache regional. O novo teste integral compara por faixas para evitar alocar múltiplas cópias grandes do mapa ao mesmo tempo. A exportação PNG permanece independente: usa `renderFullMap` e o renderer direto, sem tiles de viewport; não foi alterada.

No navegador, a fixture integral 1× foi inspecionada lado a lado (direto versus 12 tiles aquecidos). Os três materiais estavam completos e não havia corte ou emenda visual óbvia; a comparação encontrou 47 canais em 26 pixels, delta máximo 1 e alfa idêntico. A inspeção visual automatizada/manual não substitui os fluxos ainda pendentes no editor: salvar/reabrir com a fixture desta etapa, undo/redo manual, inspeção de PNG 1×/2× e comparação visual 2×.

**Gate.** A perda grave e a causa de fallback híbrido sob pressão foram corrigidas e têm regressão exata. Permanecem diferenças RGB em outros cenários regionais, incluindo o mapa integral 2× sem ruído; não se presume que sejam antialiasing aceitável sem investigação/aprovação. A validação manual completa também não foi realizada. Recomendação: **Etapa 7.4.0.3 parcialmente corrigida e ainda bloqueada**. Não iniciar a Etapa 7.4.0.4 sem autorização explícita.

### Fechamento técnico — nova caracterização e validação no editor (2026-11-02)

Esta atualização complementa as evidências acima; não altera resultados históricos nem código de produção. `tools/scripts/check-js.cmd` passou novamente. `/tests.html` passou **149/149**, sem falhas ou testes pendentes: a regressão integral 2× ruidosa continua exigindo igualdade exata, a regressão de pressão/evicção continua ativa, e os casos automatizados de persistência e PNG continuam passando. Nenhum teste ou limite de comparação foi relaxado.

**Deltas RGB residuais e limites da evidência.** Os resultados abaixo são reproduzíveis nas comparações determinísticas já executadas. Alfa é idêntico em todos os casos. Percentuais usam o total de canais RGB e de pixels da respectiva saída; alfa não entra no denominador de canais:

| Cenário | Canais RGB diferentes (% dos canais RGB) | Pixels afetados (% dos pixels) | Delta máximo | Distribuição observada |
|---|---:|---:|---:|---|
| Mapa integral 1×, ruído ligado (1.800 × 1.200) | 47 / 6.480.000 (0,000725%) | 26 / 2.160.000 (0,001204%) | 1 | Os pixels ficam em dois tiles; não foi registrado mapeamento adicional de contorno/interior. |
| Mapa integral 1×, ruído desligado | 0 / 6.480.000 (0%) | 0 / 2.160.000 (0%) | 0 | Igualdade exata. |
| Mapa integral 2×, ruído ligado (3.600 × 2.400) | 0 / 25.920.000 (0%) | 0 / 8.640.000 (0%) | 0 | Igualdade exata; regressão de aceitação exata preservada. |
| Mapa integral 2×, ruído desligado | 2.638 / 25.920.000 (0,010177%) | 1.908 / 8.640.000 (0,022083%) | 2 | 623 pixels (32,65%) estão a até 2 px do fundo sólido; 1.285 (67,35%) estão mais afastados. Só 15 (0,79%) ficam a até 2 px de uma emenda de tile. |
| Viewport 960 × 640, 2×, ruído ligado | 489 / 1.843.200 (0,026530%) | 340 / 614.400 (0,055339%) | 2 | 87 pixels (25,59%) próximos ao fundo; 253 (74,41%) afastados; nenhum a até 2 px de emenda. |
| Viewport 960 × 640, 2×, ruído desligado | 488 / 1.843.200 (0,026476%) | 339 / 614.400 (0,055176%) | 1 | 87 pixels (25,66%) próximos ao fundo; 252 (74,34%) afastados; nenhum a até 2 px de emenda. |

As comparações não mostram a perda extensa, o deslocamento macroscópico ou o delta de cor alto da falha corrigida. Isso **não** prova que todos os canais residuais sejam antialiasing: a maioria dos pixels afetados do mapa integral 2× sem ruído está longe do fundo e quase todos estão longe de emendas; a causa pode envolver rasterização/composição ou fase de amostragem, mas não foi isolada. Os dados atuais também não mapeiam cada divergência a borda, preenchimento ou contorno. Não foi identificada uma correção pequena que reduza as diferenças sem risco ou benefício visual demonstrado. Nenhuma tolerância é proposta/aprovada: sem causalidade e localização demonstradas, não é possível provar que um limiar não mascare uma perda futura. Em especial, a igualdade exata do mapa integral 2× ruidoso permanece obrigatória; o limite histórico do viewport não é aplicado ao mapa integral.

**Validação manual no editor — execução e limites.** A fixture temporária de 1.800 × 1.200 foi aberta na aplicação real. A abertura migrou as pinceladas vetoriais legadas para `terrainSurfaces` (quatro tiles, zero objetos vetoriais), conforme o comportamento existente de `openProjectById`/`migrateTerrainIfNeeded`. Assim, o editor real não manteve os objetos necessários para exercitar manualmente o cache regional vetorial desta etapa. A captura em “Ajustar” mostrou as três pinceladas completas; foram inspecionados pan e zoom 96% e 200%, com percurso entre materiais. Na visualização 200% apareceu uma linha horizontal tênue atravessando a superfície de pedra migrada. A linha permaneceu após mover o cursor, mas sua origem não foi determinada; por pertencer à fixture já migrada, não é evidência do cache regional vetorial nem deve ser descartada como antialiasing.

Foi feita uma edição de terreno pela interface, seguida de desfazer, refazer e desfazer; o estado original foi salvo e reaberto pela biblioteca local. As três pinceladas originais continuaram visíveis em “Ajustar”. A exportação PNG iniciada pela interface terminou em **1.800 × 1.200 px (1×)** e **3.600 × 2.400 px (2×)**. O estado de sucesso e as dimensões foram confirmados; os arquivos baixados não foram decodificados para inspeção manual nem comparados visualmente ao renderer direto nesta rodada. A comparação automatizada de persistência/PNG permanece aprovada na suíte, sem reutilização do cache regional de viewport.

Portanto, foram exercitados manualmente zoom, pan, edição/histórico, salvar/reabrir e início/conclusão da exportação 1×/2×. **Não** foram concluídos no editor real: aquecimento e percurso verificável do cache vetorial, comparação direta/regional manual, troca controlada entre escala preparada/nova com o cache vetorial, validação manual de uma fixture vetorial persistida sem migração, inspeção dos pixels dos PNGs e comparação visual das exportações com a referência. Esses passos não são substituídos pela suíte automatizada.

**Desempenho e memória.** Não houve alteração de produção nesta atualização; por isso, os benchmarks pareados existentes permanecem a referência e não foram executados novamente. Eles continuam comparáveis sob o mesmo método documentado: mapa integral ruidoso 2× direto/regional (fallback integral) **98,3/99,0 ms** de mediana; pan quente **47,5/0,1 ms**; primeira visita cruzando fronteira **32,3 ms** no primeiro frame e **0,1 ms** após preparo; escala nova 1,5× **100,4/116,1 ms**; edição localizada **50,9/50,0 ms**. O working set integral 2× é estimado em **75.721.728 bytes**, acima dos **50.331.648 bytes** do limite; o caminho seguro mantém zero tiles residentes e desenha a camada inteira pelo renderer direto. São tempos de renderização/submissão síncrona ao Canvas, não FPS nem conclusão da GPU.

**Recomendação final: C — ainda bloqueada.** A correção principal segue comprovada pelo teste exato de mapa integral 2× ruidoso, pelo teste de pressão/evicção, pela persistência e pela exportação automatizadas. Porém, permanecem deltas RGB sem causa/localização suficientemente isoladas, foi observada uma linha tênue na fixture migrada, e a validação manual obrigatória do cache vetorial e da inspeção visual dos PNGs não foi concluída. Nenhuma tolerância foi aprovada. Não iniciar a Etapa 7.4.0.4 sem autorização explícita.

### Acompanhamento — composição contínua das superfícies rasterizadas (2026-11-02)

Esta entrada complementa a caracterização da linha tênue; não altera resultados históricos nem resolve os bloqueios da 7.4.0.3. A investigação anterior reproduziu a linha em uma superfície de pedra migrada e observou uma descontinuidade na fronteira de tiles. A regressão controlada abaixo confirma que reamostrar tiles adjacentes separadamente pode criar essa classe de descontinuidade, mas não prova que todos os pixels da fixture de pedra fossem causados exclusivamente por esse mecanismo. `drawTerrainSurfaceTiles` agora reúne os tiles visíveis de cada superfície em um canvas temporário na resolução nativa e escala a composição inteira uma vez, em vez de reamostrar cada tile separadamente. A regressão verifica essa correção na fixture sintética; não valida o cache regional vetorial.

Foi adicionada em `tests.js` uma regressão determinística com dois tiles adjacentes de 512 × 512 contendo gradiente contínuo, renderizados a 2× e comparados pixel a pixel com a referência de uma única imagem contínua. O teste passou sem tolerância. `tools/scripts/check-js.cmd` passou e `/tests.html` passou **150/150**, incluindo a regressão integral ruidosa 2× exata, pressão/evicção, persistência e PNG. Nenhum teste ou critério foi relaxado.

**Reinspeção manual limitada.** A fixture temporária foi reaberta na aplicação atualizada; no enquadramento integral, as três pinceladas estavam visíveis e não havia linha óbvia nessa escala. Não foi possível completar a nova inspeção a 200% após a correção. A observação anterior da linha a 200% continua válida como evidência pré-correção; sua causa foi caracterizada pela regressão controlada, mas a ausência visual pós-correção em 200% e na exportação PNG não foi confirmada manualmente. A fixture continua migrando para `terrainSurfaces`, portanto o cache regional vetorial segue sem validação manual. Também continuam pendentes inspeção visual dos pixels dos PNGs e comparação manual direta/regional.

**Custo local da alteração.** Em uma microcomparação isolada do Canvas 2D no Chromium atual, duas imagens adjacentes desenhadas diretamente em viewport 960 × 640 a 2× tiveram mediana de 0,01 ms por quadro; reuni-las em canvas temporário 512 × 1.024 e desenhar uma vez teve mediana de 0,13 ms. O acréscimo observado foi 0,12 ms nesse caso sintético, sem ruído ou custos do renderer; não é benchmark de FPS nem de renderização completa. O canvas temporário representa 2.097.152 bytes RGBA e é dimensionado somente pelo retângulo dos tiles visíveis, sendo reduzido a 1 × 1 após o desenho. Isso caracteriza a alocação transitória, não a memória total do processo.

Os deltas RGB do cache regional permanecem sem causa/localização suficiente e não receberam tolerância. A validação manual obrigatória permanece incompleta. **Recomendação continua C — 7.4.0.3 ainda bloqueada.** Não iniciar a Etapa 7.4.0.4.

### Investigação — ciclo de vida de padrões procedurais (2026-11-02)

Esta investigação é independente do fechamento da 7.4.0.3 e não inicia outra etapa do plano de renderer.

**Fluxo encontrado antes da mudança.**

- `makeTile` gera o tile procedural de material em 96 × 96 px. `tileCache` já o reutilizava por chave `nome:baseColor`, com LRU de 64 entradas. A semente interna deriva do nome do material; `baseColor` altera a variante de cores. A seed do objeto não identifica nem regenera esse tile.
- `prepareRepeatableTexture` em `texture-patterns.js` prepara a versão seamless e reutiliza a saída por identidade do canvas-fonte; seu cache LRU limita a 16 MiB. A cópia/leitura de pixels para preparar a repetição só ocorre quando há miss. A remoção de tile libera a variante preparada correspondente.
- `loadNoisePattern` em `noise-patterns.js` carrega/decode PNG por ID, combina chamadas pendentes e mantém imagens em cache LRU de até 32 MiB. `noisePatternFor` aplicava escala/rotação/deslocamento por `CanvasPattern.setTransform`, mas criava uma instância CanvasPattern por operação; a imagem-fonte decodificada não era recarregada enquanto permanecia no cache.
- `getPattern` também criava um `CanvasPattern` novo por solicitação, mesmo com tile e textura seamless já aquecidos. Portanto, a hipótese de regeneração dos pixels a cada operação não se confirmou para materiais procedurais; confirmou-se a recriação redundante das instâncias CanvasPattern. Escala, rotação e deslocamento são transformações e não alteram os pixels do tile. Intensidade de ruído é aplicada na composição, não na geração do PNG-fonte.
- O ruído usa canvases de cobertura/amostra transitórios por operação; sua fonte PNG já é compartilhada pelo cache de imagens. Não foi acrescentado cache de CanvasPattern para esses contextos efêmeros: normalmente cada contexto é usado uma vez, e reutilizar ali exigiria reter recursos sem hit demonstrado. A composição/readback de ruído continua sendo trabalho separado, não resolvido por esta mudança.

**Alteração pequena.** `renderer.js` agora reutiliza padrões de material procedural no contexto ativo de cada chamada `renderMap`. A chave inclui identidade do contexto, identidade da fonte seamless, modo `repeat` e a transformação completa (deslocamentos X/Y, rotação e escala); logo, padrões transformados diferentes não compartilham um objeto CanvasPattern mutável. Terreno e caminho podem compartilhar quando fonte e transformação coincidem. O cache é LRU global de no máximo 64 instâncias, é limpo por `clearRendererCache` e remove padrões associados quando o tile procedural-fonte é evicto. Padrões de assets e de ruído mantêm o fluxo anterior; não há estado novo no projeto nem mudança de exportação/persistência. `getRendererDiagnostics` expõe solicitações, criações, hits, misses, evicções e estimativa conservadora das dimensões das fontes referenciadas.

O cache de pixels do material continua com chave `nome:baseColor`: mudar seed, zoom/pan, escala, rotação ou deslocamento não gera pixels novos. Mudanças de escala/rotação/deslocamento selecionam variantes CanvasPattern com matriz diferente; outra cor-base seleciona outra fonte de pixels. Os PNGs de ruído continuam identificados por ID de catálogo, não pela seed do objeto. Ao salvar/reabrir, somente as propriedades e IDs existentes são persistidos; os caches são transitórios. A entrada/saída do editor chama `clearRendererCache`. Cada contexto `renderMap`, inclusive o contexto próprio da exportação PNG, tem identidade de cache separada; a exportação não depende do cache de tiles regionais do viewport. Esta mudança não altera a composição/exportação.

**Benchmark A/B local.** Chromium atual, Canvas 2D com `alpha:true`, `colorSpace:"srgb"`, `colorType:"unorm8"`, `willReadFrequently:false`; viewport 960 × 640; fundo procedural mais 24 polígonos texturizados grass/stone; 20 pares de aquecimento e 60 amostras por caminho, alternadas. O caminho direto usou o bypass de referência e criou uma instância por solicitação; o caminho cacheado reutilizou o padrão do mesmo contexto. Resultados:

| Caminho | Mediana | p95 |
|---|---:|---:|
| Criação direta por solicitação | 0,3 ms | 0,6 ms |
| Cache CanvasPattern aquecido | 0,1 ms | 0,5 ms |

As imagens foram comparadas no mesmo fixture: **0 canais diferentes**. Nos 60 quadros medidos, o caminho cacheado acertou os padrões aquecidos; o cache manteve 2 entradas, de até 64, com estimativa de 294.912 bytes de dimensões de fontes referenciadas. O baseline anterior ao código teve mediana 0,4 ms/p95 0,9 ms em fixture igual. A diferença de p95 no A/B final é pequena; os tempos são submissão síncrona ao Canvas e a resolução temporal do browser é grosseira para valores submilissegundo. Não representam FPS nem melhoria garantida no mapa completo. Um segundo A/B variando pan/zoom mediu 0,2/0,7 ms direto e 0,1/0,8 ms cacheado (mediana/p95), sem benefício de cauda demonstrado.

No baseline aquecido anterior, 1.500 solicitações de padrão em 60 renderizações produziram somente 2 misses de geração de tile e 1.500 hits de tile; `getPattern` acumulou 11,4 ms, cerca de 7,6 µs por solicitação, embora isso inclua lookup, preparo e matriz, não apenas `createPattern`. No A/B atual, 1.500 solicitações por caminho mostraram o mecanismo esperado: o caminho direto constrói padrões repetidamente, enquanto o cache usa hits para o caminho aquecido. A medição isolada inicial de geração e `createPattern` varia bastante com JIT e granularidade do relógio; não é usada como benchmark de editor.

**Cobertura e decisão.** A regressão em `tests.js` verifica igualdade pixel a pixel entre cache e bypass, compartilhamento entre strokes de terreno e estrada compatíveis, nova variante para escala/rotação/deslocamento, ausência de regeneração dos pixels por mudança de transformação ou seed, isolamento por contexto, LRU e limpeza. O renderer mede separadamente geração de tile, chamadas `createPattern` e padrões de asset/ruído. `tools/scripts/check-js.cmd` passou; `/tests.html` passou **151/151**, sem falhas ou relaxamento. Testes existentes de ruído determinístico, undo/redo, save/reopen e PNG continuaram passando. Nenhum formato persistido ou limiar visual foi alterado.

**Limitações remanescentes.** O A/B cobre repetição de materiais procedurais em um contexto e uma fixture pequena. Não demonstra ganho em ferramentas com uma única solicitação por contexto, em ruído que usa canvases transitórios, em assets importados, nem em cenas grandes. A rotação/deslocamento mudam a identidade da variante de CanvasPattern, mas não recriam pixels; variantes antigas são removidas pelo LRU/limpeza. A memória nativa exata de um `CanvasPattern` não é observável: a estimativa de fonte referenciada pode contar repetidamente uma fonte usada por várias matrizes. Nenhuma diferença RGB foi tolerada; a comparação cache/bypass foi exata neste cenário.

### Auditoria corretiva do ciclo de vida do CanvasPattern (2026-11-05)

Esta auditoria não altera o status da Etapa 7.4.0.3 e não inicia a 7.4.0.4. Ela corrige duas lacunas da avaliação anterior: o cache de padrões também recebia contextos temporários do PNG, e chaves JSON não distinguem transformações não finitas.

**Contextos e retenção.** `initializeCanvasRenderer` cria uma vez o contexto principal; resize do canvas mantém o mesmo contexto, e `canvas-renderer.js` o reutiliza em cada viewport. As chamadas reais de preview do prefab reutilizam o elemento `#prefab-preview`; o visualizador local de ruído também mantém seu canvas/contexto durante a página. O exportador, em contraste, cria um canvas e contexto por mosaico, chama `renderMap` com o cache procedural habilitado e reduz o canvas para 1 × 1 em `finally`. Redimensionar não remove por si só a entrada do LRU.

A reprodução controlada pré-correção aqueceu o padrão do contexto do editor e renderizou um mapa de 9.000 × 100 px em 71 mosaicos de 128 px, cada qual com contexto temporário distinto. O LRU terminou cheio: 71 misses, 8 evicções e 64 entradas, incluindo a expulsão do padrão mais antigo, que era o contexto aquecido do editor. Duas exportações repetidas mantinham o mesmo churn. Assim, ficou demonstrada retenção de objetos `CanvasPattern` e fontes no Map global, além de churn que elimina hits úteis. Como o Map armazena `CanvasPattern`, fonte e tile proprietário, referências a recursos associados continuam vivas enquanto a entrada está no LRU; não há API que prove se o wrapper retém também o contexto nativo, e não foi feita medição de heap/GPU para afirmar esse vazamento.

**Correção do ciclo de exportação.** Cada chamada `renderMap` feita por `renderFullMapImpl` agora define `bypassProceduralPatternCache: true`. Os tiles PNG continuam criando e usando os padrões requeridos pela rasterização, mas não inserem entradas associadas aos contextos que são destruídos em seguida. A limpeza `canvas.width/height = 1` permanece, e a chave/cache do contexto persistente do editor não é limpa nem perturbada pela exportação. Isso vale por tile mesmo se a exportação falhar ou for cancelada; os caminhos de saída do editor/projeto continuam chamando `clearRendererCache` ao entrar/sair, criar projeto, importar/trocar mapa e no reset transitório.

A regressão aquece o contexto principal, executa duas exportações PNG completas do fixture de 71 mosaicos e confirma que o LRU continua com a única entrada do editor; uma renderização seguinte precisa acertar esse padrão e manter os mesmos bytes RGBA. No caminho antigo a mesma asserção falhou. A suíte também conserva o teste existente de cancelamento PNG; não se declara inspeção manual de heap ou liberação física imediata pelo GC.

**Transformações e chave.** Para valores finitos, a chave inclui IDs de contexto e fonte seamless, `repeat` e os valores exatos de deslocamento X/Y, rotação e escala composta. A representação numérica JSON preserva valores finitos distintos, sem arredondamento; `-0` e `0` compartilham corretamente a chave porque aplicam a mesma matriz. Propriedades ausentes usam os mesmos defaults do transformador (`0` para deslocamento/rotação e multiplicador `1` para escala). Cada nova entrada recebe sua própria `DOMMatrix`; objetos `CanvasPattern` acertados são retornados sem mudar sua matriz.

Foi encontrada e reproduzida uma colisão fora do domínio válido: `JSON.stringify` converte `NaN` e ±`Infinity` para `null`. Em um caminho criado em memória sem passar pelo validador, um padrão de deslocamento `NaN` reutilizado depois para `Infinity` diferiu da referência direta em 11.724 canais RGB, máximo de 40 níveis. Projetos persistidos são validados e rejeitam offsets/escalas/rotações não finitos. Ainda assim, `cachedProceduralPattern` agora só permite cache quando todos os componentes da transformação são finitos; para entradas inválidas mantém a criação direta anterior, sem normalizá-las, agrupá-las ou mudar a saída de referência. Teste regressivo compara `NaN` e `Infinity` separadamente com bypass e verifica a rejeição pelo validador.

**LRU e memória.** Hits movem a entrada para o fim do `Map`, portanto atualizam a ordem LRU; ao evictar um tile, `releaseProceduralPatternsForSource` remove as entradas com aquele tile proprietário; `clearRendererCache` limpa padrões antes das fontes repetíveis. A fonte pode ser compartilhada por várias matrizes e a estimativa diagnóstica soma suas dimensões uma vez por entrada; não é memória adicional real, limite de memória nativa nem medida de GPU. O limite continua sendo 64 entradas porque não há evidência nesta auditoria de que ele precise ser alterado. O cache de pixels/seamless, ruído e assets não foi modificado.

**A/B e escopo das medições.** Em Chromium integrado, o fixture de editor usou um contexto persistente e 20 lotes medidos de 50 renderizações, após quatro lotes de aquecimento. A média por renderização medida foi 0,020 ms mediana/0,028 ms p95 com cache, contra 0,028/0,038 ms com bypass. Esses valores estão abaixo da resolução útil para uma conclusão por frame e não demonstram ganho significativo; não são comparáveis diretamente ao benchmark anterior, mais complexo.

O A/B de contexto temporário repetiu, alternadamente, quatro aquecimentos e 20 amostras de 71 renderizações por amostra (mosaicos de 160 × 132 px, correspondentes a 128 px de saída mais bleed) com a mesma fonte previamente preparada. Simulando o comportamento anterior, cache habilitado em contextos distintos mediu 47,3 ms mediana/51,1 ms p95; o bypass agora usado no PNG mediu 46,7/51,2 ms. Não houve diferença significativa de tempo; o benefício demonstrado é manter o cache do editor sem churn. A medição cobre submissão de `renderMap` e criação/descarte dos canvases, não readback, compressão, exportação completa, FPS ou memória total.

**Resultado.** `tools/scripts/check-js.cmd` passou; `/tests.html` passou **153/153**, incluindo pixels cache/bypass exatos, LRU e limpeza, exportações repetidas e transformações não finitas. Não houve relaxamento de tolerância. A implementação de 64 entradas foi mantida com apenas o bypass dos contextos transitórios de exportação e dos transforms inválidos; pixels, seed, persistência, composição e dimensões PNG não mudaram. Não foi feita validação manual do editor nesta auditoria. A 7.4.0.3 permanece bloqueada conforme a decisão humana já registrada; a 7.4.0.4 não foi iniciada.

### Verificação final das correções CanvasPattern (2026-11-05)

Esta rodada conferiu a implementação e completou lacunas de regressão; não encontrou outro defeito de produção que justifique alterar o renderer.

O caminho de produção da exportação é `app.js` → `canvas-renderer.js` → `renderFullMap` → `renderFullMapImpl`. Todos os mosaicos criam contexto próprio, passam `bypassProceduralPatternCache: true` incondicionalmente a `renderMap` e reduzem o canvas a 1 × 1 no `finally`; iluminação, terreno, caminhos e efeitos passam pelo mesmo render. A falha de rasterização e o cancelamento após concluir uma banda também saem por `finally` e pela rotina comum de aborto/liberação. A busca no código confirmou que esse é o único caminho de exportação PNG da aplicação. Os previews do prefab e do visualizador de ruído usam contextos de elementos persistentes; o editor usa o contexto principal persistente.

Uma nova regressão confirma que duas exportações completas de 71 mosaicos preservam a entrada e o hit do editor. A mesma fixture com textura executa cancelamento e falha provocada após rasterizar uma banda; ambos preservam o padrão do editor, que continua acertando o LRU. Isso comprova o isolamento das referências JavaScript mantidas neste Map e o descarte/redimensionamento do canvas pelo código; não mede liberação imediata pelo GC, retenção de contexto por implementações nativas, heap total ou memória GPU.

A matriz browser adicionada exercita `NaN`, `Infinity` e `-Infinity` separadamente em X, Y, rotação e escala. No Chromium do teste, `DOMMatrix` cria matrizes não finitas e `CanvasPattern.setTransform` não lança; o preenchimento produz resultados de borda que podem diferir entre esses valores. O cache agora existente desvia cada caso para a criação direta e os testes comparam o resultado e qualquer exceção à referência direta, sem substituir nem normalizar os valores. A validação do projeto rejeita todos os 12 casos. `undefined` versus defaults explícitos, e `0`/`-0`, geram a mesma matriz, a mesma imagem e um hit, sem arredondar outros valores finitos. Transformações válidas distintas continuam exercitadas pela regressão original.

Outro teste promove uma entrada de padrão por hit, evicta seu tile proprietário do LRU de pixels usando 65 variantes distintas e confirma que a entrada associada foi removida mesmo sendo recente no LRU de padrões; reconstrução e `clearRendererCache` mantêm os pixels exatos. O limite de 64 e a política existentes não mudaram. O `Map` mantém referências a pattern/fonte/tile até evicção/limpeza; a API não permite inferir memória nativa ou GPU.

`tools/scripts/check-js.cmd` passou e `/tests.html` passou **155/155**, sem falhas; não houve mudança em tolerâncias nem benchmark novo, pois o código de produção não mudou nesta rodada. As medições anteriores (47,3/51,1 ms vs. 46,7/51,2 ms no lote de contextos temporários) permanecem sem ganho de tempo significativo e não são reclassificadas.

Esta auditoria não executou a validação manual específica dos terrenos no editor. Portanto, **a Etapa 7.4.0.3 permanece bloqueada** e a 7.4.0.4 não foi iniciada.

### Investigação pontual do readback de ruído (2026-11-06)

Os snapshots nomeados na solicitação não estavam disponíveis; esta entrada e o relatório [RENDERER-PERFORMANCE.md](./RENDERER-PERFORMANCE.md) atualizam os relatórios canônicos existentes. O escopo não autorizou avançar etapas e nenhum scheduler, cache regional, exportação, formato persistido, seed ou fórmula de ruído foi alterado.

**Medições.** No fixture sintético reconstruído de 234 objetos (192 paredes, 32 luzes, 10 caminhos ruidosos), Chromium 150 / Electron 43.8.3, viewport 960 × 640, zoom 1, iluminação desligada, cada um dos seis caminhos visíveis leu uma região de 122 × 63 (7.686 pixels) para a amostra e outra do mesmo tamanho para o destino. Uma execução fria anterior mediu 80,3 ms em `getImageData` do destino e 81,3 ms na fase inclusiva `noiseDestinationReadback`; uma nova execução instrumentada mediu 13,3 ms e 14,6 ms, respectivamente. A variação entre as execuções foi mantida explícita. Fases aninhadas não devem ser somadas ao renderer.

No passe diagnóstico, a extensão não transparente mediu 3.602 pixels ativos e um bounds de 118 × 55 (6.490 pixels), apenas 15,6% menor que a região lida. Um microbenchmark de readback, com seis regiões, cinco aquecimentos e 30 amostras alternadas, resultou em 2,4 ms de mediana para leitura integral e 2,4 ms para a leitura recortada; p95 de 4,7 ms e 3,9 ms. Os pixels da cópia recortada coincidiram exatamente com a parte correspondente da leitura integral. Esse ensaio mediu somente cópia/leitura e usou uma máscara sintética com os bounds medidos; não comparou composição integral nem quadro final.

**Conclusão e decisão.** As duas leituras continuam necessárias: a amostra fornece luma/alfa e o destino fornece os canais atuais e transparência. O loop já ignora pixels com alfa zero, e nenhum custo redundante foi comprovado. A hipótese de recortar por alfa exige uma varredura completa antes do readback; reduziu a área em 15,6% neste fixture, mas não melhorou a mediana do microbenchmark e duplicaria a varredura do sample. Não foi implementada por falta de ganho reproduzível e prova de equivalência do quadro completo. Ler diretamente o canvas principal também foi descartado por diferenças observadas em sondagens anteriores. O canvas temporário limitado já era reutilizado antes desta rodada.

O renderer recebeu apenas instrumentação diagnóstica para contar pixels não transparentes e medir seus bounds; o caminho de pixels não mudou. A regressão de composição existente agora verifica as chamadas/áreas de readback e o registro dos bounds. `tools/scripts/check-js.cmd` passou. `/tests.html` passou 155/156; a única falha foi a fixture do teste PixiJS indisponível (HTTP 403). Não houve comparação de composição candidata pixel a pixel porque nenhuma foi mantida; o teste de cópia recortada com delta zero não prova equivalência integral. Os números são sintéticos, sem validação em mapa real, e o fixture estava sem iluminação.

**Status:** manter a implementação atual e os diagnósticos; não alegar melhoria de latência/FPS. A Etapa 7.4.0.3 continua **bloqueada** e a 7.4.0.4 não foi iniciada.

### Auditoria dos diagnósticos e fixture PixiJS (2026-11-06)

Os arquivos solicitados `ETAPA-7.4.0-AUDITORIA(8).md` e `RENDERER-PERFORMANCE(20261106-040512).md` não estão no workspace. Esta atualização complementa os relatórios canônicos existentes.

**Diagnósticos.** A primeira versão do cálculo de bounds tinha um ramo por pixel e atualizações de coordenadas no loop de composição mesmo com diagnósticos desligados. Também chamava de `noisePixelsModified` a contagem de pixels elegíveis para a fórmula, que não prova alteração do RGB. Corrigi apenas a instrumentação: o cálculo de bounds e contagens agora ocorre em uma varredura separada, somente com diagnósticos habilitados, medida em `noiseActiveRegionDiagnostics`. Sem diagnósticos, o loop da fórmula não executa cálculos de bounds nem contador por pixel. O diagnóstico de `noisePixelsComposited` conta pixels com alfa do sample e do destino não zero nos quais a fórmula foi executada; não significa necessariamente RGB diferente.

As unidades ficam distintas: pixels lidos pelo sample/destino, área copiada ao canvas temporário, pixels percorridos pela fórmula, sample com alfa, pixels elegíveis à composição e área enviada a `putImageData`. Cada registro de região informa dimensões exatas, contagem de pixels ativos, retângulo mínimo que os contém e área desse retângulo. As listas mantêm as 200 regiões mais recentes; os contadores permanecem cumulativos. A varredura diagnóstica tem fase própria. `noiseDestinationReadback` continua inclusiva sobre as subfases de limpeza/cópia/leitura, portanto fases aninhadas não devem ser somadas.

O teste de composição compara todos os bytes RGBA com diagnósticos ligados e desligados, valida contagens e bounds contra os dados de alfa efetivamente lidos e confirma que o caminho sem diagnóstico não registra fases nem contadores. A comparação existente à fórmula mantém o limite anterior de no máximo um nível RGB; nenhum limite RGB/alfa foi aumentado. Não houve mudança na ordem/fórmula da composição, transparência, readbacks, `putImageData` ou pixels de produção.

**403 PixiJS.** O recurso era a fixture local já existente `wwwroot/tests/fixtures/renderer-basic.atlas.json`; o renderer PixiJS importa o bundle local `wwwroot/vendor/pixi/pixi.js`. A causa foi o teste ser aberto via `file://` enquanto usava um URL absoluto de site. `fetch("/tests/fixtures/renderer-basic.atlas.json")` resolveu para `file:///D:/tests/fixtures/renderer-basic.atlas.json`, fora da pasta confiável, e Chromium respondeu 403 (“File does not reside within a trusted folder.”). O URL direto do arquivo real funciona, assim como o endpoint HTTP local (200); não há dependência de servidor externo.

`tests.js` e `renderer-equivalence.js` agora resolvem a fixture com `new URL("../tests/fixtures/renderer-basic.atlas.json", import.meta.url)`. A intenção e cobertura do teste PixiJS foram preservadas; nenhum teste foi pulado ou removido. `tools/scripts/check-js.cmd` passou e `/tests.html` passou **156/156** no servidor local, incluindo o teste PixiJS, sem falhas.

## Auditoria da amostra real `testes2.atlas.json` (2026-11-06)

### Preservação, inventário e importação

O original em Downloads tem **109.168.851 bytes**, formato v3, mapa de 1.400 × 1.000 px. Original, backup e cópia de validação foram conferidos novamente; todos mantêm SHA-256 `B5E8479A45668C4EFAF6F78A4082E1F8C43CF26751D796F3F1C56159CF984528`. O original não foi sobrescrito. O mapa salvo localmente foi aberto novamente após recarregar a aplicação, com 39 objetos, 1.244 assets, seis tiles de superfície raster e 84 tiles raster de caminhos.

Inventário: 17 caminhos (15 rios e duas estradas, 5.810 pontos), 10 imagens, três paredes, uma porta e oito luzes; seis camadas. Há uma superfície raster `grass` com seis tiles no plano de fundo, iluminação e dia/noite ativos, dez caminhos com `water-ripple`, três com `transition-erosion` e quatro sem noise pattern. Não há objetos vetoriais de terreno.

Comparada à amostra anterior `testes.atlas.json` (108.807.782 bytes), a amostra atual tem 17 caminhos em vez de 19 (15 rios e duas estradas, em vez de 17 e duas), 5.810 pontos em vez de 7.136 e 84 tiles raster de caminhos em vez de 93; ambas têm 1.244 assets e seis camadas. A amostra anterior não tinha superfície raster, paredes ou luzes e estava com iluminação/dia-noite desligados. A amostra atual acrescenta cobertura real para superfície raster, parede, porta, luzes e composição dia/noite; ainda não contém terreno vetorial ou textos.

O limite portátil atual é 320 MiB; o limite agregado de assets e os limites de superfícies/caminhos raster são 100 MiB por categoria. O mapa está dentro desses limites: o arquivo tem 109.168.851 bytes; assets embutidos somam 104.849.556 caracteres, apenas 8.044 abaixo de 100 MiB; tiles de caminhos somam 3.032.996 caracteres e a superfície raster 632.380. A abertura e validação passaram sem erro de tamanho. A exportação JSON pela aplicação produziu outro arquivo de 109.168.851 bytes; `parseProjectFile` e `validateProject` o reabriram e confirmaram formato v3, dimensões, contagens de objetos/assets/tiles e o total de caracteres dos assets. Essa validação foi feita sem importar uma segunda cópia no armazenamento local.

### Problemas reproduzidos e correções

1. **Churn de tiles persistidos após inatividade.** Antes da correção, quatro segundos ociosos registraram 120 renders, 170 liberações e 170 decodificações. A causa foi a limpeza considerar referências de imagens de objetos/materiais, mas não os IDs dos tiles rasterizados de caminhos e superfícies. A correção em `renderer.js` mantém os IDs de todos os tiles persistidos do mapa separados de `lastRenderedAssetIds`; os primeiros ficam protegidos de evicção/limpeza, enquanto a semântica de liberação do exportador por bandas permanece. A regressão em `tests.js` falhava antes (158/159) e passou após a correção. Depois de aquecer o cache, uma janela ociosa de 2,507 s não registrou render, liberação, recarga ou readback. A abertura fria posterior teve 92 misses iniciais e zero liberações, mas não há abertura fria pré-correção equivalente; não se reivindica redução de latência geral.

2. **Estado de histórico inconsistente ao trocar de projeto.** `clearHistory` limpava as pilhas, mas deixava habilitados os botões do projeto anterior e não atualizava os snapshots usados pelos controles de iluminação/dia-noite. O caso foi reproduzido após troca de projeto com evento de configuração sem novo foco: o Undo podia restaurar o snapshot vazio anterior, embora o projeto real `testes` permanecesse intacto no armazenamento. `app.js` agora atualiza os botões e os snapshots ao limpar o histórico, e sincroniza esses snapshots ao restaurar Undo/Redo. O teste de regressão verifica pilhas vazias após `DocumentHistory.clear`; no navegador, abrir o mapa deixou Undo/Redo desabilitados, e editar dia/noite com Undo/Redo/Undo preservou 39 objetos, 1.244 assets, seis tiles de superfície e 84 tiles de caminho, com período final `day`.

### Desempenho medido no mapa real

Ambiente: Windows x64, Chromium 150 / Electron 43.8.3, viewport 872 × 780, DPR 1; mapa 1.400 × 1.000. As medições são de JavaScript e submissão síncrona ao Canvas 2D, não FPS, conclusão da GPU ou latência física. Zoom: cinco pares de aquecimento seguidos por 30 pares medidos; 60 `renderMap`, média 31,96 ms, p95 40,1 ms, máximo 50,1 ms. `drawLighting` teve média 8,42 ms, p95 11,9 ms e máximo 16,3 ms. O tempo síncrono dos handlers de zoom foi p50/p95/máximo de 33,2/40,1/51,1 ms para zoom-in e 32,8/34,9/48,4 ms para zoom-out.

Pan: cinco gestos de aquecimento e 30 gestos medidos produziram 65 renders; `renderMap` teve média 140,3 ms, p95 411,2 ms e máximo 444,6 ms; `drawLighting`, média 92,1 ms, p95 328 ms e máximo 414,2 ms. Houve 137 requests de render agendado, 56 coalescidos, 79 execuções agendadas, 28 frames de prévia e 32 construções/evicções de máscara dia/noite. O tempo de cada gesto no Playwright (p50/p95/máximo 268/956/961 ms) inclui ida e volta e espera do driver; não é medida de entrada física. A composição de iluminação domina esses renders de pan, mas não houve A/B equivalente nem teste de latência física que justifique mudar a política ou a fórmula. O cache de imagens reportou 92 imagens pinadas, estimativa anterior de 94.497.920 bytes, alvo estimado de 128 MiB e nenhuma ultrapassagem. `performance.memory` registrou 127.171.728 bytes usados após as provas, não um pico. A estimativa conservadora do exportador foi 262 MiB em 1× e 299 MiB em 2×; ambas são estimativas, não uso real medido.

### Edição, persistência, exportação e pendências

As edições manuais de caminho (cor e intensidade de ruído), parede (espessura), porta (abertura) e luz (intensidade) foram desfeitas/refeitas e terminaram restauradas; o estado salvo confirma cor do caminho `#579bb0`, intensidade de noise 1, parede 8 e luz 0,85. Dia/noite também terminou em `day`. O mapa foi fechado/recarregado no navegador e reaberto do armazenamento local sem perda das contagens.

PNG 1× e 2× foram exportados e decodificados no Chromium: `testes2-real-audit-1x.png` (1.400 × 1.000, 1.897.230 bytes) e `testes2-real-audit-2x.png` (2.800 × 2.000, 6.444.436 bytes). A inspeção visual do 2× não mostrou corte evidente nos elementos presentes. A referência pré-existente `testes2.png` tem 4.200 × 3.000 (3×), portanto não é uma referência de mesma escala; não foi feita comparação pixel a pixel entre resoluções incompatíveis. A tentativa de pincel sobre a superfície raster não produziu diferença persistida nos seis tiles; edição manual da superfície continua pendente. Cache regional de terreno vetorial também permanece não aplicável/pendente porque não há terreno vetorial neste mapa. Não foram validados textos nem todas as bordas/elementos parcialmente fora do documento.

`tools/scripts/check-js.cmd` passou; `/tests.html` passou **160/160**, sem falhas ou testes ignorados. O aviso do navegador sobre `getImageData`/`willReadFrequently` não foi falha. Os arquivos de código alterados nesta auditoria são `renderer.js` (pinning dos tiles ativos), `app.js` (sincronização de histórico) e `tests.js` (regressões); os relatórios canônicos também foram atualizados. **A Etapa 7.4.0.3 continua bloqueada** pela validação visual/manual incompleta; a 7.4.0.4 não foi iniciada. Não se declara ganho geral de desempenho nem validação completa do renderer.

### Continuação da auditoria real — cache, iluminação, raster e limite de assets (2026-11-06)

**Preservação e round-trip.** O original e o backup continuaram com 109.168.851 bytes e SHA-256 `B5E8479A45668C4EFAF6F78A4082E1F8C43CF26751D796F3F1C56159CF984528`; a cópia local `testes` foi usada nos testes. Depois de salvar, voltar à biblioteca e reabrir `testes`, o projeto manteve 39 objetos, 1.244 assets, seis tiles de superfície raster, 17 caminhos e iluminação/dia-noite ativos no período `day`. Os seis hashes dos tiles coincidiram com o baseline. Cor do pincel `#d8992c`, override habilitado, tamanho 36, suavidade 4, preset `soft` e textura `grass` foram restaurados antes do salvamento e conferidos ao reabrir e selecionar a ferramenta.

**Ciclo de vida do cache.** Com o mapa aquecido, 3 s de inatividade após zerar os diagnósticos produziram zero renders e zero liberações; permaneceram 92 imagens decodificadas e pinadas, estimadas em 94.497.920 bytes. Ao abrir `Mapa sem título`, o cache caiu para zero imagens/pins; ao reabrir `testes`, as 92 imagens foram carregadas de novo e pinadas. Isso confirma retenção enquanto referenciadas e liberação na troca de projeto, sem armazenamento permanente. A estimativa total de cache e as leituras de `performance.memory` são aproximadas, não picos de memória. Não foi induzida pressão de memória externa nem medida evicção LRU sob concorrência.

**A/B de iluminação durante pan.** Chromium 150 / Electron 43.8.3, Windows x64, viewport 872 × 780, DPR 1, zoom e trajetórias mantidos; quatro condições alternadas, cinco pares de aquecimento e 15 amostras por condição. Os tempos são submissões síncronas de JavaScript/Canvas 2D, não FPS, latência física ou conclusão da GPU. Cada linha contém mediana/p95/máximo em ms; fases aninhadas não devem ser somadas.

| Dinâmica | Dia/noite | `renderMap` | `drawLighting` | `drawDayNight` | `drawPointLights` | Renders / requests / coalescidos |
|---|---|---:|---:|---:|---:|---:|
| Ligada | Ligado | 90,95 / 92,15 / 92,15 | 7,83 / 7,95 / 7,95 | 6,75 / 7,00 / 7,00 | 0,95 / 1,05 / 1,05 | 31 / 225 / 126 |
| Desligada | Ligado | 89,90 / 93,63 / 93,63 | 6,85 / 15,10 / 15,10 | 6,80 / 15,03 / 15,03 | 0 / 0 / 0 | 35 / 225 / 127 |
| Ligada | Desligado | 72,13 / 83,60 / 83,60 | 1,13 / 2,05 / 2,05 | ≈0 | 1,05 / 1,85 / 1,85 | 41 / 225 / 125 |
| Desligada | Desligado | 71,90 / 80,27 / 80,27 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 42 / 225 / 136 |

O custo frio mais alto foi uma alteração real do ângulo 135° → 145°: uma reconstrução de máscara levou `drawDayNight` a 329,8 ms e o `renderMap` inclusivo a 452,8 ms. No pan aquecido seguinte, 15 chamadas tiveram hits da máscara e `drawDayNight` média de 7,93 ms. As quatro condições mostram que o custo aquecido de `drawLighting` é pequeno diante do tempo total variável de render; a reconstrução fria de máscara é comprovadamente cara, mas esta coleta não isolou uma mudança mínima que reduza pan sem risco visual. Nenhum código do renderer foi alterado.

**Edição raster, histórico e exportação.** Uma pincelada magenta real alterou somente o tile `(0,0)`, de 85.518 para 92.746 caracteres; os outros cinco tiles não mudaram. Undo e Redo foram exercitados; no estado final salvo, o tile `(0,0)` voltou ao SHA-256 baseline `73c4a4176b2bfe0a69af1b515ff4a7558557b3d63266ba1f474df8174b737285`, e os demais também coincidiram com seus hashes originais. A reabertura da cópia salva confirmou visualmente o patch. As exportações do estado editado, feitas na página que mantinha essa cópia aberta, foram comparadas às referências da mesma resolução: no PNG 1× (1.400 × 1.000), 6.144 pixels divergiram numa caixa de 98 × 81 em `(67,40)`, com 5.961 pixels magenta; no PNG 2× (2.800 × 2.000), a região editada teve 25.296 pixels diferentes e 23.672 magenta, enquanto uma região distante de 100 × 100 permaneceu idêntica. Após Undo/restauração, novas exportações do mesmo projeto foram pixel a pixel idênticas às referências: zero diferenças em 1× e 2×, com tamanhos de 1.897.230 e 6.444.436 bytes. Os PNGs foram capturados e decodificados como blobs pela interface de exportação; o harness não entregou um evento de download para persistir novas cópias dos arquivos.

**Limite agregado de assets.** A amostra abaixo do teto foi aberta; sua soma continua em 104.849.556 caracteres, apenas 8.044 abaixo de 100 MiB (104.857.600). `validateProject`, importação e exportação agora usam `dataUrl.length` e o mesmo predicado de limite; os caracteres da representação Base64/Data URL são ASCII e, portanto, um caractere equivale a um byte dessa representação, não ao tamanho binário decodificado do PNG. Tentar importar pela interface um PNG de 1.897.230 bytes foi rejeitado com mensagem explícita de que o projeto ultrapassaria 100 MiB. Após a falha, o projeto continuou com 1.244 assets e 104.849.556 caracteres; a verificação ocorre antes de `saveAsset` e da alteração de `project.assets`.

**Falha de exportação reproduzida e corrigida.** Antes da correção, `serializeProjectFile` exportou um projeto sintético com 104.857.601 caracteres de `dataUrl` em um arquivo de 104.859.553 bytes: o limite total de 320 MiB era aplicado, mas o teto de 100 MiB para a categoria assets não. `project-file.js` agora verifica a soma antes de iniciar a serialização. O helper compartilhado em `model.js` é usado pela validação, importação e exportação, sem alterar o teto. A regressão verifica abaixo do limite, o teto exato e um caractere acima; também confirma que a exportação rejeita o projeto excedente antes de produzir o arquivo. A validação Base64 linear foi preservada.

`tools/scripts/check-js.cmd` passou e `/tests.html` passou **161/161**, sem falhas. Esta continuação alterou `model.js`, `app.js`, `project-file.js` e `tests.js` para compartilhar e testar o limite agregado; não alterou o renderer nem o teto de 100 MiB. Permanecem pendentes: pressão de memória forçada, validação do cache regional em terreno vetorial (ausente neste mapa), textos e a matriz visual completa. A Etapa 7.4.0.3 continua bloqueada; a Etapa 7.4.0.4 não foi iniciada.

### Fechamento das validações pendentes — 2026-11-06

**Fixture vetorial e matriz de renderização.** Não há no repositório nem entre os projetos reais disponíveis uma fixture persistida de projeto vetorial antes da migração. O mapa `testes2` continua sendo apenas superfície raster para este aspecto; não foi convertido nem usado como substituto. Reutilizei o cenário sintético já definido em `tests.js`, sem o persistir: projeto 1.800 × 1.200, fundo `#b9a17c`, três objetos `type: "terrain"` (grass/sand/stone), pattern `terrain-grain`, intensidades 0,12/0,28/0,45 e `terrainSurfaces.length === 0`. Como é uma fixture criada em memória nesta rodada, não há arquivo/tamanho/hash persistido a registrar; não alego que seja um projeto real.

Desenho direto e regional foram comparados com contextos Canvas 2D de produção equivalentes (`willReadFrequently:false`), viewport 960 × 640 e origem igual. A cache estava pronta ao comparar, com 12/4/1 regiões em zoom 0,5×/1×/2×; `pendingBuilds` era zero. Houve 5/47/489 canais RGB diferentes, deltas máximos 1/1/2 e zero canais alfa diferentes, respectivamente. Isso confirma diferenças não nulas; não se declara equivalência nem se aprova tolerância. A comparação visual lado a lado em tela foi inspecionada em 1× e não mostrou perda macroscópica evidente naquele recorte. O screenshot permaneceu como evidência da sessão do navegador, não como arquivo versionado. Os testes existentes também executam pan dentro de regiões, passagem pela fronteira em x = -512, fallback enquanto uma região está pendente, retorno a escala preparada e invalidação/reconstrução local. A edição invalida uma região e a regressão verifica as outras por hits e pixels no recorte testado.

A matriz sem ruído e a comparação integral 2× continuam sendo evidências históricas do relatório de 02/11, não foram repetidas como inspeção manual nesta sessão. Não foram capturados screenshots de todos os zooms, edição, save/reopen e exportação da mesma fixture vetorial. Não há validação visual de um mapa real com terreno vetorial, nem revisão de todos os limites parcialmente visíveis. Portanto, esta matriz não fecha a validação visual manual pedida.

**Pressão controlada e evicção LRU.** Usei somente uma fixture vetorial descartável em memória; não alterei projetos reais nem a política de cache. Ao preparar 12 regiões em 1,5×, o cache regional estimou 33.368.256 bytes (12 entradas) e o total estimado do renderer 38.719.520 bytes. A mudança para 1,25× induziu uma evicção; durante a preparação havia três builds pendentes, 20 entradas e 48.049.856 bytes regionais. Após terminar, foram duas evicções cumulativas, 22 entradas e 49.508.192 bytes, abaixo do limite de 50.331.648. A regressão de pressão existente comparou fallback completo com o direto e exigiu zero canais divergentes durante a preparação; agora também exporta PNG após a evicção, confirma 1.800 × 1.200 e exige zero hits dos tiles exclusivos do viewport. A exportação observada produziu 117.296 bytes.

Para testar referências ativas sob pressão do cache de imagens, criei sete PNGs sintéticos descartáveis de 2.304 × 2.304 e os referenciei por objetos ativos. A cache estimou 148.635.648 bytes decodificados, 14.417.920 acima do alvo de 134.217.728; as sete imagens permaneceram pinadas e zero foram liberadas. A limpeza explícita posterior deixou zero imagens e zero bytes estimados. Leituras de heap JavaScript foram 6.633.421 bytes antes, 7.591.620 durante e 7.591.620 depois; não medem buffers de imagem nativos/Canvas/GPU. `performance.measureUserAgentSpecificMemory` não estava disponível (`crossOriginIsolated === false`), e a memória RSS/total do processo/browser não foi observável. Assim, foi exercitada a pressão/evicção das caches controladas e o pinning ativo; não foi simulado esgotamento de memória física do sistema.

**Limite de assets revalidado.** A cópia descartável do mapa real foi importada na interface; seu armazenamento tinha 1.244 assets e 104.849.556 caracteres. A tentativa de importar o PNG 1× existente foi recusada com mensagem de limite; após a falha, os mesmos 1.244 assets e 104.849.556 caracteres persistiram. O projeto de teste e seu armazenamento local foram removidos ao final; a biblioteca ficou vazia. A verificação de hash/tamanho confirmou novamente o original e o backup, ambos 109.168.851 bytes e SHA-256 `B5E8479A45668C4EFAF6F78A4082E1F8C43CF26751D796F3F1C56159CF984528`.

O teste automatizado de fronteira passou para abaixo do teto, exatamente 100 MiB e um caractere acima; a serialização excessiva foi rejeitada antes de produzir Blob e sem modificar o projeto. A importação da interface também rejeitou o excedente sem mutar o projeto real importado. O teto de 100 MiB, o limite total de 320 MiB e a validação Base64 linear permaneceram inalterados.

**Resultado e status.** O único arquivo de código alterado nesta etapa de fechamento foi `tests.js`, acrescentando exportação PNG após uma evicção regional e verificando dimensões e não reutilização dos tiles de viewport. Uma primeira execução no tab já reutilizado parou de avançar durante um teste existente de reamostragem; encerrei esse tab de teste e repeti a suíte em uma página isolada, que terminou com `/tests.html` **161/161**, incluindo o limite de assets, LRU, pressão ruidosa, persistência/PNG e a nova exportação após evicção. `tools/scripts/check-js.cmd` passou. Não houve alteração no renderer, em `model.js`, `app.js`, `project-file.js`, formato, fórmulas ou tolerâncias.

**A Etapa 7.4.0.3 permanece bloqueada.** Faltam uma fixture de projeto real com terrenos vetoriais e hash/tamanho associados, inspeção manual da matriz completa nos zooms 0,5×/1×/2× com ruído ligado/desligado e fronteiras, e diagnóstico de memória total do processo em ambiente que o exponha. As diferenças RGB regionais medidas não têm tolerância aprovada. Próximo passo mínimo: obter um projeto de teste genuinamente vetorial (ou autorização para promover a fixture sintética como cobertura complementar, sem chamá-la de real) e concluir a revisão visual manual nas telas e exportações equivalentes. A Etapa 7.4.0.4 não foi iniciada.

### Continuação focada — cache, fluidez e smoke test real — 2026-11-06

**Origem das estimativas e orçamento.** Os 49.508.192 bytes são `terrainTileCacheBytes`: a cache LRU regional de terreno tem teto rígido de 48 MiB (50.331.648 bytes) e terminou abaixo dele após duas evicções. Os 14.417.920 bytes acima do orçamento pertencem a outra métrica: a estimativa RGBA da cache de imagens decodificadas, somada de `naturalWidth × naturalHeight × 4` por entrada em `loadedImages`. O alvo dessa cache é 128 MiB (134.217.728 bytes), explicitamente aproximado e best-effort. Na fixture de pressão, sete imagens distintas de 2.304 × 2.304 totalizaram 148.635.648 bytes estimados. Todas eram referências vivas do mapa; `activeMapImageIds`/`lastRenderedAssetIds` as mantiveram pinadas. Não foi identificada contabilização duplicada nessa amostra nem falha da LRU regional.

O excedente de imagens ativas é uma exceção legítima para o working set vivo, não um teto rígido: evictá-las poderia provocar descarte/redecode sem reduzir a necessidade do mapa. Imagens não referenciadas são liberadas pela limpeza periódica; `clearRendererCache` zera a cache decodificada e as referências ao trocar de projeto. Zoom cria entradas regionais sujeitas ao orçamento LRU, não cópias adicionais dessas imagens decodificadas. A evidência disponível não reproduziu crescimento persistente sem limite; um mapa ativo cuja soma RGBA exceda 128 MiB pode, contudo, permanecer acima do alvo. Não foi alterado orçamento, tile, pinning ou renderer.

**Smoke test visual com projeto real.** A cópia descartável `testes2.validation-copy.atlas.json` (109.168.851 bytes; hash igual ao original) foi importada na interface e exibida no Canvas 2D. Foram feitos pan e zoom repetidos e alternância entre desenho livre, estrada, rio e terreno; também foi tentado um ciclo de gesto/Undo/Redo/Undo. Ao trocar de ferramenta com um caminho ainda em construção, a aplicação pediu confirmação para descartá-lo; a confirmação foi aceita explicitamente. Como esse roteiro foi interrompido pelo diálogo, fiz em seguida uma verificação isolada de pan/zoom por 135 segundos (três intervalos de 45 s), com movimentos e zoom alternados e uma nova sequência de zoom após a espera. Ao final, o editor continuava visível, o estado indicava salvo e não houve `pageerror`. A cópia foi removida da biblioteca local, que voltou a ficar vazia. Isso é evidência de responsividade visual para esse cenário, não de latência medida nem aprovação funcional de cada gesto ou da matriz visual completa. Não foram coletados tempos de render, latência ou FPS.

O usuário relata que o uso real das ferramentas ficou significativamente mais fluido. Esse relato foi registrado como evidência qualitativa, sem extrapolação quantitativa. Original, backup e cópia de teste foram conferidos após a sessão: 109.168.851 bytes e SHA-256 `B5E8479A45668C4EFAF6F78A4082E1F8C43CF26751D796F3F1C56159CF984528` para cada arquivo; nenhum foi alterado.

**Verificação e decisão.** `tools/scripts/check-js.cmd` passou; a página `/tests.html` foi recarregada e concluiu 161/161 testes, sem falhas ou testes pendentes. Não houve alteração de código de produção nem dos arquivos de projeto no disco; a cópia importada para o navegador foi removida ao final. Formato, PNG, ruído, tolerâncias e orçamento de cache permaneceram inalterados. Somente este relatório e `RENDERER-PERFORMANCE.md` foram atualizados. A Etapa 7.4.0.3 continua **bloqueada**: não existe fixture persistida genuinamente vetorial entre os projetos encontrados, as diferenças RGB direto/regional seguem sem tolerância aprovada, a matriz manual integral continua incompleta e memória total/RSS não foi observável. A Etapa 7.4.0.4 não foi iniciada.

### Continuação manual — histórico e reabertura — 2026-11-06

Em uma nova cópia importada do projeto real, uma pincelada de terreno foi concluída pela interface. Os controles refletiram a sequência esperada: após pintar, Undo habilitado/Redo desabilitado; após Undo, Undo desabilitado/Redo habilitado; após Redo, Undo habilitado/Redo desabilitado; após o Undo final, Undo desabilitado/Redo habilitado. O projeto foi salvo, fechado pela navegação à biblioteca e reaberto. O estado reaberto indicou “Salvo neste dispositivo” e ambos os controles de histórico estavam desabilitados, como esperado após carregar um novo histórico. A cópia foi então removida pela interface; a biblioteca local ficou vazia.

Após reabrir, foram iniciados ciclos adicionais automatizados de pan/zoom, mas a execução não devolveu um resultado final verificável. Esse intento não é contado como teste concluído nem como prova de ausência de erros. O smoke anterior de pan/zoom por 135 segundos permanece a evidência limitada já descrita acima; esta tentativa não altera essa conclusão.

O original, o backup e a cópia em disco continuaram com 109.168.851 bytes e SHA-256 `B5E8479A45668C4EFAF6F78A4082E1F8C43CF26751D796F3F1C56159CF984528`. Nenhum arquivo de projeto foi editado. A reabertura exercitou o mapa raster; não validou cache regional de terreno vetorial. O bloqueio da 7.4.0.3 permanece, e a Etapa 7.4.0.4 não foi iniciada.

### Continuação controlada — busca de fixture e smoke na cópia real — 2026-11-06

**Busca de terreno vetorial persistido.** A busca cobriu todos os `*.atlas.json` encontrados no workspace e em `C:\Users\arthu\Downloads`, incluindo `Mapa-sem-título.atlas.json`, `testes.atlas.json`, `testes2.atlas.json`, `testes2.validation-copy.atlas.json`, `testes2-real-audit-roundtrip.atlas.json` e `wwwroot/tests/fixtures/renderer-basic.atlas.json`. A busca por `"type":"terrain"` não encontrou ocorrências nesses projetos; a revisão/inventário anterior confirma que `testes2` e suas cópias contêm superfícies raster, não objetos vetoriais. Os relatórios já registram a fixture sintética de três materiais e ruído, mas ela não é projeto persistido e não foi promovida a evidência real. A biblioteca local do navegador estava vazia no início da validação. Portanto, **não há fixture persistida genuinamente vetorial com ruído ativo disponível nesta rodada**; cache regional vetorial e a matriz visual pedida continuam bloqueados por indisponibilidade da fixture apropriada.

**Smoke test real, somente em cópia raster descartável.** Importe-se `testes2.validation-copy.atlas.json` pela interface Canvas 2D; sua presença de superfícies raster já é conhecida e ela não foi usada como prova de cache vetorial. Foram concluídos seis ciclos de zoom por roda e pan por arraste com Espaço, sem gesto de desenho pendente. Em seguida, foi concluída uma pincelada de terreno e exercitado o estado dos controles: edição (Undo habilitado/Redo desabilitado), Undo (Undo desabilitado/Redo habilitado), Redo (Undo habilitado/Redo desabilitado) e Undo final (Undo desabilitado/Redo habilitado). A cópia foi salva, saiu-se para a biblioteca e reabriu-se o projeto; o status indicou “Salvo neste dispositivo” e ambos os controles de histórico ficaram desabilitados após a reabertura. Não foram observados erros de console ou `pageerror` durante a sequência registrada. A cópia foi excluída pela interface, e a biblioteca voltou a ficar vazia. O exercício valida apenas o fluxo de interação/histórico/persistência raster deste mapa, não a cache vetorial, diferenças direto/regional nem a matriz manual de exportação solicitada.

**Verificação desta rodada.** Após a reabertura e exclusão, original, backup e cópia descartável em disco continuaram com 109.168.851 bytes e SHA-256 `B5E8479A45668C4EFAF6F78A4082E1F8C43CF26751D796F3F1C56159CF984528`. `tools/scripts/check-js.cmd` passou. A página `/tests.html` foi recarregada e concluiu **161/161**, com 0 falhas e 0 pendentes. Não houve alteração de produção, mapas, persistência, PNG, ruído, tolerâncias ou limites de cache; somente os dois relatórios canônicos receberam este registro. **A Etapa 7.4.0.3 permanece bloqueada** por ausência de fixture vetorial persistida adequada, diferenças RGB regional sem decisão aprovada e matriz visual manual incompleta. A Etapa 7.4.0.4 permanece não iniciada.

### Incremento isolado de caminhos livres — reuso do canvas de rasterização — 2026-11-07

**Relação com as etapas.** A próxima linha do plano é caminhos livres. A prévia coalescida já existia; o gesto concluído rasteriza o acabamento em tiles PNG persistentes, uma vez por tile. Este trabalho usa somente o fluxo de caminhos e não depende da cache regional de terreno, da fixture vetorial ou dos resultados visuais da 7.4.0.3. Assim, a pendência da 7.4.0.3 não bloqueia este incremento independente. Isso não aprova a 7.4.0.3 nem declara concluída ou validada integralmente a 7.4.0.4; as demais validações de caminho e de interação continuam pendentes.

**Problema e correção.** `rasterizeFreehandPath` criava um elemento canvas e um contexto 2D por tile, mesmo sendo uma operação sequencial de rasterização do mesmo caminho. Agora cria um canvas/contexto temporário por operação, limpa o tile após obter sua PNG e envolve cada transformação de tile em `save`/`restore`. O canvas continua sendo reduzido a 1 × 1 no `finally`, inclusive em falha. O tamanho de tile (512 px), conteúdo, geometria vetorial persistida, codificação PNG, limites e formato do projeto não mudaram.

**Baseline e resultado pareado.** No Chromium 150 / Electron 43.8.3, Windows x64, medi 20 pares alternados, após quatro aquecimentos, de uma estrada livre sintética sem ruído, com 28 pontos, 1.800 × 520 px, largura 28 px e cinco tiles visíveis. A referência reproduziu o fluxo anterior de canvas/contexto novo por tile; o caminho novo chamou `rasterizeFreehandPath`. A duração medida cobre rasterização, leitura alfa e codificação PNG síncronas; não é latência de entrada, FPS nem conclusão da GPU.

| Caminho | Mediana | p95 |
|---|---:|---:|
| Referência: canvas/contexto novo por tile | 30,7 ms | 36,2 ms |
| Reuso do canvas/contexto | 23,4 ms | 32,4 ms |

Os cinco tiles tiveram coordenadas e Data URLs PNG idênticas nos dois caminhos. Nesta amostra sintética, a mediana observada caiu 23,8%; o p95 caiu 10,5%. O resultado é local e não garante o mesmo ganho em outros tamanhos, materiais, ruído ou navegadores.

**Regressão e verificação.** A regressão de rasterização livre calcula os tiles de referência com canvases independentes e compara coordenadas e Data URLs exatas com os tiles persistidos; as verificações existentes de renderização vetorial, serialização/reabertura, Undo/Redo, exportação em 2×, rerasterização e determinismo continuam na suíte. `tools/scripts/check-js.cmd` passou e `/tests.html` concluiu **161/161**, sem falhas ou pendências.

**Estado e próximo passo.** A 7.4.0.3 segue bloqueada por deltas RGB sem decisão aprovada e validação visual manual incompleta. Foi implementado um incremento restrito do caminho livre, independente dessa cache; a 7.4.0.4 não está validada como etapa completa. O próximo teste executável é um gesto livre real no editor, seguido de Undo/Redo, salvar/reabrir e exportação, medindo separadamente rasterização com e sem ruído e confirmando os PNGs. Só então decidir se há outro gargalo de caminhos comprovado antes de avançar ao item de rios/estradas. Canvas 2D continua sendo o renderer de produção.

### Continuação de desempenho — índice de junções sem paredes — 2026-11-07

**Implementação.** `drawMapContentImpl` construía `layerById` e, principalmente, um `objectOrder` para todos os objetos em cada render, embora esses mapas só fossem usados para desenhar junções de paredes. A cena já mantém `objectsByType` e `layersById`; o cálculo agora consome a lista de paredes dessa cena, retorna um mapa vazio compartilhado quando não há paredes ou nenhuma parede vetorial elegível para junções, e constrói a ordem apenas para paredes quando necessária. A ordem relativa entre paredes continua a mesma, pois `objectsByType` preserva a ordem dos objetos. Nenhuma geometria, dado persistido ou política de cache mudou.

**Medição isolada antes/depois.** Chromium 150 / Electron 43.8.3; projeto sintético de 4.000 caminhos em camada oculta, cena aquecida, canvas 640 × 400, cinco aquecimentos e 20 amostras. O caso isola o custo do índice sem objetos visíveis; não é mapa real nem promessa de ganho em todas as cenas.

| Métrica | Antes | Depois |
|---|---:|---:|
| Fase `wallJunctionIndex`, média | 0,190 ms | 0,005 ms |
| Render síncrono, mediana / p95 | 0,3 / 0,5 ms | 0,1 / 0,3 ms |

O contador confirmou 20 bypasses sem paredes e zero paredes indexadas. Os tempos absolutos são pequenos e sujeitos à resolução do timer; não são FPS, latência física ou conclusão da GPU. O benefício estrutural demonstrado é deixar de alocar/percorrer um `Map` de 4.000 objetos por chamada quando não há paredes.

**Verificação.** Nova regressão cria 1.000 objetos ocultos sem paredes, exige o bypass e compara todos os pixels com a mesma composição sem esses objetos. As regressões existentes de junções L/T/cruzamento continuam ativas. `tools/scripts/check-js.cmd` passou; `/tests.html` concluiu **162/162**, sem falhas ou pendências.

**Candidato de ruído descartado.** Foi medido o readback direto no contexto `willReadFrequently` dos tiles como alternativa à cópia pelo buffer. No cenário sintético ruidoso, o tempo de fase do readback não caiu de forma reproduzível; as execuções completas tiveram variação alta. A alteração experimental foi removida e o caminho buffered de produção foi preservado. Não foi declarada melhoria de composição de ruído.

**Próximo trabalho.** Seguir a área prevista de rios/estradas e obter um perfil pareado de composição ruidosa no contexto real do editor, separando o primeiro render, pan/zoom e previews. O readback direto não deve ser retomado sem um novo mecanismo ou medição que mostre benefício e equivalência. A 7.4.0.3 permanece bloqueada pelos deltas RGB e matriz manual incompleta; estes incrementos independentes não aprovam a 7.4.0.3 nem a 7.4.0.4. Canvas 2D permanece em produção.

### Continuação do renderer de paredes — junções com materiais e opacidade — 2026-11-07

Este ajuste pertence à Ferramenta 4 da Etapa 7 e não altera o gate independente da cache regional 7.4.0.3. `drawWallJunctionPatch` agora omite o patch quando as paredes incidentes diferem em asset/pattern/cor ou transformação de material; aplica o mesmo limite anterior para opacidade de objeto/camada diferente de 1. Assim, o patch não atribui arbitrariamente o material da última parede nem muda a composição alfa. As paredes continuam desenhadas individualmente e a sobreposição visual no nó permanece uma limitação aceita.

A matriz sintética L/T/cruzamento, espessuras variadas, material/cor distintos, opacidade, aberturas vinculadas, luz e PNG por bandas foi exercitada visualmente. Regressões verificam equivalência pixel a pixel connected/disconnected nos estilos mistos e no PNG 2×, incluindo dimensões. `tools/scripts/check-js.cmd` passou; `/tests.html` concluiu **164/164**, sem falhas ou testes pendentes. Não houve benchmark ou mudança de performance mensurada; não se altera a conclusão RGB da 7.4.0.3 nem se declara equivalência universal.

**Reteste global em 08/11/2026:** `tools/scripts/check-js.cmd` passou e `/tests.html` concluiu **149/149**, sem falhas ou pendências. Este é o resultado atual da suíte; a contagem 164/164 acima permanece como evidência histórica da execução anterior, não como resultado do reteste.

### Retomada — smoke de caminho livre e perfil de caminhos com ruído

**7.4.0.4 — gesto real no editor.** Em Chromium 150 / Electron 43.8.3, Windows x64, no origin isolado `http://localhost:5176/`, criei o projeto temporário “Freehand path real-gesture smoke” e desenhei um caminho de estrada em modo `Pincel livre` com movimentos reais do ponteiro. O documento salvo continha 209 pontos e cinco tiles raster PNG; o caminho foi visto no Canvas 2D. Undo removeu o objeto persistido; Redo restaurou-o. Autosave/salvamento manual e reabertura mantiveram objeto, pontos e tiles. A exportação PNG foi validada pelo próprio fluxo do aplicativo em **1.400 × 1.000 px**, 0,4 MB, e o status confirmou download solicitado. Não se confirmou a gravação física do arquivo.

Ao final, removi somente o projeto temporário com seu ID conhecido. A verificação após reload encontrou zero projetos, assets, prefabs e metadados no IndexedDB isolado. Nenhum dado da origem principal foi acessado ou alterado. O smoke fecha as etapas operacionais solicitadas para 7.4.0.4 neste ambiente; não certifica outros navegadores nem substitui testes automatizados/validações futuras.

**7.4.0.5 — perfil atual, sem otimização.** A fixture em memória usou um path de rio ou estrada com 80 pontos, bounds 620 × 320, largura 48/36, pattern local `transition-erosion`, intensidade 0,3 e projeto 1.800 × 1.200. O Canvas foi 960 × 640, contexto 2D padrão (`willReadFrequently: false`), Chromium 150 / Electron 43.8.3. Foram feitos dois aquecimentos e oito amostras por combinação, com cache de ruído do editor habilitada/desabilitada. Os números são tempo síncrono de `renderMap`, não FPS, latência física do ponteiro, conclusão da GPU ou smoke de gesto:

| Caminho | Cache | Mediana / p95 (ms) |
|---|---|---:|
| Rio, primeiro render frio | bypass / editor | 51,3 / 63,8 · 61,0 / 74,1 |
| Rio, pan | bypass / editor | 30,4 / 33,9 · 26,6 / 34,7 |
| Rio, zoom 0,85×–1,15× | bypass / editor | 31,2 / 36,3 · 31,9 / 33,4 |
| Rio, preview alterado | bypass / editor | 29,9 / 36,1 · 29,7 / 33,1 |
| Estrada, primeiro render frio | bypass / editor | 51,5 / 57,2 · 50,0 / 51,3 |
| Estrada, pan | bypass / editor | 28,0 / 34,5 · 18,7 / 31,4 |
| Estrada, zoom 0,85×–1,15× | bypass / editor | 29,8 / 35,8 · 31,2 / 37,3 |
| Estrada, preview alterado | bypass / editor | 31,2 / 35,7 · 28,8 / 34,3 |

O percentil reportado usa o mesmo quantil interpolado por índice `floor((n−1)×0,95)` do harness; com oito amostras, ele corresponde ao segundo maior valor e continua instável. A variação e a diferença mista entre cache ligada/desligada não sustentam uma otimização específica. O perfil é um probe sintético do renderer, não da tela completa com input, layout e apresentação física; não foi alterado código de produção.

### Pendência RGB 7.4.0.3 — proposta baseada nas medições disponíveis

As medições documentadas após a correção do fallback híbrido reduziram o caso integral 2× com ruído de 359.003 canais divergentes (122.411 pixels, delta máximo 73, com perda visual de stroke) para **zero canais divergentes** nessa mesma fixture, mantendo alfa idêntico. Ainda foram medidos: viewport 2× com ruído, 489 canais / 340 pixels / delta máximo 2; mapa integral 2× sem ruído, 2.638 canais / 1.908 pixels / delta máximo 2; viewport 1× com ruído, 47 canais / 26 pixels / delta máximo 1. Esses valores são históricos do relatório, não foram medidos novamente nesta retomada. PNG versus referência direta é outro caminho: a fixture 2× ruidosa teve 5.864 canais / 4.029 pixels / delta máximo 9, alfa idêntico; não deve ser misturada à tolerância do cache regional.

**Proposta para decisão, não critério aprovado:** manter igualdade exata no mapa integral 2× ruidoso que reproduziu a perda grave; para os deltas regionais residuais documentados, considerar no máximo delta RGB **2 por canal**, alfa exatamente igual e no máximo **0,0553% dos pixels** diferentes (340/614.400, o maior percentual medido na matriz de viewport). O percentual e o limite derivam do pior caso residual observado; não demonstram que toda diferença nesse envelope seja visualmente aceitável.

Antes de aceitar essa proposta, ainda é necessária inspeção visual manual lado a lado da matriz regional completa (0,5×/1×/2×, ruído ligado/desligado, materiais e fronteiras) e PNGs relevantes, com atributos de Canvas equivalentes, em página visível e sem redimensionar a comparação. Verificar explicitamente que não haja stroke perdido, seam, halo, linha ou alteração de alfa. O risco de aceitar é mascarar defeitos localizados que cabem na contagem agregada; o risco de exigir igualdade universal é bloquear diferenças residuais de rasterização intermediária que podem ser imperceptíveis, sem evidência visual suficiente para distingui-las. A decisão continua dependendo de revisão/aprovação; 7.4.0.3 permanece bloqueada.

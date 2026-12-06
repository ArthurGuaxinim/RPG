# Etapa 7 — arquitetura e plano de validação

Estado: **histórico/superado**. Este protocolo descrevia a arquitetura anterior à migração de schema v2, quando névoa de guerra fazia parte do editor. A implementação atual removeu essa funcionalidade estruturalmente; somente a iluminação dinâmica e os bloqueadores de luz permanecem ativos. Todas as descrições de canal `vision`, exploração, máscaras, fog, benchmarks com fog e testes de fog nas seções abaixo são registros da revisão histórica, não contratos ou medições atuais. As afirmações de persistência, cache e exportação também precisam ser lidas como evidências daquela revisão, exceto quando confirmadas novamente no quadro de auditoria ao final.

## Responsabilidades e estados independentes

- Canvas 2D (`wwwroot/src/renderer.js`) permanece o renderer de referência para viewport e exportação. PixiJS, se ativado por URL, continua experimental.
- A geometria de bloqueio é derivada dos objetos do projeto por canal (`light` e `vision`). Paredes, portas/janelas e objetos com oclusão configurada alimentam `blockingSegments`; o resultado usa assinatura das propriedades geométricas relevantes e um cache de oclusão limitado.
- Consultas locais usam segmentos relevantes ao raio/viewport e, para conjuntos maiores, um índice espacial transitório associado ao conjunto de segmentos. Cálculo de interseção, seleção de candidatos e instrumentação podem compartilhar utilitários; as listas efetivas de bloqueio continuam separadas por canal.
- Iluminação dinâmica calcula polígonos de visibilidade atuais para fontes de luz/regiões a partir dos bloqueadores de luz. Dia/noite também consome geometria de obstáculos, mas seus efeitos de cor/sombra são distintos.
- Névoa separa: edição manual (`fog.strokes`); exploração persistente (`fog.explored` e `fog.exploredTiles`); visibilidade atual automática (`fog.visibleRegions` e `fog.visibleTiles`); e oclusão de visão, derivada do canal `vision`. A exploração não deriva de iluminação e não implica visibilidade atual.
- Os clips `Path2D` da composição de névoa são transitórios por renderização. As máscaras finais de fog, a visibilidade de luz e o estado persistente de exploração não devem ser compartilhados como um único cache.

## Dependências e invalidação observadas

| Resultado derivado | Entradas que devem validar o resultado | Invalidação atual / cuidado |
|---|---|---|
| Segmentos que bloqueiam luz | geometria, rotação, espessuras, propriedades `blocksLight`/`lightPasses`, estado de porta/janela, forma de oclusão e dados de asset alfa | Assinatura geométrica por projeto; manter independência do canal de visão. |
| Segmentos que bloqueiam visão | mesmas entradas geométricas e `blocksVision`, sem inferir da iluminação | Assinatura por projeto/canal; mudança de porta aberta deve atualizar o resultado. |
| Índice espacial de segmentos | identidade e conteúdo imutável da lista de segmentos | WeakMap por lista; não reutilizar após reconstrução de bloqueadores. |
| Polígono atual de luz/visão | posição, alcance, canal e lista completa de bloqueadores relevantes | Chave de visibilidade atual inclui dependências do projeto; não transformar em exploração persistente. |
| Máscaras automáticas de névoa | pontos de visão ativos/vinculados, alcance, bloqueadores de visão e propriedades do mapa | Recalcular visibilidade atual após mudança geométrica; exploração histórica permanece até ação de apagar/restaurar suportada. |
| Paths/tiles transitórios para compor fog | regiões/tile RLE em viewport, viewport e ação de composição | Reutilização local à chamada; descartar no fim da renderização. |

Antes de ampliar caches, verificar que a chave cobre todas as entradas acima. Se a região alterada não puder ser limitada com segurança, invalidar amplamente. Não introduzir observadores genéricos ou cache regional persistente sem medição e regra de descarte.

## Benchmarks reproduzíveis

1. Inicie o servidor local conforme `README.md`.
2. Abra `/renderer-stage5-benchmark.html` para perfis de cena e exportação, e `/renderer-stage55-benchmark.html` para renderização de assets, iluminação, bloqueadores e fog com pan simulado.
3. Para o cache de desenho, abra `/renderer-cache-benchmark.html`. O cache é opt-in e não deve ser ativado no produto como parte da Etapa 7 sem ganho repetível.
4. Execute pelo menos cinco aquecimentos e três repetições de 20 amostras por perfil, mantendo o mesmo navegador, viewport, mapa, zoom e ordem. Registre as condições do dispositivo.
5. Reporte mediana, p95, p99, tempo inclusivo da submissão Canvas, fases diagnósticas, redesenhos de cena-base, segmentos/candidatos geométricos, hits/misses e estimativa de memória dos caches. O tempo síncrono não mede conclusão da GPU nem latência física do ponteiro.

Perfis mínimos:

- simples: poucos objetos, sem luz dinâmica nem névoa;
- médio: assets, paredes, portas/janelas e algumas luzes;
- denso: bloqueadores numerosos, fontes de luz, regiões exploradas/visíveis e pinceladas manuais;
- cada perfil deve repetir com luz/fog desligados e ligados separadamente e em conjunto.

O relatório de performance existente registrou perfis densos de fog em torno de **40,5 ms de mediana, 48,6 ms p95 e 52,6 ms p99** numa execução controlada anterior. Esses números são referência histórica, não linha de base desta continuação nem prova de regressão/ganho do código atual.

## Testes visuais e funcionais de entrada

A suíte `/tests.html` já contém fixtures para interseção de raio, visibilidade atrás de parede, abertura/fechamento de portas, passagem de luz em janelas, encaixe de janelas, sombra junto a vértices, estados oculto/explorado/visível, edição/restauração de névoa e reuse/invalidação de bloqueadores.

Na Etapa 7, expandir a matriz de imagem para:

- paredes simples, cruzamentos, quinas, segmentos rotacionados e bloqueadores próximos;
- portas abertas/fechadas e janelas com as combinações de passagem de luz/visão;
- imagens alfa, polígonos de oclusão, bloqueio personalizado e asset ausente;
- luzes em ambos os lados dos bloqueadores, pontos de visão independentes e associados a tokens;
- áreas de luz, regiões exploradas, tiles RLE e pinceladas manuais em bordas do viewport;
- mover, girar, redimensionar, ocultar, bloquear e desfazer/refazer objetos durante a sessão;
- exportação PNG independente de pan, zoom, cache de viewport e máscara transitória.

Para cada captura, comparar pixels do renderer direto com o candidato, além de verificar o estado serializado do projeto e o estado explorado/visível após reabertura.

## Protocolo A/B

1. Conservar o renderer direto Canvas 2D como controle e caminho de fallback.
2. Ativar uma única mudança candidata atrás de parâmetro de teste; não misturar cache de fog, luz e mudança de resolução na mesma comparação.
3. Usar projetos determinísticos idênticos, aquecimentos iguais e ao menos três repetições intercaladas A/B para reduzir viés de ordem.
4. Comparar saída pixel a pixel, semântica persistida, redesenhos, consultas/interseções geométricas, mediana/p95/p99 e estimativas de memória.
5. Rejeitar ou manter desativada qualquer otimização que altere bordas sem uma decisão explícita de qualidade ou não apresente benefício repetível nos cenários densos.
6. Validar novamente abrir/salvar/trocar projeto, undo/redo, visibilidade/bloqueio de camadas e exportação PNG.

## Limitações e critérios para iniciar

- A otimização de fog já existente reduziu consultas de tiles de máscara fora do viewport, mas benchmarks anteriores não demonstraram melhora ampla para cenas densas com regiões/strokes; redraw counts nesses perfis permaneceram iguais.
- A cache tile de viewport para conteúdo vetorial simples ficou opt-in, pois custos de assinatura tornaram edições localizadas mais lentas em vários cenários. Terreno texturizado e apagamento parcial não foram migrados.
- Não há limite rígido de memória do processo; os diagnósticos cobrem estimativas e contadores controlados.
- O incidente histórico de Out of Memory continua sem reprodução com os arquivos originais.
- A suite atual não mede latência física nem sessões prolongadas reais.

A Etapa 7 só deve começar com a linha de base acima executada no navegador-alvo, os estados semânticos separados preservados e uma hipótese de otimização falsificável. Esta documentação não declara a Etapa 6 ou a Etapa 7 concluída.

## Etapa 6.5 — novo estado da superfície de terreno e PNG (21/10/2026)

A camada vetorial do terreno continua autoritativa e persistida; o renderer agora pode usar uma cache transitória de tiles derivados para terreno estático elegível. Ela tem tile de 512 unidades do mundo, orçamento estimado de 48 MiB, invalidação regional nas alterações registradas e fallback vetorial quando a ordem, escala ou interação não permite reutilizá-la. A exportação PNG continua independente dos tiles de viewport e agora rasteriza novamente em fator 1×–4×. Consulte [RENDERER-PERFORMANCE.md](./RENDERER-PERFORMANCE.md) para as condições do A/B e os resultados.

Para a Etapa 7:

1. Não usar o resultado de terreno sintético como prova de ganho na cena completa. Repetir com o mesmo mapa representativo/denso, incluir fog, lights, objetos e assets, alternar caminhos em três ou mais repetições e informar distribuição e limites.
2. Medir separadamente custo de reconstrução de tile, quadros quentes, pan/zoom, pintura, borracha, undo/redo e troca/reabertura de projetos. Verificar invalidação após alteração de objeto/layer/asset e reconstrução depois de limpar cache ou reiniciar.
3. Comparar o PNG exportado depois de salvar/reabrir com saída no mesmo fator, incluindo mosaicos cruzados; testar recursos, transparência, iluminação e fog sem reutilizar estado de viewport.
4. Manter o teto de cache como estimativa, não como memória total. Fazer observação de ciclo de vida/heap/browser separada e não inferir consumo de GPU/decoder a partir dos bytes estimados do tile.

As medições disponíveis permanecem insuficientes para fechar o gargalo denso de névoa e para validar latência física de edição. A Etapa 6 continua aberta; a Etapa 7 deve conservar o renderer direto como controle e não ampliar elegibilidade da cache sem evidência de equivalência e benefício repetível.

## Correção pré-Etapa 7: luz pontual e estado do projeto (21/10/2026)

### Causa e contrato de estado

`createProject()` cria projetos com `lighting.enabled: false`. O Canvas recebe `project.lighting.enabled` como `includeLighting`; nesse estado, desenha os marcadores dos objetos de luz, mas não compõe seus gradientes dinâmicos. `buildDemo()` evitava o problema porque ativava explicitamente a iluminação e configurava o ambiente. A falha em mapa novo era, portanto, a falta de ativação do modo global na criação da primeira fonte, não a ausência de geometria, efeito ou dependência do mapa de demonstração.

A ferramenta agora ativa o modo global junto com a primeira fonte no mesmo snapshot de histórico. Projetos antigos/importados mantêm o estado global que possuíam; se contiverem luz ativa com modo global desligado, a UI mostra a causa e oferece uma ação explícita para ativar. A migração completa defaults ausentes (`ambient`, parâmetros dia/noite, alcance, intensidade, cor e flags) sem transformar `enabled: false` em verdadeiro. A camada de iluminação oculta ou com opacidade zero e a intensidade zero têm diagnósticos próprios.

### Dependências, semântica e invalidação mantidas

- **Fonte → efeito:** o estado de ativação global e `light.enabled` determinam se os gradientes são compostos. Cor, alcance, intensidade, posição e câmera afetam a aparência; atualizar propriedades renderiza novamente a cena.
- **Fonte → oclusão:** a consulta utiliza bloqueadores do canal `light` (`blocksLight`/passagens), separados dos bloqueadores do canal `vision`. Paredes, portas e janelas conservam seus comportamentos; a correção não remove oclusão.
- **Iluminação vs. névoa:** a luz não altera exploração, visibilidade automática, pinceladas manuais ou visibilidade de tokens. Fog continua usando canal `vision`, estado RLE/vetorial próprio e camadas independentes.
- **Cache:** os polígonos de visibilidade dependem da fonte, alcance, canal e conjunto de bloqueadores. A cache de oclusão usa assinatura geométrica por projeto/canal e é limitada; `clearRendererCache()` é chamado em abertura, criação, importação, demo e retorno ao gerenciador. A correção não aumenta limites de cache.
- **Cena-base:** a composição dinâmica ocorre durante a renderização normal da cena; não foi introduzida segunda renderização nem rasterização persistente. A matriz Stage 5.5 mediu novamente a cena completa, mas não detectou melhoria da névoa densa.
- **Ciclo de vida:** o reset do editor limpa seleção/histórico/cache e a assinatura automática de fog. O timer de autosave captura ID e geração e valida ambos antes/depois de persistir. Não foi encontrado caminho de timer que grave sobre o projeto subsequente.

### Evidências e benchmark

Reprodução e validação concluídas nesta correção:

1. Mapa em branco criado na UI: o modo iniciou desligado; ao inserir a primeira luz, ativou e o Canvas mostrou gradiente visível.
2. Outro projeto criado após uso de luz em demonstração: a nova primeira luz ativou o modo; desfazer/refazer reverteu/restaurou fonte e modo juntos.
3. Projeto salvo e reaberto: `enabled`, fonte, gradiente e cores amostradas permaneceram consistentes.
4. Importação JSON com fonte ativa e modo global desligado: diagnóstico e botão apareceram; ativação produziu o efeito.
5. Mapa de demonstração: duas fontes foram comparadas com modo ligado/desligado e o efeito de composição foi confirmado por diferença de pixels.
6. Testes automatizados incluem default/migração legada, cor, alcance, intensidade, câmera, parede, portas/janelas, dia/noite e exportação PNG com luz/sombra.

Suíte completa atual: **74/74 testes passaram**. A comparação de PNG por mosaicos com a referência Canvas admite no máximo um nível de diferença por canal por arredondamento de gradiente; dimensões, sombras, grade e continuidade em fronteiras são verificadas. Os limites configuráveis 128/2.048 px são aceitos e 127/2.049 px são recusados.

Benchmark Stage 5.5 (três repetições, cinco aquecimentos + 20 quadros, viewport 960 × 640, mundo 2.400 × 1.800, zoom 0,55):

| Perfil | Antes: mediana/p95/p99 (ms) | Depois: mediana/p95/p99 (ms) |
|---|---:|---:|
| Representativo: 100 assets, 24 luzes, 180 paredes, fog 28/8/12 | 12,9 / 16,2 / 19,3 | 12,8 / 16,2 / 26,9 |
| Denso: 250 assets, 48 luzes, 260 paredes, fog 80/24/40 | 40,5 / 48,6 / 52,6 | 40,7 / 47,8 / 52,3 |

O benchmark é submissão síncrona Canvas sob pan simulado; a correção é de integração e não deve mudar esses custos. O perfil denso continua acima do orçamento de 16,7 ms e a dispersão de p99 no representativo impede reivindicar ganho. O resultado é evidência de ausência de alteração mensurável no renderer, não aprovação de desempenho.

### Limitações e gate

- Nenhuma dimensão extrema foi alocada: 100.000 px por lado é limite lógico, não promessa de exportabilidade. A exportação por mosaicos evita canvas integral, mas o PNG final ainda exige Blob; `CompressionStream` ausente e falhas de composição são erros explícitos. Não há cancelamento ou escrita direta em arquivo por streaming.
- Não foi reproduzido OOM; cache estimado não equivale a memória total. Não foi repetida sessão prolongada real de troca de projetos/assets.
- Junções geométricas complexas, espessura aproximada, silhueta alfa amostrada/fallback retangular, sombras sem altura e grade de fog de 8 px continuam limitações documentadas.
- A correção remove o defeito P0 de luz em mapa novo. A Etapa 6 permanece incompleta por custo denso de fog e cobertura prolongada pendente.

A Etapa 7 pode avançar somente como experimento controlado Canvas 2D: instrumentar etapas de iluminação/fog, estabelecer linha de base em dispositivo/browser alvo, variar uma causa por vez e comparar saída visual, semântica, invalidadores e mediana/p95/p99. Nenhuma reescrita ampla nem mudança de resolução/cache deve ser tratada como aprovada por esta correção.

## Auditoria do estado atual do código (28/10/2026)

Esta auditoria substitui as afirmações de estado atual acima quando houver divergência. O workspace não contém metadados Git; a revisão é identificada pela data e pelos comandos/execuções observados, não por commit.

| Tópico | Classificação após conferência do código e da suíte |
|---|---|
| Névoa, exploração, máscaras e canal `vision` | **Desatualizados/legados.** Não existem controles nem renderização ativa de fog ou bloqueadores de visão. A migração v1 e a validação removem os campos/objetos legados, incluindo `blocksVision`; não restaurar esse subsistema. |
| Bloqueio de luz | **Confirmado.** `blocksLight` e `lightPasses` participam da assinatura geométrica de oclusão; paredes/portas/janelas mantêm seus padrões e exceções. Imagens (tokens), polígonos, linhas, desenhos e terreno suportam a opção. Objetos em camadas ocultas não contribuem para bloqueadores nem aberturas. |
| Cache e invalidação | **Parcialmente confirmado e com limites.** A cache de segmentos/visibilidade depende da assinatura da geometria de luz, incluindo `blocksLight`, e é transitória/limitada; o renderizador reutiliza segmentos dentro da chamada atual. O cache regional da viewport continua opt-in e a exportação PNG renderiza o documento por bandas/mosaicos sem reutilizar tiles da viewport. Estimativas de memória não são limites do processo. |
| Persistência, histórico e projetos | **Confirmado na cobertura exercitada, não exaustivo.** O histórico usa snapshots e a operação em lote integra uma única alteração; IndexedDB foi fechado/reaberto no teste integrado. O autosave e a limpeza de caches/projeto foram examinados no código. Quota cheia, sessão prolongada e troca concorrente de projeto sob I/O real não foram simuladas nesta auditoria. |
| Exportação PNG | **Confirmada nos caminhos testados, parcial nos limites extremos.** A exportação depende do documento, bandas/mosaicos com sobreposição, dimensão/resolução escolhida e limites de memória estimada; os testes cobrem pixels, iluminação, PNG e cancelamento. Limites lógicos extremos e falhas forçadas de codificação/Blob não foram alocados/injetados. |
| Contagens de testes | **Divergentes por revisão, não intercambiáveis.** 74/74, 95/95, 102/102 e 105/105 são execuções anteriores de diferentes suites. Na execução atual de 28/10/2026, `/tests.html` concluiu 106/106 e `tools/scripts/check-js.cmd` passou. A tentativa anterior que parou após quatro bandas foi causada pela pausa em `requestAnimationFrame` numa página oculta; essa espera foi corrigida com yield por timer quando o documento está oculto. |
| Métricas do renderer | **Históricas ou não comparáveis.** As medições com fog descrevem versões que tinham fog; os perfis atuais sem fog não provam uma melhoria de desempenho da edição em lote. Não foi realizado A/B pareado da seleção em lote, nem foram medidos p95/p99 ou reconstruções sob uma interação representativa. |

Nenhum documento ou teste autoriza concluir a Etapa 6 ou a Etapa 7. A Etapa 6 permanece aberta pelos critérios de validação prolongada e desempenho já listados; a execução da funcionalidade de bloqueio em lote não inicia nem aprova a próxima ferramenta da Etapa 7.

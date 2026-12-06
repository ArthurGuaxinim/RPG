# Avaliação técnica de oportunidades WebGL

## Decisão executiva

Não migrar sistemas de produção nesta etapa. O Canvas 2D permanece o renderer de referência e de produção; PixiJS/WebGL 2 permanece experimental e opt-in. A comparação local encontrou oportunidades em sprites e algumas cenas com materiais importados, mas a equivalência visual do material texturizado continua insuficiente e uma cena grande de polígonos regrediu. O custo de portar os efeitos ausentes e de manter um segundo caminho não está justificado por essa evidência.

## Método e ambiente

O benchmark `/renderer-equivalence.html` usa a mesma fixture, câmera e viewport para ambos os backends. Foram coletadas 5 renderizações de aquecimento e 30 amostras por backend em cada cenário, no viewport de 640 × 400 px. Ambiente: Windows x64, VS Code integrado Chromium 150.0.7871.250 / Electron 43.8.3. As medidas de `performance.now()` representam submissão síncrona ao renderer, não conclusão da GPU, FPS físico ou latência percebida.

| Cenário | Objetos / camadas / assets | Canvas mediana / p95 (ms) | Pixi mediana / p95 (ms) |
|---|---:|---:|---:|
| Mapa pequeno | 1 polígono / 1 / 1 | 0,0 / 0,1 | 0,1 / 0,2 |
| Mapa médio | 64 polígonos / 4 / 1 | 1,4 / 1,7 | 0,4 / 1,1 |
| Mapa grande | 400 polígonos / 1 / 1 | 1,5 / 1,8 | 2,0 / 2,8 |
| Texturas múltiplas | 128 polígonos / 1 / 8 | 0,8 / 0,9 | 0,5 / 0,6 |
| Geometria complexa | 24 polígonos × 64 vértices / 1 / 1 | 0,9 / 1,0 | 0,5 / 1,2 |
| Sprites densos | 128 sprites / 1 / 8 | 1,1 / 1,9 | 0,4 / 0,4 |

Pixi teve mediana inferior em quatro cenários e p95 inferior em três; o teste não é uma medição de draw calls nem compara GPU concluída. A cena de 400 polígonos foi pior no Pixi (mediana 2,0 ms e p95 2,8 ms contra 1,5/1,8 ms no Canvas). O diagnóstico reportou 16.384 bytes estimados para um asset de textura, 131.072 para o cenário com oito texturas e 49.152 para os assets ativos no cenário de sprites. Esses valores são estimativas dimensionais RGBA, não leitura de memória dedicada/total da GPU.

### Fidelidade visual

Na fixture de comparação atual, 106.702 dos 256.000 pixels do quadro diferiram (41,68%; delta máximo de canal 255). Dentro da máscara do polígono texturizado, 100.480 de 101.965 pixels diferiram (98,544%; delta máximo 180). Não foi definida uma tolerância que transforme esses deltas em equivalência. A diferença é um bloqueio para promoção do piloto de textura.

## Avaliação dos candidatos

### A. Objetos, imagens e sprites

Pixi usa `Container`, `Sprite` e `Graphics`, conserva nós por ID e compartilha recursos de textura por asset. No código atual não há instanciamento explícito nem culling de viewport pela aplicação: o quadro percorre os objetos de camadas visíveis e os reinsere nos containers de camada. O batching interno do Pixi não foi isolado por contador de draw calls. A fixture de 128 sprites favoreceu Pixi (0,4/0,4 ms contra 1,1/1,9 ms), um sinal plausível para cenas dominadas por sprites, mas somente em uma cena sintética e com diferenças de composição ainda presentes. Antes de propor migração, medir culling, batches, carregamento/troca de texturas, pan contínuo e cenas reais.

### B. Terrenos, superfícies e texturas

Polígonos com texturas importadas são o piloto Pixi existente. Na fixture de 128 polígonos e oito assets, Pixi foi mais rápido (0,5/0,6 ms contra 0,8/0,9 ms), mas a comparação raster do material texturizado falhou amplamente. Terrenos rasterizados em tiles PNG, mistura procedural, caminhos/rios, prévias de pintura/apagamento e exportação continuam no Canvas 2D. Não foi medido um shader ou caminho GPU que preserve os pixels persistidos nem o contrato atual de exportação. Não há evidência para portar esses fluxos.

### C. Iluminação dinâmica e sombras

Pixi declara iluminação como não suportada. O cenário local teve apenas baseline Canvas 2D; 254.961 pixels mudaram contra a referência sem luz, portanto a fonte estava ativa, mas não existe comparação de backend. Preparação de bloqueadores, ray casting, construção de polígonos de visibilidade e sombras permanecem custos de CPU; WebGL não elimina esses cálculos. Não foi medido o custo isolado de composição em GPU nem uma máscara de luz equivalente. Manter esse sistema em Canvas até haver benchmark que separe CPU geométrica de composição e comparação de pixels.

### D. Pré-visualizações e ferramentas

Seleção, overlays, pincéis, carimbo, distribuição de objetos e previews não foram medidos isoladamente entre backends. Os cenários de objetos estáticos não reproduzem atualização de geometria, feedback de ponteiro, undo ou latência visual. Sem evidência de gargalo limitado à rasterização, não há candidato pronto para migração.

### E. Sistemas fora do escopo de portabilidade

Histórico/undo-redo, modelo/topologia, IndexedDB, biblioteca de assets e lógica de edição permanecem independentes do renderer. A exportação PNG continua usando Canvas 2D e tiles/bandas para preservar o contrato de resolução e qualidade; Pixi não será usado para exportar. Nenhum formato persistido ou fluxo offline foi alterado.

## Robustez, custos e recomendação

- Pixi exige WebGL 2, consulta `MAX_TEXTURE_SIZE`, libera texturas não referenciadas e sinaliza perda/restauração do contexto. A suíte automatizada exercita a detecção/recuperação de contexto quando a extensão está disponível; a restauração não foi repetida manualmente neste trabalho. O fallback de aplicação continua sendo Canvas 2D.
- A fixture informou `MAX_TEXTURE_SIZE` de 16.384 em registro anterior da etapa 7.3.0. Não foi executado teste com asset maior que o limite, GPU com pouca memória, dispositivo sem WebGL 2 ou navegador externo nesta avaliação.
- O bundle Pixi é local e não requer CDN ou dependência remota em runtime. A comparação foi feita em execução local; não houve teste de rede desconectada nesta rodada.
- A inicialização registrada anteriormente foi aproximadamente 42,7 ms numa fixture pequena; não foi remensurada no reteste de seis cenários. Tempo de upload de textura e memória GPU real não foram medidos.
- Custo de implementação de uma migração, latência física e FPS real não foram medidos. A diferença raster alta também implica trabalho adicional de equivalência e regressão por efeito.

**Recomendação:** manter o Canvas 2D em produção e Pixi opt-in. Um estudo futuro pode priorizar lote/culling de sprites, mas deve primeiro comparar cenas reais, draw calls, CPU, GPU com sincronização adequada, inicialização, troca de assets e fidelidade. Só abrir uma migração separada após resolver a diferença raster do piloto, medir memória em dispositivos representativos e demonstrar fallback em hardware sem WebGL. Este relatório não autoriza iniciar a Ferramenta 5 nem ampliar o conjunto de recursos Pixi.

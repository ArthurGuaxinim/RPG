# Etapa 7.3.0 — WebGL

## Status

**Fundação híbrida e piloto técnico implementados; etapa não aprovada para expansão.** O Canvas 2D permanece o renderizador padrão e a referência de produção. PixiJS/WebGL 2 permanece experimental e opt-in (`?renderer=pixi`). A comparação de pixels do piloto ainda revela uma diferença visual muito alta, e os benchmarks não mostram vantagem consistente. Corrigir essa equivalência e validar projetos reais são critérios pendentes antes de migrar outros componentes.

## Auditoria da arquitetura atual

- `renderer.js` é o renderizador Canvas 2D de referência. Ele compõe camadas, objetos, imagens, textos, terrenos, rios e caminhos, paredes, polígonos, iluminação, geometria de bloqueio e efeitos de editor. Há chamadas diretas a APIs de Canvas 2D, transformações, recortes, padrões e composição.
- `renderer-interface.js` define o contrato comum de frame, câmera e opções, além de validar e normalizar as entradas. `canvas-renderer.js` adapta o renderizador de referência sem alterar seu núcleo.
- `pixi-renderer.js` é uma integração experimental existente baseada no bundle local PixiJS 8.22.0. O bundle é carregado do projeto, sem serviço externo ou etapa de compilação em runtime.
- `app.js` mantém o documento e o estado de interação, seleciona o backend opt-in e volta ao Canvas 2D se a inicialização, o desenho ou o contexto Pixi falharem. Os callbacks de perda e restauração de contexto permitem reconstruir o backend sem alterar os dados do mapa.
- A câmera e a ordem de camadas são encaminhadas por frame ao backend. Geometrias e propriedades persistidas continuam no modelo do documento; buffers, texturas Pixi e caches são recursos temporários do renderizador.
- `texture-patterns.js` prepara uma imagem repetível em cache de CPU limitado. O Pixi mantém entradas GPU separadas por asset, verifica `MAX_TEXTURE_SIZE` e libera texturas não referenciadas e recursos no encerramento.
- A exportação continua usando `renderFullMap` em Canvas 2D, com sua estratégia existente de tiles/faixas. Não depende da resolução do viewport nem cria uma textura única para o mapa.

### Gargalos e potencial de migração

Canvas 2D é uma dependência ampla de `renderer.js`; trocar o contexto não transfere automaticamente máscaras, filtros, padrões, iluminação, rasterização tipográfica ou efeitos de parede. A preparação de padrões e parte das operações de composição permanecem na CPU. Camadas, câmera, assets e primitivas 2D são candidatas a migração progressiva, mas os materiais e efeitos que dependem do comportamento Canvas precisam de equivalência explícita.

| Grupo | Situação nesta etapa |
|---|---|
| Câmera, ordem de camadas, formas básicas e imagens | Pixi já tinha suporte parcial; continua limitado ao conjunto anunciado em `capabilities`. |
| Preenchimento de polígonos com asset importado | Primeiro piloto para repetição de textura, escala, rotação e deslocamento. |
| Terrenos, mistura de materiais, rios e caminhos | Permanecem em Canvas 2D; exigem geometria e semântica próprias, não só uma troca de textura. |
| Paredes, portas/janelas, oclusão, iluminação e sombras | Permanecem em Canvas 2D; seus cálculos e composição não foram migrados. |
| Texto, exportação e efeitos de editor | Permanecem em Canvas 2D. |

O documento não é acoplado ao backend. Projetos antigos continuam sendo carregados pelo modelo existente. A principal contingência arquitetural é a disponibilidade de WebGL 2; WebGL 1 não é habilitado como fallback do Pixi. O fallback de aplicação continua sendo Canvas 2D. A compatibilidade foi exercitada somente no Electron/Chromium local desta execução; outros navegadores e GPUs ainda precisam de validação.

## Decisões e implementação

1. **Evoluir o contrato e Pixi local, sem introduzir um segundo núcleo WebGL.** A interface compartilhada e o bundle já existentes cobrem o fluxo inicial e evitam dependências externas e infraestrutura duplicada.
2. **Exigir WebGL 2 e confirmar a inicialização real.** O backend verifica a versão do contexto e obtém `MAX_TEXTURE_SIZE`; suporte nominal a WebGL não é tratado como suficiente.
3. **Manter o Canvas 2D como padrão e fallback.** A opção Pixi permanece opt-in. Erros de inicialização/renderização e perda de contexto retornam a visualização ao Canvas; a restauração permite tentar reativar Pixi.
4. **Manter recursos gráficos reconstruíveis.** Assets persistidos não são alterados; a preparação repetível usa cache de CPU limitado, enquanto `Texture` Pixi e fontes GPU são descartadas pelo ciclo de vida do backend. Ainda não há orçamento global configurável para memória GPU; a estimativa exposta é dimensional e não substitui medição do driver.
5. **Limitar o piloto a polígonos com assets importados.** Não foram alterados os formatos de projeto, o histórico, a persistência nem a exportação Canvas.
6. **Separar a evidência de submissão do trabalho real da GPU.** O benchmark mede chamadas síncronas de `renderViewport`; não as apresenta como FPS físico ou como tempo de conclusão da GPU.

## Comparação de desempenho

Reteste local em `renderer-equivalence.html`, Windows x64 / VS Code Chromium 150.0.7871.250 / Electron 43.8.3, viewport de 640 × 400 px, 5 quadros de aquecimento e 30 amostras por backend. Valores em milissegundos; a comparação registra mediana/p95 do tempo síncrono de submissão:

| Cenário | Canvas mediana / p95 | Pixi mediana / p95 |
|---|---:|---:|
| Mapa pequeno, 1 polígono | 0,000 / 0,1 | 0,1 / 0,2 |
| Mapa médio, 64 polígonos em 4 camadas | 1,4 / 1,7 | 0,4 / 1,1 |
| Mapa grande, 400 polígonos | 1,5 / 1,8 | 2,0 / 2,8 |
| 128 polígonos e 8 texturas | 0,8 / 0,9 | 0,5 / 0,6 |
| Geometria complexa, 24 polígonos × 64 vértices | 0,9 / 1,0 | 0,5 / 1,2 |
| Sprites densos, 128 sprites e 8 assets | 1,1 / 1,9 | 0,4 / 0,4 |

Pixi teve mediana menor em quatro dos seis cenários e p95 menor em três. A regressão de 400 objetos persistiu (2,0/2,8 ms Pixi contra 1,5/1,8 ms Canvas). Estes são tempos de submissão síncrona, variáveis por execução; não são FPS físico nem conclusão de GPU. O valor 0,000 ms arredondado no cenário pequeno está abaixo da resolução observada do timer, não representa custo real nulo. `estimatedTextureBytes` permaneceu uma estimativa dimensional: 16.384 bytes no cenário de uma textura, 131.072 no cenário com oito texturas e 49.152 no caso de sprites; não mede memória real do driver.

O cenário de iluminação mediu somente Canvas 2D: 254.961 pixels mudaram em relação à cena sem luz. WebGL não é comparável porque iluminação/oclusão não foram portadas. A comparação de pixels final encontrou 106.702 pixels alterados dos 256.000 totais (41,68%); dentro da máscara do polígono texturizado, 100.480 de 101.965 pixels diferiram (98,544%). A diferença de rasterização continua alta e impede promoção do piloto.

## Consistência visual

A página apresenta as duas saídas e calcula deltas sem tolerância oculta. Na fixture atual, 41,68% dos pixels totais e 98,544% dos pixels dentro da máscara do polígono texturizado diferiram entre Canvas e Pixi. A diferença máxima foi de 255 níveis por canal no quadro completo e 180 na máscara. Isso não satisfaz equivalência raster nem comprova paridade do mapeamento. A diferença precisa ser investigada antes de tratar o piloto como pronto para uso amplo. A inspeção também não substitui testes de projetos reais, transparência de assets diversos e diferentes escalas.

## Testes e limites

- `check-js.cmd`: passou após as alterações.
- Registro histórico da etapa 7.3.0: **121/121 testes passaram**, incluindo regressões da integração Pixi, câmera, camada, material, perda/restauração do contexto e fallback conforme disponível no ambiente de teste. A suíte atual passou 139/139 em 01/11/2026; o registro atual está no plano da Etapa 7.
- Página de benchmark: os seis cenários completaram; o teste de sprites usa 128 imagens e oito assets. O reteste da fixture foi executado em 01/11/2026.
- Registro anterior confirmou WebGL 2, `MAX_TEXTURE_SIZE` de 16.384 pixels por lado e inicialização Pixi em aproximadamente 42 ms. Esses valores de inicialização/capacidade não foram remensurados no reteste de seis cenários.
- Não foram medidos FPS físico, memória real da GPU, outros navegadores/dispositivos, projetos de produção, estresse prolongado de recursos, recuperação em GPU com falha permanente, nem exportações PNG comparativas sob o backend Pixi. A exportação segue Canvas 2D e não é alegada como migração.

## Próximas etapas

1. Resolver a diferença de mapeamento visual do polígono e repetir a comparação por pixels e inspeção visual; não ampliar o conjunto de primitivas enquanto isso falhar.
2. Instrumentar o benchmark com cenários representativos de projeto real e repetições em mais de um ambiente; investigar a regressão em cenas com muitos objetos antes de usar WebGL como escolha padrão.
3. Validar efetivamente perda/restauração de contexto em diferentes navegadores/GPU e ciclo de vida de assets em sessões prolongadas.
4. Só então decidir se o piloto de textura está aprovado. A próxima migração deve ser proposta e aprovada separadamente; terrenos, água, paredes e iluminação continuam fora deste escopo.

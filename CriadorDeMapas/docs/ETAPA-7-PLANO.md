# Etapa 7 — Plano vigente de implementação e validação

Versão 1.0 · Escopo autorizado: uma ferramenta por incremento.

Este documento define os critérios ativos da Etapa 7. O [plano histórico de validação](./ETAPA-7-PLANO-DE-VALIDACAO.md) foi preservado como registro de decisões anteriores; requisitos de névoa de guerra presentes nele não são gates desta etapa. A autorização atual permite iniciar o trabalho incremental apesar de avaliações anteriores que não certificavam um gate geral.

## Base confirmada antes da implementação

- Aplicação local/offline, módulos JavaScript nativos e Canvas 2D como renderer de referência. PixiJS continua experimental e não é requisito.
- Persistência atual: IndexedDB; o arquivo portátil de projeto usa o modelo `formatVersion: 3`. Projetos antigos passam pelas migrações já existentes. Nenhuma ferramenta deve mudar o formato sem necessidade demonstrada e migração compatível.
- Objetos de imagem persistem dimensões, transformações, camada e `assetId`; o payload de cada imagem permanece na biblioteca de assets do projeto, referenciado pelas instâncias.
- Limites atuais: 15 MiB por arquivo importado, lados de asset até 8.192 px, 32 milhões de pixels e até 35 MiB de dados embutidos por asset; o conjunto de assets do projeto é limitado a 100 MiB. O modelo limita a 10.000 objetos e 100 camadas.
- O histórico mantém até 100 operações. Snapshots compartilham referências imutáveis dos payloads de assets; uma operação de ferramenta deve ser atômica e agrupada em uma única entrada de histórico.
- A exportação PNG do Canvas 2D renderiza em bandas/tiles com sobreposição para evitar emendas, sem depender da câmera e sem alocar um canvas integral do mapa. Preservar dimensões/resolução solicitadas e validar pixels exportados.
- Pendência cartográfica conhecida: rios e estradas que se sobrepõem ainda são compostos como objetos independentes; sua união visual não está implementada e não é parte da Ferramenta 1.
- Névoa de guerra não é funcionalidade ativa nem dependência de aceitação nesta etapa. O histórico que menciona essa funcionalidade permanece intacto.

## Regras arquiteturais e protocolo de avanço

Canvas 2D permanece o caminho de produção; a execução normal deve continuar local e offline, sem dependências remotas obrigatórias. Reutilizar camadas, histórico, armazenamento, biblioteca local de assets, renderer e exportação existentes. Cache transitório não é dado de projeto. Não fazer refatorações amplas por preocupações de memória, iluminação ou quota sem evidência diretamente relacionada à ferramenta ativa.

Concluir e registrar uma ferramenta antes de iniciar a próxima. Para cada incremento:

1. Reproduzir o comportamento em teste antes/depois da mudança e registrar o baseline observado.
2. Implementar apenas o escopo da ferramenta atual, incluindo os fluxos de UI, edição, histórico e persistência relevantes.
3. Adicionar testes unitários/regressivos e de integração para o comportamento novo e suas fronteiras.
4. Verificar sintaxe, executar `/tests.html`, validar salvar/reabrir, undo/redo e exportação quando aplicáveis.
5. Testar junto a ao menos um recurso existente dependente, sem regressão no comportamento anterior.
6. Executar benchmark reproduzível somente quando houver mudança de desempenho relevante; publicar apenas medições efetivamente obtidas.
7. Atualizar documentação com arquivos, comandos/resultados reais, compatibilidade e limitações.
8. Avançar somente se os critérios da ferramenta atual forem aprovados; caso contrário, registrar bloqueio e não iniciar a próxima.

## Ferramenta 1 — Pincel de distribuição de objetos

**Estado:** implementada; a execução completa da suíte que antes estava bloqueada por uma espera de `requestAnimationFrame` em página oculta foi concluída em 28/10/2026. A Etapa 7 continua aberta e a Ferramenta 2 não foi iniciada neste trabalho.

### Dependências, riscos e decisões de compatibilidade

- Reutilizar a ferramenta Carimbo, a biblioteca local, `assetId`, dimensões do asset, camada de imagens, renderer e exportador existentes.
- Preservar o modo tradicional de Carimbo: seleção de um token, um clique por instância e seu histórico existente.
- O pincel deve escolher uma camada de imagens visível, desbloqueada e compatível. Não inserir em camadas ocultas, bloqueadas ou incompatíveis.
- A posição e as variações devem derivar de uma semente explícita; referências de asset não devem duplicar nem decodificar novamente as imagens.
- A amostragem depende do trajeto percorrido e da cobertura do pincel, não da frequência dos eventos do mouse. Um limite controlado deve abortar antes de mutar o projeto e informar o usuário.
- Colisões devem usar índice espacial, não comparação quadrática de cada nova instância contra todos os objetos.
- Gesto concluído resulta em zero ou uma entrada lógica de histórico; cancelamento/falha não deixa estado parcial.
- O modelo v3 e projetos antigos permanecem compatíveis, pois as instâncias novas usam objetos `image` já suportados.

### Critérios objetivos de aceitação

- Mesma semente, trajeto e parâmetros produzem as mesmas posições, referências e transformações.
- Respeitar área percorrida, densidade, espaçamento mínimo, limites de escala/rotação/opacidade e probabilidade definida para cada asset, dentro da tolerância documentada nos testes.
- Distribuição nunca cria instâncias fora da camada visível, desbloqueada e compatível; limites por gesto e do modelo interrompem antes de qualquer mutação parcial.
- Um gesto pode ser desfeito/refeito em uma operação, salvo e reaberto com referências válidas, e renderizado no PNG com as mesmas instâncias visíveis.
- A biblioteca e o cache de imagens existentes são reutilizados; o modo tradicional do Carimbo não sofre alteração de comportamento.
- A ferramenta permanece executável em cenas com grande quantidade de objetos; registrar uma medição local reproduzível se a mudança exigir benchmark, sem inventar meta ou resultado.

### Matriz de testes requerida

- Unidade: RNG com seed, repetibilidade, amostragem de rota por distância (eventos esparsos/densos), área do pincel, espaçamento e índice espacial de colisão.
- Integração: múltiplos assets e probabilidades, ranges de escala/rotação/opacidade, camada errada/oculta/bloqueada, semente inválida, limite do gesto e limite de 10.000 objetos sem alteração parcial.
- Regressão: Carimbo tradicional, undo/redo agrupado, seleção/edição posterior, salvamento e reabertura IndexedDB, referências de asset e exportação PNG.
- Validar inserções dentro do mapa e próximas às bordas; objetos que ultrapassem os limites visuais permanecem naturalmente recortados pelos limites documentais do renderer.

## Ferramenta 2 — Mistura inteligente de terrenos

**Estado:** **aprovada após correções em 29/10/2026**. A revisão atual corrigiu validação de superfícies fora do loop de objetos, adicionou cobertura sintética dos limites e bloqueio explícito de exportação que ultrapassaria o teto de arquivo portátil. A avaliação artística em mais plataformas e a medição de memória total permanecem limitações moderadas documentadas; não impedem a aprovação técnica pelos critérios ativos.

### Auditoria e decisão arquitetural

- `terrain-surface.js` rasteriza pinceladas em tiles PNG de 512 × 512; `renderer.js` compõe as superfícies do documento tanto no viewport quanto na rasterização de exportação. `app.js` cria uma operação por gesto, integra-a ao histórico e chama o apagador raster. `history.js` compartilha referências imutáveis de tiles entre snapshots. `model.js` limita superfícies, tiles e dados PNG.
- Não havia máscaras de material persistidas: a rasterização antiga achatava todos os padrões em uma superfície por camada. Não foi possível recuperar a identidade de materiais de tiles já achatados. Esses tiles permanecem intactos e sem tag; a migração de versão não foi alterada.
- Novas operações registram `terrainMaterial` opcional na superfície. A identidade usa o tipo procedural selecionado pelo pincel (`grass`, `dirt`, `sand`, `stone`, `snow`; `procedural` quando sem tipo). Cada sequência visual de material ocupa sua superfície alfa PNG; repintar o material que já está no topo atualiza os tiles, enquanto alternar material cria uma superfície local posterior para preservar a ordem cronológica. O apagador raster remove alfa em todas as superfícies finais da camada.
- A mistura desenha o padrão/asset normal em uma máscara temporária e atenua seu alfa em uma faixa interna à borda, com ruído hash determinístico em coordenadas globais do mapa e seed da pincelada. Isso não depende dos quatro PNGs de noise, de rede, de cache transitório ou de mudança na exportação. A largura padrão é 32 px (2–120 px); a intensidade padrão é 0,8 (0–1). O modo padrão continua sendo pintura normal. O cursor exibe o limite da faixa de mistura.
- Configuração `toolSettings.terrainBlend` é opcional no formato v3 e recebe defaults na validação; não houve incremento de formato. Tiles só são substituídos após todas as rasterizações e validação dos limites. Falhas de leitura/codificação são explícitas e deixam o documento intacto. A borracha não grava tiles transparentes vazios e não gera ação quando os pixels do tile não mudam.
- A mistura não faz uma análise global de bordas sem gesto do usuário: para suavizar uma fronteira existente, o usuário passa a ferramenta sobre ela. Polígonos seguem vetoriais. Iluminação, paredes/aberturas, assets, caminhos e o sistema removido de visão/névoa não foram alterados.

### Desempenho antes/depois

Medições sintéticas locais no Chromium, 5 execuções por caso; mediana e p95 de tempo síncrono da operação (`p95` é o máximo de cinco amostras), sem incluir GPU, autosave ou latência de disco. O tamanho é `JSON.stringify(terrainSurfaces).length` (caracteres UTF-8 ASCII, aproximação do campo serializado), não consumo total de memória.

| Cenário | Antes (mediana/p95) | Depois (mediana/p95) | Tiles/resultante antes → depois | Dados JSON antes → depois |
|---|---:|---:|---:|---:|
| Primeira pincelada, um tile | 6,9 / 9,8 ms | 10,9 / 14,6 ms | 1 → 1 | 35.597 → 35.623 caracteres |
| Traço longo com bounds atravessando vários tiles | 55,4 / 62,0 ms | 24,8 / 35,8 ms | 9 → 3 | 154.793 → 97.669 caracteres |
| 20 repinturas pequenas e consecutivas (100 operações amostradas) | 18,5 / 23,2 ms | 17,4 / 35,0 ms | 2 → 2 | 67.410 → 67.436 caracteres |
| Mistura no mesmo traço longo | — | 44,3 / 76,2 ms | — → 3 | — → 117.797 caracteres |

O caso multítile mudou de 9 para 3 porque os bounds agora seguem os pontos reais do traço em vez da caixa retangular `x/y/w/h`, e tiles transparentes não são serializados ao apagar. Portanto, a comparação mede também uma redução correta de trabalho/dados; não é A/B de pixels equivalentes para as nove caixas antigas. A primeira pincelada de um tile acrescenta cerca de 4 ms na mediana. A sequência de repetição permaneceu próxima; o p95 de cinco lotes é variável. O caso de mistura (até 76,2 ms no p95 observado) não bloqueou os testes, mas operações muito maiores e hardware mais lento ainda podem atrasar um quadro. Não foi possível medir de modo confiável o heap total; os tamanhos serializados foram medidos.

#### Reteste após a validação final

Após restaurar a inspeção alfa dos tiles recém-rasterizados, foram feitas novas medições sintéticas no Chromium. São uma revalidação do estado final, não uma comparação A/B com a tabela anterior: o fixture e a granularidade da amostragem diferem. As operações medem o tempo síncrono de rasterização/PNG, sem GPU, autosave ou latência de disco. Para os casos de uma operação, p95 é o máximo de cinco amostras; para repintura, é o percentil nearest-rank da 95ª amostra entre 100 operações.

| Cenário | Fixture | Mediana / p95 | Tiles | Dados JSON |
|---|---|---:|---:|---:|
| Primeira pincelada | Projeto padrão 1400 × 1000; x=100, y=250, largura 200 | 7,2 / 8,0 ms | 1 | 16.219 caracteres |
| Traço longo | Projeto 1800 × 1000; x=440–1540, y=250 | 17,7 / 18,3 ms | 4 | 58.994 caracteres |
| Repintura consecutiva | 100 operações no mesmo tile após uma pincelada inicial; x=100, y=250, largura 30 | 6,0 / 8,0 ms por operação | 1 | 11.963 caracteres ao final |
| Mistura no traço longo | Mesmo fixture longo; largura 32 px, intensidade 0,8 | 39,9 / 65,7 ms | 4 | 77.578 caracteres |

O traço x=440–1540 cruza quatro colunas de tiles de 512 px (0–3); não se deve comparar seu total de tiles diretamente ao fixture de três tiles da tabela anterior. Os tamanhos JSON são o comprimento serializado do campo `terrainSurfaces`, não uso de memória ou tamanho comprimido em disco. O benchmark não mede pico de heap.

### Testes e evidências desta fase

- `/tests.html`: **114/114 aprovados**, inclusive após a validação final; inclui pincelada sem pixels que não persiste tile vazio, mistura de dois e três materiais, largura/intensidade e seed determinísticos, repintura/alternância com ordem visual correta, fronteira x=512, borda documental, apagamento de todos os materiais, no-op sem histórico, undo/redo com referências compartilhadas, tiles de leitura/codificação inválidas, recusa atômica no limite de 40.000 tiles, validação/reabertura v3, IndexedDB e exportação com comparação de pixels em 1×–4×. O teste IndexedDB também verifica falha de transação abortada e recursos embutidos já existentes.
- `tools/scripts/check-js.cmd`: aprovado.
- Verificação manual no navegador: duas pinceladas reais via UI, seleção do modo de mistura, largura 40/intensidade 0,9, salvamento no IndexedDB e leitura de superfícies `grass`/`dirt` separadas; os projetos descartáveis foram excluídos. O cursor e controles foram verificados, mas a avaliação artística comparativa entre navegadores não foi feita.
- Não foram adicionadas bibliotecas, downloads nem chamadas remotas.

### Limitações auditadas

- **Exportação/memória — importante, mitigada:** exportação continua reconstruindo o documento dos PNGs-fonte, sem depender de cache/zoom. A mistura passou pixel-check na viewport e exportação 1×–4×; não foi feita medição do pico de memória em mapas próximos ao teto operacional de 768 MiB.
- **Tiles/histórico — importante, guardada:** alternar repetidamente materiais cria superfícies cronológicas adicionais, necessárias para conservar a ordem sem achatar materiais. Repinturas consecutivas no topo atualizam os tiles existentes. Tetos originais de 10.000 superfícies, 40.000 tiles e 100 MiB continuam ativos; a operação ultrapassando a quantidade de tiles foi testada e é atômica. O limite de 100 MiB não foi exercitado com um payload real desse tamanho para não alocar ~100 MiB no teste do navegador.
- **Projetos v3 antigos — conhecida e aceitável:** superfícies antigas sem `terrainMaterial` continuam aparecendo e podem ser apagadas; como foram achatadas antes da fase, não é possível separar seus materiais retroativamente. A validação real do limite e o comportamento da mistura pós-reabertura foram testados em novas superfícies.
- **Noise patterns — conhecida e aceitável:** não se alteraram os quatro PNGs; mistura usa hash determinístico local, evitando depender deles e de aprovação artística prévia.
- **Iluminação, paredes/aberturas, névoa/visão, caminhos e assets — conhecidos e aceitáveis:** sem alteração de código desses subsistemas. A suíte regressiva continuou passando; não há razão nesta fase para alterar oclusão, topologia de paredes, biblioteca de assets ou exportação geral.

### Reavaliação e decisão formal — 29/10/2026

**Decisão: B. Etapa 7.2 aprovada após correções.** A autorização para iniciar a Etapa 7.3 é concedida somente a partir deste registro. A linha de base desta revisão, antes das alterações, foi `tools/scripts/check-js.cmd` aprovado e `/tests.html` concluído com **114/114 aprovados, zero falhas** no Chromium integrado. O teste não foi considerado concluído nos estados intermediários que mostravam apenas 71/71 ou 72/72 com uma etapa assíncrona ainda executando.

#### Defeito crítico encontrado e corrigido

- **Causa/evidência:** `validateProject` validava `terrainSurfaces` dentro do loop de `project.objects`. Antes da correção, um projeto sem objetos aceitava uma superfície contendo `data:image/png;base64,not-valid`; com um objeto, o mesmo PNG era rejeitado. Além disso, cada objeto repetia a decodificação do cabeçalho de todos os tiles, tornando o custo proporcional a objetos × tiles.
- **Correção:** a validação de superfícies foi movida para fora do loop de objetos. Os tetos de superfícies, tiles e caracteres foram centralizados em contadores e constantes compartilhados pelo modelo e pelo rasterizador. A validação agora executa uma vez, mesmo quando `objects` está vazio.
- **Regressão que comprova:** `/tests.html` inclui projeto vazio com PNG inválido e verifica rejeição, além de medir chamadas ao decodificador num projeto com quatro superfícies e três objetos; cada tile é examinado uma única vez. A linha de base desta revisão reproduziu a aceitação indevida e a execução pós-correção passou.

#### Limites de tamanho portátil e integridade

- Os testes de fronteira usam contadores sintéticos: o teto exato de 10.000 superfícies, 40.000 tiles, 100 MiB de dados raster e 100 MiB de arquivo é aceito; um valor acima é recusado. Não foi alocado um payload de 100 MiB.
- A inspeção encontrou que o limite de terreno é por payload raster, enquanto o arquivo portátil é limitado a 100 MiB e também inclui metadados. O exportador anteriormente poderia baixar um JSON que o próprio importador recusaria. Agora o exportador mede o `Blob.size`, bloqueia o download acima do teto de importação e mostra o erro; a importação usa a mesma constante. Os dados em memória/IndexedDB não são alterados por essa recusa. Exportação de projetos acima de 100 MiB continua sendo uma restrição moderada deliberada, não uma operação silenciosamente bem-sucedida.
- Rasterização, apagamento e rejeição de tiles além dos limites continuam atômicos. A falha por codificação/leitura e o limite de 40.000 tiles preservam as referências originais; o apagador não registra operação sem alteração.

#### Validação atual de persistência, histórico, exportação e regressões

- `/tests.html`: **115/115 aprovados**, zero reprovados e zero não executados; `tools/scripts/check-js.cmd`: aprovado. A suíte cobre mistura 2/3 materiais, parâmetros/seed, ordem na alternância, pintura normal, tiles vazios, apagamento, undo/redo, limite/codificação, PNGs persistidos, IndexedDB fechado/reaberto, migração v3/legada, ativos e exportação com comparação de pixels em 1×–4×. Os testes atuais não apresentaram erros de console nem `pageerror`.
- A integração de IndexedDB cria um projeto descartável com superfícies `grass`/`dirt`, grava, aborta uma transação separada, fecha e abre nova conexão, valida os materiais e exporta o projeto reaberto. Testes separados comparam mistura, viewport, histórico e PNGs. Projetos temporários do teste são apagados ao final.
- A exportação continua reconstruindo a partir dos PNGs do documento, sem cache de viewport, e as comparações atuais cobrem bordas de tile e escalas. Não foram observadas alterações em iluminação, bloqueios, assets, paredes, aberturas, caminhos ou a migração de dados removidos de visão/névoa; a suíte regressiva correspondente passou.
- Chromium 150.0.7871.250 / Electron 43.7.7 no Windows foi o ambiente efetivamente exercitado. Microsoft Edge está instalado, mas sua execução headless neste ambiente encerrou com código 0 sem produzir DOM/stdout; portanto, **não houve teste Edge concluído** nem aprovação visual multiplataforma. Não há evidência suficiente para alegar compatibilidade visual artística em outro navegador.

#### Medições desta revisão e risco de crescimento

As medições abaixo foram executadas após a correção, no Chromium integrado, com `performance.now()` em torno das operações de rasterização/PNG. Os primeiros três cenários usam cinco projetos novos (p95 é o máximo das cinco amostras); repintura usa 100 operações cronometradas (p95 nearest-rank). Não incluem exportação, GPU, autosave, latência de disco nem heap total.

| Cenário | Amostras (ms) | Mediana / p95 | Tiles | Dados serializados |
|---|---|---:|---:|---:|
| Primeira pincelada; mapa padrão 1400 × 1000, x=100, y=250, largura 200 | 10,1; 12,9; 9,1; 10,4; 8,8 | 10,1 / 12,9 ms | 1 | 16.219 caracteres |
| Traço x=440–1540, y=250; mapa 1800 × 1000 | 33,8; 31,6; 30,6; 32,8; 24,2 | 31,6 / 33,8 ms | 4 | 58.994 caracteres |
| Mistura no mesmo traço, largura 32 px e intensidade 0,8 | 63,9; 44,3; 52,5; 44,9; 68,4 | 52,5 / 68,4 ms | 4 | 77.578 caracteres |
| Repintura consecutiva no mesmo tile | 100 operações; mediana 7,3 ms e p95 13,3 ms | 7,3 / 13,3 ms por operação | 1 | 11.963 caracteres |

O caso alternado usou 100 pinceladas sucessivas alternando `grass`/`dirt` no mesmo tile e mediu 5,5 ms de mediana e 8,2 ms de p95 por operação (100 amostras; 581,4 ms no total). Criou 100 superfícies e 100 tiles, ocupando 1.197.551 caracteres em `JSON.stringify(terrainSurfaces)` (cerca de 1,14 MiB), com dois payloads PNG de conteúdo repetido. Isso confirma crescimento linear por gesto alternado, necessário para preservar a cronologia sem achatamento. Os tetos existentes continuam limitando o crescimento; não foi feito teste real de milhares de alternâncias nem medição do heap/pico total.

Os resultados anteriores de 7,2/8,0 ms (primeira pincelada), 17,7/18,3 ms (traço longo), 39,9/65,7 ms (mistura) e 6,0/8,0 ms (repintura) foram preservados como reteste anterior, não substituídos. A variação atual, sobretudo na mediana do traço misturado, é observada e registrada; os samples são sintéticos em uma só máquina e não estabelecem regressão universal. O p95 da mistura permaneceu próximo (68,4 vs. 65,7 ms). A operação de 100 alternâncias teve resposta síncrona por gesto abaixo de 9 ms neste ambiente; mapas grandes e hardware mais lento não foram medidos.

#### Classificação das limitações após correção

- **Crítica — corrigida:** validação de tiles omitida quando não havia objetos e repetida para cada objeto. Evidência e teste de regressão descritos acima.
- **Moderada — mitigada com recusa explícita:** a exportação de arquivo acima de 100 MiB não é permitida porque o importador respeita o mesmo teto. O projeto continua disponível no editor/IndexedDB e o erro é visível; o teste sintético comprova o limite sem alocação grande.
- **Moderada — crescimento previsível:** alternar materiais acumula superfícies/tile PNG e aumenta a serialização. O benchmark de 100 alternâncias quantifica o efeito; o sistema recusa operações que ultrapassem os tetos sem mutação parcial. Não foi introduzida compactação ou poda de histórico.
- **Moderada — não medida:** consumo total e pico de memória não puderam ser medidos com confiabilidade. Os bytes/caracteres de payload e limites são evidências parciais, não equivalentes a heap ou memória de processo.
- **Baixa/conhecida — multiplataforma artística:** a validação atual é Chromium no Windows; a execução headless do Edge não forneceu resultados e nenhum outro navegador foi testado. Os testes determinísticos de pixels e bandas são suficientes para a aprovação técnica do contrato Canvas atual, mas não alegam equivalência artística entre navegadores.
- **Baixa/conhecida — legado:** superfícies achatadas anteriores à identidade `terrainMaterial` continuam intactas, mas não recuperam material por pixel.
- **Baixa/conhecida — demais subsistemas:** noise patterns, iluminação/oclusão, paredes/aberturas, caminhos, assets e funcionalidades removidas não foram modificados. Não se reintroduziu `blocksVision`, visão ou névoa.

#### Atualização do limite de arquivo portátil

- O teto de `.atlas.json` mudou de 100 MiB para 320 MiB. O antigo teto bloqueava o arquivo agregado mesmo quando assets, dados raster de terreno e rasters de caminhos estavam, separadamente, dentro dos limites de 100 MiB já aceitos pelo modelo. O teto novo se baseia na soma desses três orçamentos independentes, com margem para metadados; não aumenta nenhum limite interno de payload.
- A exportação agora produz JSON compacto em partes, conta os bytes UTF-8 emitidos e interrompe a serialização ao ultrapassar 320 MiB, evitando a string monolítica formatada que era criada antes da verificação. A importação verifica `File.size` antes da leitura, mas ainda precisa do texto e do objeto parseado; não foi medido o pico de memória.
- A validação mantém a cópia profunda como padrão. A abertura via IndexedDB e a importação de arquivo usam a opção sem clone porque os respectivos objetos são recém-carregados/parseados e pertencem exclusivamente à operação; isso evita uma cópia integral redundante sem alterar o formato persistido.
- Uma regressão sintética exporta, importa e valida um JSON de mais de 100 MiB, verificando versão, IDs, nome, camadas, contagem de objetos/assets e payload de ponta a ponta. Outra compara a serialização compacta byte a byte com `JSON.stringify` para escapes, valores JSON especiais e Unicode. Esses testes não representam um mapa real, não validam o limite máximo de 320 MiB nem medem memória do processo.
- A alteração resolve o teto artificial de arquivo para projetos válidos acima de 100 MiB e abaixo de 320 MiB; ela não permite exceder os limites existentes de 100 MiB por categoria nem comprova que o projeto do usuário está abaixo desses limites. É necessário importar/abrir o arquivo real e registrar o erro/tamanho para confirmar o bloqueio específico. Não houve mudança na exportação PNG, persistência ou renderizador.
- Validação desta implementação: `tools/scripts/check-js.cmd` aprovado; `/tests.html` **158/158 aprovados**, sem falhas ou testes não executados. O teste de PNG existente passou como parte da suíte; isso não substitui a validação do mapa real.

## Ferramenta 3 — Prefabs e modelos reutilizáveis

**Estado:** implementada e aprovada após auditoria e correções desta revisão. A execução atual inclui uma regressão para topologia em Prefabs; a Ferramenta 4 foi iniciada separadamente sem alterar o escopo do Prefab nem o formato do projeto.

#### Auditoria arquitetural e decisão

- Antes da implementação, o IndexedDB estava na versão 1, com stores separados para `projects` e `assets`; a biblioteca de imagens já usa `assetId` estável e os objetos do projeto referenciam o asset sem duplicá-lo por instância. `DocumentHistory` registra mudanças no documento, não mudanças na biblioteca compartilhada.
- A implementação incrementa somente a versão do IndexedDB para 2 e cria o store independente `prefabs`; os stores existentes são preservados. O formato de projeto continua em `formatVersion: 3`, sem migração de projeto.
- O registro versionado `formatVersion: 1` conserva nome, categoria, dimensões, camada de origem, objetos com posição relativa e pares `assetId`/nome. Não armazena payloads de assets. A recuperação de referência ausente exige que o usuário escolha um asset presente no projeto antes de habilitar a inserção.
- A inserção aplica escala uniforme, rotação, espelhamento horizontal e posicionamento pelo cursor. Usa camadas visíveis/desbloqueadas compatíveis por tipo, prefere nome igual e distribui camadas de origem por ordem quando há destinos correspondentes. A posição é validada antes da mutação; a confirmação revalida o projeto e produz uma única operação de histórico. Cada repetição gera IDs novos.
- O espelhamento de imagens é um atributo opcional e compatível do objeto, preservado pelo modelo v3 e renderizado no Canvas 2D, no PNG e no backend PixiJS experimental. Texto espelhado é renderizado no Canvas 2D; o próprio Pixi continua declarando texto como não suportado.
- A prévia da biblioteca usa o renderer Canvas 2D e identifica quantidade/categoria; filtros de busca abrangem nome e categoria. Durante o posicionamento, `Esc` cancela, `R`/`Shift+R` giram, `M` espelha e `[`/`]` ajustam a escala. Troca de projeto, ferramenta, undo ou redo descarta a prévia sem alterar o documento.

#### Evidências e validação

- Baseline imediatamente antes do incremento: `tools/scripts/check-js.cmd` aprovado e `/tests.html` **115/115** na validação corrigida da Etapa 7.2. Esse resultado permanece registrado na decisão acima; não foi substituído por resultados da etapa seguinte.
- Após a implementação: `tools/scripts/check-js.cmd` aprovado e `/tests.html` **117/117**, zero falhas. A cobertura nova verifica modelo/versão, preservação do original, inserções repetidas com IDs distintos, rotação, espelhamento, escala, referências a imagem/textura, substituição obrigatória de asset ausente, undo/redo, store IndexedDB v2, reabertura em nova conexão e PNG com pixels espelhados. O teste Pixi existente foi estendido para validar o sinal de espelhamento do sprite.
- A primeira repetição da suíte em aba oculta parou em `106/106` durante a integração de terrenos; `document.visibilityState` era `hidden`. A execução foi retomada em uma página visível, sem alterar ou desativar testes, e concluiu `117/117`. Esse estado intermediário não foi contado como aprovação.
- Validação manual da UI em uma página nova: abriu o projeto salvo, localizou o prefab persistido, exibiu a prévia, posicionou uma cópia e confirmou undo/redo; não houve `pageerror`. Após recarregar a aplicação, não houve erros de console nem `pageerror`. O projeto e o prefab descartáveis usados nessa verificação foram removidos do IndexedDB.

#### Limitações residuais

- A persistência foi comprovada após fechar e reabrir uma conexão IndexedDB e ao carregar o prefab em uma nova página; não foi medida migração em um navegador externo nem quota cheia.
- A resolução de asset ausente foi testada no helper de inserção com dados sintéticos; a sequência visual de substituição na UI foi inspecionada pela implementação, mas não recebeu um teste automatizado de DOM.
- Os testes e a inspeção visual ocorreram no Chromium integrado em Windows. O PixiJS é experimental e não suporta texto; a exportação PNG permanece no renderer Canvas 2D de referência.
- Prefabs com muitos objetos continuam sujeitos à quota do IndexedDB. Falhas de transação são propagadas, e não há compactação ou remoção automática de registros.
- A auditoria posterior encontrou duas falhas no espelhamento de geometria vetorial e no reaproveitamento de `pathRaster` em coordenadas globais; ambas foram corrigidas e cobertas por regressões. `pathRaster` é omitido do modelo e as instâncias de parede recebem IDs topológicos novos. Conexões internas selecionadas são remapeadas ao inserir Prefabs, sem compartilhar IDs com a origem.
- A execução de 01/11/2026 passou **131/131** (88 síncronos, 43 assíncronos), zero falhas, sem casos `skip`/pendentes; `tools/scripts/check-js.cmd` também passou. A contagem 117/117 acima é o resultado histórico do incremento em 29/10/2026, não a contagem atual.

## Ferramenta 4 — Paredes inteligentes com conexões reais

**Estado:** incrementos 1–3 aprovados no escopo verificado em 07/11/2026, com limitações de junção transparentes e materiais distintos aceitas explicitamente abaixo. A aprovação não significa continuidade visual universal; a Ferramenta 4 não altera os incrementos 1 e 2 nem o modelo v3.

- Incremento 1 preservado: paredes novas, duplicadas ou inseridas como Prefab recebem IDs únicos de nós e segmentos; a validação do modelo checa versão, cardinalidade, unicidade, posições compartilhadas e referências de portas/janelas; Prefabs remapeiam relações internas. Paredes legadas continuam sem topologia até ação explícita.
- Incremento 2: o painel da parede integra ações para conectar, desconectar e ajustar extremidades. A conexão explícita usa distância máxima de 14 px do mapa, só aceita paredes distintas com extremidades abertas compatíveis e recusa conexões repetidas, ciclos e posições fora da tolerância. O grupo do nó é alinhado atomicamente e passa a compartilhar o mesmo ID. A prévia identifica extremidades e sinaliza aceitação/recusa; `Esc` cancela sem mutação.
- Ajustar um nó compartilhado move todas as paredes que o referenciam e atualiza portas/janelas vinculadas aos segmentos afetados. Mover uma parede inteira move o componente conectado e as aberturas vinculadas. Rotação e redimensionamento do grupo conectado ficam desativados para impedir relações incoerentes. Falhas durante o arraste restauram o snapshot anterior.
- Portas/janelas podem ser vinculadas explicitamente a segmentos e desvinculadas; largura/estado/espessura e propriedades de passagem de luz são preservados. O fluxo geométrico antigo permanece para aberturas não vinculadas. Exclusão limpa referências de segmentos removidos sem excluir aberturas automaticamente.
- Compatibilidade: `formatVersion: 3` inalterado; não há migração automática de paredes antigas. Undo/redo usa snapshots do documento e restaura relações e geometria. Prefabs preservam conexões internas com IDs remapeados, sem compartilhar IDs com a origem.
- Baseline antes do incremento 2: `/tests.html` **131/131** (88 síncronos, 43 assíncronos). Resultado depois: **135/135** (91 síncronos, 44 assíncronos), sem falhas; `tools/scripts/check-js.cmd` passou. Os testes novos cobrem tolerância abaixo/no/acima do limite, rejeição de ciclos/IDs/parede fechada, rollback de parede legada, posição de nós e aberturas, limpeza/desvinculação, histórico, JSON e PNG 2× com a junção na fronteira de tile.
- Teste manual no Chromium: criação de duas paredes, conexão e desconexão pela interface, cancelamento de arraste com `Esc`, undo/redo da conexão e salvamento/reabertura pelo IndexedDB; após reabrir, a parede selecionada ainda indicava o grupo conectado. Também foram criadas uma porta e uma janela sobre a parede, ambas encaixadas e mostradas como vinculadas no painel. O teste automatizado verifica o reposicionamento das aberturas ao mover um nó; esse movimento não foi validado manualmente com a interface. O teste de PNG da suíte verifica a junção conectada na borda do tile. Não foi feita comparação visual integral de oclusão nem medição de latência em mapas grandes.
- Decisão: **incremento 2 aprovado** pelos critérios de conexão/edição, atomicidade, compatibilidade, cobertura automatizada e validação manual executada. Não declarar a Ferramenta 4 concluída.
- Incremento 3 — arquitetura implementada: `wallJunctionGeometry` gera um casco convexo a partir das meias-espessuras dos ramos topológicos; o renderer desenha o patch uma vez, depois da última parede incidente. A geometria é somente visual: `blocksLight` continua usando os segmentos de cada objeto. Paredes legadas sem topologia não entram no índice de junções.
- Incremento 3 — oclusão incremental: assinaturas por objeto e por abertura reutilizam segmentos inalterados. Mudanças locais recalculam somente bloqueadores alterados e paredes afetadas por uma abertura; limites dos segmentos alterados marcam como sujas apenas as geometrias de luz que os interceptam. O cache por projeto é limitado a oito projetos; reconstrução completa continua disponível quando não há cache. Nenhuma alteração foi feita no formato v3, na persistência, no histórico, no bloqueio de luz ou no backend de produção.
- Incremento 3 — testes: o renderer verifica junções L, T e cruzamento com espessuras diferentes, pixels no nó e ausência de novos patches após desconectar. A comparação incremental/completa usa chaves geométricas exatas para segmentos e comparação exata de todos os bytes RGBA na fixture iluminada (delta permitido: zero, pois ambos os caminhos usam o mesmo Canvas 2D determinístico). Regressões cobrem movimento de parede, abertura vinculada, conexão, desconexão, exclusão e paredes legadas; o teste PNG conectado continua verificando o limite de mosaico.
- Baseline de início do incremento 3: `/tests.html` **135/135** (91 síncronos, 44 assíncronos), sem falhas, skips ou pendências; `tools/scripts/check-js.cmd` passou. Após a implementação e ampliação do teste do renderer para L/T/cruzamento: **139/139** (94 síncronos, 45 assíncronos), sem falhas, skips ou pendências; verificação de sintaxe aprovada.
- Validação manual efetivamente realizada no Chromium: conexão/desconexão de duas paredes pela interface; inspeção de uma junção L de mesma espessura; uma fonte de luz próxima; undo/redo; salvamento/reabertura do projeto conectado no IndexedDB. A interface informou exportação PNG em 2×, 1.600 × 1.200 px, com mosaicos de 128 px; a suíte também decodifica PNG e verifica a parede conectada na fronteira de tile. O harness não capturou o arquivo baixado para uma segunda inspeção independente. Os projetos manuais temporários foram removidos.
- Validação manual pendente: não foram inspecionadas visualmente junções T e cruzamento, espessuras diferentes, portas/janelas em junções, movimento de nó compartilhado, iluminação em cada tipo de junção ou exportação PNG dos três cenários. Esses casos têm cobertura automatizada parcial, mas isso não substitui a matriz manual pedida.
- Benchmark reproduzível: `/wall-topology-benchmark.html`, Chromium 150 / Electron 43.8.3, Windows x64, viewport 960 × 640, zoom 0,6; 3 aquecimentos, 10 quadros medidos e 20 amostras para atualização. Foram medidos 50/200/600 paredes, 5/20/60 aberturas, 6/25/75 outros bloqueadores e 4 luzes. Tempos são `performance.now()` síncronos, não latência física nem conclusão da GPU. Os resultados completos e a metodologia estão em [RENDERER-PERFORMANCE.md](./RENDERER-PERFORMANCE.md).
- Auditoria separada de renderer (01/11/2026): foi corrigida a cobertura antialiasada em diagonais internas da malha texturizada e adicionada regressão pixel-level; isso não completa a matriz manual de junções e **não altera** o bloqueio formal do incremento 3. A análise de desempenho encontrou custo de readback de ruído; o cache exato reduz rerenderizações estáticas, mas câmera/prévias continuam acima da meta. O gerador de ruído não mudou porque os PNGs históricos não estavam disponíveis. Evidências em [RENDERER-AUDIT-2026-11.md](./RENDERER-AUDIT-2026-11.md).
- Limitação visual aceita: paredes/camadas incidentes com opacidade diferente de 1 não recebem patch, para preservar a composição alfa das paredes individuais; o encontro pode mostrar acúmulo/escurecimento. Para materiais distintos, o patch também é omitido; assim o renderer não pinta o nó com o material arbitrário da última parede, mas a sobreposição de materiais individuais continua visível. O comportamento é deliberado: patch opaco mudaria alfa; patch com material único falsearia a combinação dos materiais. Paredes opacas com material compatível continuam recebendo patch.

### Fechamento do incremento 3 e retomada da Ferramenta 5 — 07/11/2026

- Alteração localizada: `renderer.js` só desenha patch quando todas as paredes incidentes compartilham os mesmos campos visuais de material/cor (asset, pattern, cor, escala, rotação e offsets). Não mudou ordem de desenho, opacidade, geometria, iluminação, cache ou dados persistidos.
- Matriz finita executada: L/T/cruzamento; espessuras iguais e diferentes; material/cor distintos; opacidade de objeto/camada; portas e janelas vinculadas próximas ao nó; fonte de luz; nó compartilhado; exportação PNG por bandas. A regressão compara os pixels conectados/desconectados para estilos mistos e transparência e decodifica PNG 2× para verificar equivalência; os testes existentes cobrem movimento de nó, Undo/Redo, JSON v3, aberturas, oclusão e fronteira de mosaico.
- Smoke visual no Chromium: fixture descartável mostrou L/T/cruzamento opacos com espessuras distintas, encontros mistos e transparentes, e T com aberturas/luz. A exportação rasterizada da fixture com luz/aberturas retornou PNG 2× de 480 × 320 px. É evidência sintética, não validação de um mapa real. A UI de edição/conexão e persistência já havia sido verificada no smoke documentado dos incrementos anteriores; nenhum gesto ou estado de projeto foi alterado por esta correção.
- Validação automatizada após a correção: `tools/scripts/check-js.cmd` aprovado; `/tests.html` concluiu **164/164**, sem falhas ou testes pendentes. Não houve benchmark: a mudança é visual e não reivindica ganho de desempenho. Canvas 2D permanece o renderer de produção.
- Decisão formal: incremento 3 e Ferramenta 4 **aprovados com as limitações visuais acima**. Não se declara pixel-perfect universal. A aprovação desbloqueia a Ferramenta 5.

## Ferramenta 5 — Exportação para VTT e impressão

**Estado:** implementação local concluída em 08/11/2026 para PNG, prévia e pacote neutro. Exportação estrutural VTT e transferência para a aplicação futura não foram iniciadas nem prometidas.

- Perfis rápidos Digital (1×), Detalhe (2×) e Impressão (4×), escala personalizada, tamanho de mosaico ajustável e opção de incluir/omitir grade. A prévia de impressão usa o mesmo PNG por bandas e deixa formato físico/ajuste ao diálogo de impressão do navegador; o projeto não possui metadado de DPI/escala física, então o 4× não promete tamanho de impressão específico.
- O PNG é validado no envelope (assinatura, IHDR/CRC/dimensões, presença do primeiro IDAT e IEND/CRC) antes do download/prévia. Essa inspeção lê apenas os limites do Blob; não decodifica a imagem inteira nem substitui testes de pixels. O renderer existente continua usando mosaicos/bandas, sem canvas integral.
- Pacote `.atlas-map.zip` com `manifest.json` e `map.png`, versão de contrato independente do projeto v3, dimensões de origem/saída, escala, coordenadas top-left, grade e avisos de rasterização. O ZIP usa CRC32 por entrada calculado em fluxo e não inclui nome/ID interno do projeto, assets separados, estruturas editáveis, dados de conta ou credenciais. O contrato não é um formato VTT e não é aceito pelo importador de projetos editáveis.
- Destinos locais: PNG convencional e pacote; prévia/impressão usa PNG. O módulo `local-export-destinations.js` não depende de login/rede e recusa identificadores de destino desconhecidos. Nenhum destino online fictício foi adicionado.
- Defeito reproduzido e corrigido: popup bloqueado após exportação anterior deixava o progresso visual em 100%; o fluxo agora reinicia em 0 antes dos bloqueios de preflight/pop-up. O smoke também identificou o título da prévia removido ao reconstruir `<head>`; o título agora é aplicado depois da substituição dos elementos.
- Verificação em 08/11/2026: `tools/scripts/check-js.cmd` passou; `/tests.html` concluiu **166/166**, sem falhas/pendências. Regressões cobrem ZIP central/local headers, CRCs, dimensões, escala, grade, ausência de IDs/nome e dependências, PNG decodificável, cancelamento e rejeição de incompatibilidades. Testes existentes cobrem serialização/importação `.atlas.json`, dimensões grandes, tiles/bandas, cancelamento PNG, erro de codificação e atomicidade.
- Smoke operacional em página visível: prévia real abriu e decodificou em 1× (300×200), 2× (600×400), 4× (1.200×800) e personalizado 3× (900×600), com grade ligada/desligada e mosaios de 128–2.048 px; botão de impressão habilitado após decode e fechamento confirmado. Popup bloqueado exibiu erro, progresso 0 e controles ativos. Falha de `CompressionStream` exibiu erro explícito, nenhum link de download foi acionado, progresso permaneceu 0 e controles foram reabilitados. A UI de pacote chegou ao status de ZIP validado/download solicitado; o harness não expôs evento de conclusão física do download, portanto gravação em disco não foi confirmada. Impressão física não foi testada.
- Limitações e decisão: Ferramenta 5 aprovada para os destinos locais implementados; o `.atlas-map.zip` é raster achatado e não é projeto editável. Quota real do navegador/disco não foi simulada. A busca no workspace não encontrou especificação confiável para Foundry, Owlbear, Roll20 ou outro VTT; compatibilidade VTT e transferência online continuam fora do escopo atual.
- Incrementos 6.1, 6.2, 6.3 e 6.4 aprovados abaixo. A Ferramenta 6 está aprovada; a próxima etapa é preparar a arquitetura inicial da Ferramenta 7 sem alterar o modelo antes da proposta e dos critérios de migração.
- Manter PNG convencional; validar saída antes do download; respeitar coordenadas/escala entre imagem e dados estruturais e tratar erros sem falso sucesso.
- Nunca alocar um canvas integral do mapa.
- Testes: dimensões/pixels, tiles/bandas, coordenadas estruturais, fixture de importação quando disponível, erros de codificação/gravação/quota e regressão PNG. Resultado final desta implementação: `tools/scripts/check-js.cmd` passou; `/tests.html` **166/166**. O browser observou a solicitação de download mas não confirmou gravação física; quota real e impressão física não foram testadas.
- Risco principal: prometer compatibilidade genérica sem formato verificável; declarar destino e limitações explicitamente.

## Ferramenta 6 — Gerenciador avançado de assets

**Estado:** Ferramenta 6 aprovada em 08/11/2026 após os incrementos 6.1–6.4. A Ferramenta 7 ainda não foi implementada; seu gate de dependência foi atendido.

- Persistir tags, categorias personalizadas, favoritos e coleções em store IndexedDB separado, indexado por `assetId`; projeto continua `formatVersion: 3` e payloads não são copiados.
- A biblioteca oferece editor de metadados para o asset selecionado, busca por termos em nome/caminho/tags/coleções, filtros combináveis de categoria/formato/coleção/favorito e paginação em blocos de 120. Categoria da pasta e metadado personalizado permanecem distintos.
- `filterAndPageAssets` e `getAssetLibraryFacets` são compartilhados entre biblioteca e seletor de texturas/tokens; a busca por múltiplos termos e as categorias hierárquicas têm testes determinísticos.
- Preservar paginação, lazy loading, caches e limites atuais; não decodificar toda a biblioteca nem evictar ativos vivos.
- A remoção do asset e dos metadados ocorre na mesma transação IndexedDB; assets referenciados que permanecem `missing` mantêm o mesmo identificador e seus metadados.
- Testes: normalização/limites, migração IndexedDB v2 sem alterar projetos/assets existentes, persistência/reabertura e remoção atômica. Smoke de UI verificou tags, categoria, favoritos, coleções e reabertura.
- 6.3 acrescenta uma auditoria somente-leitura de assets, projetos e prefabs locais, resumida sem acumular nem decodificar payloads. Uploads idênticos compartilham SHA-256 e `assetId`; cópias em caminhos diferentes não são comparadas por conteúdo e não são declaradas duplicatas.
- A contagem de uso cobre `assetId`/`fillAssetId` em objetos de projetos, referências declaradas e objetos de prefab. “Sem uso” é limitado ao catálogo, projetos e prefabs locais lidos; não prova ausência de cópias externas ou não importadas.
- O relatório diferencia payload ausente, formato inesperado, origem de pasta marcada como indisponível na última sincronização, origem de pasta ainda não verificável e falhas lazy de miniatura observadas. Uma miniatura não carregada não é ausência; disponibilidade atual de uma pasta não é garantida porque o app não mantém handle persistente.
- A remoção informa os vínculos locais conhecidos antes da confirmação e não reescreve referências. A remoção de asset e metadados segue atômica; referências remanescentes continuam identificadas por `assetId`.
- A substituição referenciada e a prévia de metadados são registradas no incremento 6.4 abaixo. A Ferramenta 7 continua sem alterações de código até a proposta de arquitetura compatível.
- Risco principal: pressão de memória e quebra de referências.

### Ferramenta 6.4 — substituição referenciada e prévia de metadados (08/11/2026)

- Escopo autorizado: substituir apenas no mapa aberto. A ação é preparada sem mutar o estado atual, valida o projeto resultante e altera referências `assetId` e `fillAssetId` em uma única operação de histórico; Undo/Redo e autosave permanecem ativos. O projeto continua `formatVersion: 3`.
- A prévia compara nome, categoria, tags, favorito e coleções dos assets, informa contagens de referências de imagem/textura e avisa que outros projetos e prefabs não serão alterados. Metadados permanecem associados aos respectivos `assetId`; não há cópia automática. Os assets de origem e destino continuam na biblioteca.
- Regressões automatizadas cobrem substituição inválida sem mutação, imagem e preenchimento de textura no mapa aberto, histórico, salvar/reabrir, exportação/importação v3, metadados e preservação de outro projeto e prefab.
- Validação: `tools/scripts/check-js.cmd` passou; `/tests.html` concluiu **175/175**, sem falhas. Um teste duplicado de substituição foi removido para manter a cobertura única; a execução final confirmou o total real de 175.
- Smoke visível em `http://localhost:5176/`: importação de dois PNGs, organização de metadados distintos, auditoria mostrando uma referência da origem, seleção do destino e prévia comparativa, confirmação da substituição, Undo/Redo, espera do autosave e reabertura do projeto com os vínculos preservados. O asset original permaneceu na biblioteca. Projeto, assets e metadados temporários foram removidos; após reload o IndexedDB isolado tinha 0 projetos, 0 assets e 0 metadados.
- Limitações: a interface substitui somente as referências do projeto atualmente aberto, por decisão de escopo; não oferece substituição global em projetos/prefabs. O smoke exerceu visualmente uma referência de imagem; o teste automatizado cobre também uma referência de textura e vínculos externos.
- Decisão: 6.4 aprovado no escopo map-only. A Ferramenta 6 está aprovada; isso libera a preparação da Ferramenta 7, mas não aprova nem inicia sua implementação.

## Ferramenta 7 — Camadas semânticas e andares

**Estado atual:** implementação incremental em andamento; o incremento inicial de modelo/migração v4 e integração de andar está funcional com limitações documentadas. A classificação C abaixo é o registro histórico da auditoria pré-implementação, não o estado atual do código. Consulte [FERRAMENTA-7-ARQUITETURA-E-MIGRACAO.md](./FERRAMENTA-7-ARQUITETURA-E-MIGRACAO.md).

**Decisões aprovadas:** manter `layer.order` como única ordem global; usar formato v4 com migração de v1–v3; preservar eventos background legados; isolar luz/oclusão por andar; duplicar conteúdo com remapeamento e preflight dos limites.

**Condições registradas antes da implementação:** implementar e testar `backgroundFill` associado à camada; preservar a composição com camadas compartilhadas intercaladas; corrigir atomicidade/topologia/superfícies de duplicação e exclusão; definir fallback; fechar o escopo de topologia/âncoras; especificar migração v1/v2→v3→v4; cobrir caches, hit-testing, prefabs e exportação. A execução e os itens ainda incompletos estão registrados em “Retomada da Ferramenta 7”.

**Decisão registrada nesta auditoria:** `backgroundFill` segue o escopo da camada depois da migração; os eventos v3 permanecem no único andar original. O estado “nenhum campo de andar foi adicionado” é histórico e antecede a retomada abaixo.

### Continuidade após a retomada — validações independentes

- **7.4.0.4:** smoke operacional visível concluído no editor isolado: gesto de caminho livre, inspeção do Canvas 2D, Undo/Redo, salvar/reabrir e validação de PNG. O download físico não foi confirmado. A evidência detalhada está em [ETAPA-7.4.0-AUDITORIA.md](./ETAPA-7.4.0-AUDITORIA.md).
- **Perfil de rios/estradas:** foi coletado um perfil sintético atual com 80 pontos, em primeiro render, pan, zoom e preview; é diagnóstico, não justifica otimização por si só. Resultados e limitações estão no relatório de auditoria.
- **7.4.0.3:** permanece bloqueada; deltas RGB residuais ainda não têm tolerância aprovada e a revisão visual manual completa não foi concluída. A proposta de critério não equivale a uma decisão de aceite.

## Registro de execução

### Baseline anterior à Ferramenta 1

- `/tests.html`: **95/95 aprovados**, sem falhas, conforme execução no navegador registrada antes das alterações atuais.
- `tools/scripts/check-js.cmd`: **aprovado**, conforme execução de baseline registrada na sessão.
- Sem implementação da ferramenta de distribuição neste baseline.

Os resultados após a implementação, arquivos efetivamente alterados, uso, limitações e decisão de avanço devem ser acrescentados abaixo. Baseline não é evidência de testes posteriores.

### Execução da Ferramenta 1

- Implementação: modo **Distribuir com pincel** integrado ao Carimbo tradicional, com escolha múltipla de assets, probabilidade por asset, seed reproduzível, amostragem por distância, espaçamento/colisão espacial, variações de escala/rotação/opacidade, camada de destino, restrição opcional ao mapa e prévia confirmável. A confirmação insere atomicamente uma única operação de histórico; a prévia não entra na exportação.
- Compatibilidade: sem alteração do formato persistido v3. As instâncias continuam usando objetos `image` e referências `assetId` compartilhadas da biblioteca existente. O modo tradicional do Carimbo permanece disponível.
- Limites: até 64 assets selecionados, 20.000 pontos de trajeto, 500 tentativas por gesto e o teto existente de 10.000 objetos no projeto. O excesso é recusado antes de inserir instâncias.
- Arquivos alterados: `wwwroot/src/object-distribution.js` (novo), `wwwroot/src/app.js`, `wwwroot/src/model.js`, `wwwroot/src/renderer.js`, `wwwroot/src/tests.js`, `wwwroot/src/tool-help.js`, `wwwroot/index.html`, `README.md` e este documento.
- Testes: a execução histórica aprovada em 102/102 e a tentativa que aguardou mais de 300 segundos são registros de revisões anteriores. A causa reproduzida era uma pausa em `requestAnimationFrame` após quatro bandas enquanto a página estava oculta. O exportador agora cede ao event loop via timer nesse estado; a execução atual completa `/tests.html` em 106/106 e `tools/scripts/check-js.cmd` passa. Não há metadados Git neste workspace para identificar um commit.
- Validação isolada no navegador: confirmados gesto reproduzível com 7 instâncias, uma entrada de histórico, undo/redo, salvamento/reabertura no IndexedDB e PNG em 1× (256 × 128, 1.792 pixels verdes) e 2× (512 × 256, 7.168 pixels verdes); o projeto de verificação foi excluído. Isso valida o fluxo ponta a ponta da funcionalidade, mas não substitui a conclusão da suíte completa.
- Histórico de validação: uma versão anterior da suíte concluiu 102/102, mas isso antecede os últimos reforços dos testes de atomicidade por camada e exportação em 1×/2×; não é evidência final para a versão atual. O baseline antes da ferramenta continua sendo 95/95.
- Benchmark do planejador: 10.000 objetos existentes, 432 tentativas e 8 assets; após 3 aquecimentos e 20 medições, mediana 7,9 ms, p95 14,3 ms, mínimo 3,8 ms e máximo 15,4 ms. Mede planejamento/colisões, não rasterização da prévia.
- Teste manual: prévia e confirmação de um gesto (49 instâncias) e inserção posterior pelo Carimbo tradicional foram exercitadas no navegador; o projeto temporário foi removido.
- Limitações/gate: o fluxo de salvar/reabrir e PNG em 1×/2× passou na validação isolada; a execução completa atual remove o bloqueio de suíte relatado anteriormente. Isso não declara a Etapa 6 nem a Etapa 7 concluídas e não inicia a Ferramenta 2. O histórico de medições e os limites de cobertura continuam descritos em [RENDERER-PERFORMANCE.md](./RENDERER-PERFORMANCE.md).

## Auditoria complementar — bloqueio de luz em lote e Carimbo (28/10/2026)

- Implementação: seleção múltipla oferece `Valores mistos`, `Não bloquear luz` e `Bloquear luz`; a operação filtra tipos compatíveis e itens bloqueados/ocultos, preserva propriedades e IDs, cria um snapshot lógico, agenda autosave e atualiza uma vez a cena. O estado misto não altera dados.
- Carimbo: a opção `Bloqueia luz` aparece após escolher um asset compatível e antes de inserir. O valor fica em cada nova instância; mudar a opção não altera instâncias anteriores. A distribuição também usa o estado configurado. O padrão permanece desligado para preservar o comportamento preexistente dos assets.
- Iluminação: `blocksLight` alimenta somente a geometria do canal `light`; o conjunto de segmentos é assinado com essa propriedade e as passagens de portas/janelas permanecem independentes. Objetos em camadas ocultas não geram bloqueadores nem aberturas de luz. Não há canal `vision` ativo; a migração/validação remove dados legados de `blocksVision`.
- Persistência/exportação: o teste integrado verifica um histórico único, undo/redo, IndexedDB após fechar/reabrir conexão, instâncias com bloqueio ligado/desligado e PNG com iluminação. Uma verificação manual no navegador confirmou o controle de Carimbo, estados mistos na seleção real e ação em lote seguida de undo/redo; o mapa descartável usado na verificação foi removido.
- Evidência: `/tests.html` passou **106/106** e `tools/scripts/check-js.cmd` passou em 28/10/2026. A comparação do PNG integrado verifica diferença de iluminação, mas não representa comparação visual completa em mapa denso.
- Desempenho: comparação sintética do planejador com a mesma cena de 10.000 imagens e 40 alvos, cinco aquecimentos e 30 amostras: 40 planejamentos unitários por operação, mediana/p95/p99 5,9/7,2/7,8 ms; um planejamento em lote, 0,2/0,3/0,4 ms. Mede apenas planejamento de alterações no Chromium 150 / Electron 43.7.7; não inclui snapshots, renderização, persistência nem interação e não é A/B entre revisões. Não foram contadas reconstruções de `blockingSegments` sob interação real, portanto não se afirma ganho end-to-end.

### Continuação do gate do incremento 3 (01/11/2026)

- Correção adicional: o patch visual de junção usa o quad terminal e o mesmo mapeamento de material/fase da parede representativa. A regressão compara pixels internos de uma parede texturizada conectada e isolada; a inspeção focada no navegador não reproduziu o losango em L/T/cruzamento opacos.
- Limitação preservada: paredes/camadas incidentes com opacidade diferente de 1 continuam sem patch; materiais incidentes distintos ainda usam o material da parede representativa. `blocksLight` permanece independente. A inspeção completa de portas/janelas, espessuras, fases, nó compartilhado, iluminação e PNG permanece pendente.
- Revalidação: `tools/scripts/check-js.cmd` aprovado; `/tests.html` **144/144**, sem falhas, skips ou pendências. Inclui regressões de ruído, renderer, topologia, persistência IndexedDB, histórico e exportação; não substitui a matriz manual nem a inspeção dos PNGs baixados.
- Benchmark rápido, Chromium 150 / Electron 43.8.3, Windows x64, canvas 960 × 640, zoom 1, 2 aquecimentos e 8 amostras: pan por snapshot/blit arredondou abaixo de 0,01 ms por quadro e a cópia ficou até 0,1 ms; a medição de fonte de benchmark não é latência do gesto real. Terreno vetorial e cena combinada durante pan/zoom/prévia continuam acima de 16,7 ms. O cache exato ajuda apenas rerenderizações estáticas; os resultados completos e a baixa confiança do p95 com oito amostras estão em [RENDERER-AUDIT-2026-11.md](./RENDERER-AUDIT-2026-11.md).
- Ruído: os quatro assets atuais coincidem com uma reconstrução independente do gerador em todos os pixels de luminância. A comparação temporária de frequência, contraste e intensidade não selecionou uma alternativa por ausência de referência visual aprovada; os PNGs e parâmetros permanecem inalterados.
- Decisão formal histórica de 01/11/2026: incremento 3 **continuava bloqueado** enquanto a matriz estivesse incompleta. Essa decisão foi reavaliada e substituída em 07/11/2026 pela aprovação com limitações explícitas registrada acima; a Etapa 7 como um todo permanece não concluída.

### Validação de amostra real e Base64 longo (06/11/2026)

- Uma amostra real `.atlas.json` v3 de 108.807.782 bytes (103,77 MiB; 1.400 × 1.000) foi aberta/importada, salva, reaberta e exportada. O JSON exportado preservou os dados originais, exceto `updatedAt`; exportações PNG 1× e 2× foram concluídas, e a repetição da exportação 2× após round-trip produziu o mesmo SHA-256. A amostra continha 19 caminhos (17 rios e 2 estradas), 7.136 pontos, 93 tiles rasterizados de caminho e 1.244 assets; não continha superfícies/objetos de terreno, paredes ou luzes. Iluminação estava desligada. Portanto, terreno ruidoso, luzes e os respectivos fluxos continuam sem validação real.
- A primeira importação falhava em `inspectEmbeddedPng()` com `RangeError: Maximum call stack size exceeded` ao validar um asset com data URL de 5.304.382 caracteres. O arquivo parseava e estava abaixo do limite portátil de 320 MiB; a exceção vinha da regex Base64 ancorada, não do teto de tamanho. `validBase64()` agora percorre os caracteres e o padding linearmente, preservando a validação do alfabeto e dos grupos de quatro. A regressão cobre Base64 inválido com mais de 5,3 milhões de caracteres.
- Testes no mapa: edição de cor e noise pattern em um caminho persistido, undo/redo e autosave foram exercitados; o estado final foi restaurado e salvo. Pan/zoom registraram 36 renders, 405,6 ms acumulados em `renderMap` (11,27 ms média, 20,4 ms p95, 44,3 ms máximo); as fases internas são inclusivas e não devem ser somadas. Em oito arrastes, 56 solicitações agendadas resultaram em 18 execuções e 38 coalescidas; cinco renders somaram 55,5 ms. Readbacks de ruído foram zero durante pan/zoom.
- Durante a alteração real do noise pattern, os diagnósticos observaram 13 chamadas de `applyNoiseVariation`, 893.706 pixels lidos e copiados em cada estágio e 125.242 pixels ativos/compositados. `applyNoiseVariation` mediu 58,2 ms inclusivos; `noiseDestinationReadback` mediu 23,8 ms dentro dessa fase. São tempos síncronos instrumentados de Canvas durante rerasterização, com diagnósticos habilitados; não medem FPS, GPU ou latência de entrada e não demonstram uma otimização. Não houve alteração de código no renderer, cache ou persistência, nem mudança de fórmula ou tolerâncias; a edição do projeto de validação foi desfeita e salva. Não foi feita comparação pixel a pixel entre instrumentação ligada e desligada.
- Revalidação: `tools/scripts/check-js.cmd` passou; `/tests.html` passou **158/158**, sem falhas ou testes não executados. O PNG 2× repetido após o round-trip coincidiu por SHA-256, mas não houve comparação contra uma referência visual aprovada nem inspeção manual completa. Incremento 3/Etapa 7.4.0.3 **continua bloqueado** até a validação visual manual aplicável; a Etapa 7.4.0.4 não foi iniciada.

### Ferramenta 6.1 — organização da biblioteca de assets (08/11/2026)

- Implementação: categoria personalizada, tags, favoritos e coleções persistidos em `assetMetadata`, store adicionado ao IndexedDB v3 e indexado por `assetId`. A organização não altera o arquivo, não duplica payloads e não entra em `.atlas.json`; o schema do projeto permanece v3.
- Interface: selecione um asset no painel da biblioteca para organizar seus metadados ou alternar favorito. Busca existente também encontra tags/categorias/coleções; filtros incluem categoria, coleção e favoritos. O seletor de texturas/tokens exibe e busca metadados sem decodificar imagens adicionais.
- Compatibilidade e remoção: migração de banco v2 cria apenas o store novo e preserva projeto v3, assets e prefabs; remoção de asset apaga seus metadados na mesma transação. Projetos sem metadados seguem com valores vazios/favorito desligado.
- Validação automatizada: `tools/scripts/check-js.cmd` aprovado; `/tests.html` concluiu **169/169**, sem falhas ou testes pendentes. Regressões cobrem normalização/deduplicação e limites de metadados, atualização v2→v3 com preservação de projeto/asset, CRUD/reabertura e remoção atômica.
- Smoke operacional em origem local isolada: importação de fixture PNG, gravação e busca por tag, categoria customizada, favorito e coleção; após reload e reabertura do projeto, busca por tag e filtro favorito+coleção continuaram retornando o asset. A fixture e o projeto foram removidos ao final.
- Limitações: metadados são locais ao navegador e globais por `assetId`, não são sincronizados entre dispositivos nem incluídos em pacote de exportação. Categorias/tags/coleções são texto manual (separadores vírgula, ponto e vírgula ou nova linha); limites: 50 tags e 50 coleções por asset, 50/60 caracteres por item e 100 caracteres por categoria. Undo/Redo do mapa não inclui alterações de organização da biblioteca.
- Ambiente principal: a migração de banco foi bloqueada por outra aba ATLAS ainda aberta, como previsto pelo `onblocked`; para não fechar ou tocar em dados do usuário, a migração e o smoke foram repetidos em IndexedDB/origem isolados. A migração v2→v3 foi aprovada no teste automatizado com banco descartável; não foi possível confirmar a atualização da base do navegador principal enquanto a outra aba mantinha a conexão.
- Decisão: incremento 6.1 aprovado para organização local básica. A Ferramenta 6 não está concluída; prosseguir para busca/filtros 6.2. Ferramenta 7 continua dependente da aprovação final da Ferramenta 6.

### Ferramenta 6.2 — busca, filtros e paginação (08/11/2026)

- Implementação: helper compartilhado `filterAndPageAssets` para termos de busca, categoria física/customizada com hierarquia, formato, favorito e coleção; `getAssetLibraryFacets` unifica categorias e coleções sem ler payloads de imagem. Biblioteca e seletor de texturas/tokens compartilham a lógica; blocos de 120 e miniaturas lazy permanecem.
- Regressões: busca de múltiplos termos sem distinção de caixa; filtros combinados; facetas de categoria física/customizada e coleção; total, ordem e limites de página em catálogo sintético com 241 entradas.
- Validação: `tools/scripts/check-js.cmd` aprovado; `/tests.html` concluiu **170/170**, sem falhas ou testes pendentes. Smoke visível importou PNG e confirmou busca por tags, filtro por categoria personalizada e filtros combinados de favorito/coleção; o projeto/asset usados foram removidos.
- Limitações: não houve medição de desempenho em bibliotecas reais de grande porte; o filtro percorre os metadados de cada asset em memória, sem decodificar imagens. Duplicatas, relatório de uso, assets indisponíveis e substituição ficam para 6.3/6.4.
- Decisão: incremento 6.2 aprovado; iniciar 6.3. Ferramenta 6 permanece em andamento e não desbloqueia a Ferramenta 7 até a aprovação final.

### Ferramenta 6.3 — auditoria de identidade, uso e disponibilidade (08/11/2026)

- Implementação: scanner IndexedDB somente-leitura percorre assets, projetos e prefabs por cursores e conserva apenas resumos. O projeto aberto substitui seu snapshot persistido na contagem. A interface inline permite filtrar/localizar resultados sem alterar projeto ou metadados.
- Identidade: upload é endereçado pelo SHA-256 dos bytes e uploads iguais convergem para o mesmo `assetId`. Assets de pasta usam identidade por pasta/caminho; cópias em caminhos distintos não são comparadas por payload. O relatório explica essa diferença e não usa semelhança visual como duplicata.
- Contagem/ausência: conta referências de imagem e textura nos objetos e referências de prefab efetivamente encontradas. “Sem uso” limita-se aos registros locais lidos. Distingue referência sem payload, payload de formato inesperado, origem de pasta ausente na última sincronização, origem não verificável nesta sessão e erro de miniatura lazy observado; conteúdo ainda não carregado permanece desconhecido.
- Integridade: a auditoria não altera dados. A confirmação de remoção apresenta o uso local conhecido; a operação não apaga/reaponta vínculos de projeto ou prefab e a exclusão de asset/metadados permanece transacional.
- Arquivos alterados: `wwwroot/src/asset-library.js`, `wwwroot/src/storage.js`, `wwwroot/src/app.js`, `wwwroot/index.html`, `wwwroot/src/tests.js`, `README.md`, este plano e `docs/ATLAS-DOCUMENTACAO-MESTRE.md`.
- Validação: `tools/scripts/check-js.cmd` passou; `/tests.html` concluiu **174/174**, sem falhas ou testes pendentes. Regressões cobrem identidade SHA-256/caminho, múltiplos projetos e prefabs, referência sem payload, metadados preservados, remoção atômica, falha sem mutação parcial e os fluxos de biblioteca/renderização/exportação existentes.
- Smoke visível em origem local isolada `http://localhost:5176/`: importação de PNG, execução da auditoria com uso do projeto aberto, busca por múltiplos termos e combinação de categoria personalizada/coleção; o resultado manteve a contagem de uso e não indicou alteração no mapa. Projeto, asset e metadados do smoke foram removidos; IndexedDB ficou sem projetos, assets, prefabs ou metadados.
- Limitações: a origem de pasta só pode ser classificada conforme a última sincronização; o app não guarda handle que permita verificar o estado offline em tempo real. Catálogo e referências externos/não importados ficam fora do escopo, e a auditoria não decodifica imagens. O smoke visível não simulou pasta externa offline; essa distinção é coberta por fixtures determinísticas.
- Decisão registrada ao fechar 6.3: o incremento foi aprovado e, naquele ponto, 6.4 ainda estava pendente, mantendo a Ferramenta 7 bloqueada. A aprovação posterior de 6.4 e do gate final da Ferramenta 6 está registrada na seção seguinte.

### Retomada da Ferramenta 7 — incremento inicial funcional (08/11/2026)

- Implementados o formato portátil v4 e a migração v1/v2→v3→v4 em clone, validação antes do commit e preservação do IndexedDB v3; campos `floors`, `layer.floorId` e `layer.backgroundFill` são validados e persistidos.
- Corrigidas duplicação/exclusão de camadas e andares com preflight, remapeamento de objetos/topologia/conexões, preservação de assets compartilhados e tratamento de superfícies/âncoras raster. A ordem global preserva relações com camadas compartilhadas intercaladas, inclusive ao duplicar.
- Integrados seletor/ações de andar, fallback determinístico, limpeza de interações ao trocar, escopo de renderer/viewport cache, hit-testing/seleção, iluminação/oclusão, destinos de prefab e exportação PNG.
- Arquivos alterados: `wwwroot/src/model.js`, `layer-operations.js`, `floor-operations.js`, `renderer.js`, `app.js`, `prefabs.js`, `layer-policy.js`, `wall-topology.js`, `tests.js`, `wwwroot/index.html` e `wwwroot/styles.css`.
- Validação automatizada: `tools/scripts/check-js.cmd` passou; `/tests.html` concluiu **187/187** sem falhas na origem local isolada `http://localhost:5182/`. Cobertura adicionada para fallback, duplicação/exclusão, remapeamento, limite de camadas, Undo/Redo, ordem global, persistência de andares no IndexedDB, isolamento de cena/cache e PNG.
- Smoke visível isolado: criação e troca de andar, seis camadas associadas, Undo/Redo, autosave e reabertura conservaram os dois andares; ao reabrir, o andar de maior ordem foi selecionado. O projeto sintético foi removido e o IndexedDB isolado ficou sem projetos/assets/prefabs/metadados. O navegador integrado não suporta `window.prompt()`, portanto não foi possível exercitar manualmente os menus agrupados de duplicar/excluir/renomear; esses preparadores/operações têm cobertura automatizada.
- Limitações: não houve inspeção visual manual completa nem validação de persistência/Undo/Redo para cada ação da UI; a matriz de comparação visual 1×–4× não foi completada. A Ferramenta 7 permanece em andamento.
- Próximo incremento: substituir prompts agrupados por controles de UI acessíveis e testáveis, cobrir fluxos de operações de andar com persistência e completar os casos pendentes da matriz de renderer/editor/exportação antes da aprovação final.

### Continuidade — UI acessível, operações reais e matriz visual (09/11/2026)

- **Implementação:** ações agrupadas por prompts foram substituídas por controles e diálogos acessíveis. Renomeação valida vazio, duplicidade case-insensitive e limite de 80 caracteres. Duplicação/exclusão mostram prévias; exclusão oferece mover camadas a outro andar ou excluir conteúdo. Cancelar não altera projeto/histórico. Último andar e último andar visível são protegidos. Em viewport de 764 px, ações foram reorganizadas em duas fileiras; ocultar o andar ativo agora troca o escopo antes de renderizar.
- **Operações reais de UI verificadas por automação do navegador integrado:** criar, renomear, reordenar, ocultar/exibir, duplicar, excluir por transferência ou exclusão de conteúdo, cancelamentos, nomes inválidos/duplicados, limite do campo e troca de andar em estado transitório. Undo/Redo foi exercitado nas operações aplicáveis. Autosave foi observado para criação, renomeação e duplicação; fechar/reabrir recuperou o projeto e selecionou o maior andar visível. O teste não foi interação humana manual e não existe ainda harness E2E persistido no workspace.
- **Correções reproduzidas:** ocultar o andar ativo deixava o renderer com um andar oculto selecionado; viewport estreito sobrepunha controles à barra lateral. Ambos foram corrigidos. A estimativa de bleed do PNG incluía paths/parede de outros andares, alterando a origem da rasterização. Agora o bleed usa apenas layers visíveis do andar exportado e layers compartilhadas. A suíte contém regressão de pixels para essa divergência; a estimativa de memória restante continua conservadora.
- **Automação final:** `tools/scripts/check-js.cmd` passou. `/tests.html` passou **188/188**, sem falhas ou skips na execução final.
- **PNG e inspeção — correção 24/11/2026:** o exportador usa uma fronteira interna canônica de 512 px, independente do tamanho configurado do mosaico. O parâmetro continua válido para estimativa de memória, mas não altera composição ou pixels. A regressão compara 128 px e 512 px em 1×/2×/4× e exige igualdade RGBA pixel a pixel. As divergências históricas de 3.267, 711.799 e 1.269 pixels pertencem ao compositor anterior e foram corrigidas sem tolerância. Inspeção do editor cobriu troca de andar, hit-testing compartilhado e isolamento do conteúdo próprio; ghost/reference floor não foi localizado e não foi criado.
- **Persistência e integridade:** a UI recuperou o projeto salvo após reabertura e selecionou o maior andar visível; Undo/Redo foi validado por operação aplicável. O teste de transferência de andar preserva IDs, ordem global, superfícies raster, topologia e referências de assets. Não foi feita reabertura separada após cada ação individual nem criada uma automação E2E reutilizável.
- **Arquivos do incremento:** `wwwroot/src/app.js`, `floor-operations.js`, `renderer.js`, `tests.js`, `wwwroot/index.html`, `wwwroot/styles.css`, `tools/scripts/local-test-server.js` e este documento. Fixture `F7 fixture isolada` removida; IndexedDB isolado verificado com zero projetos/assets/prefabs/metadados. O servidor foi encerrado e a porta 5183 confirmada sem listener.
- **Classificação:** **Funcional, com lacunas E2E e inspeção visual integral.** Fluxos principais, persistência e exportação estão validados. Permanecem pendentes o harness persistente da interface por operação e a inspeção humana em mapas reais.

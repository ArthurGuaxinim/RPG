# Atlas — Etapa 6: auditoria e validação do escopo delimitado

Data da validação: 21/10/2026.

## Auditoria e definição do escopo

Não há no repositório um roadmap com uma nova funcionalidade de produto identificada como Etapa 6. O documento [RENDERER-NEXT-STEPS.md](./RENDERER-NEXT-STEPS.md) termina a Etapa 5.5 declarando a Etapa 6 **não liberada**: os benchmarks não comprovaram melhora robusta dos percentis altos em cenas densas com névoa, e faltava validação prolongada de substituição de assets/troca de projetos e interação contínua. O documento de avaliação da Etapa 5.6 autorizou desenvolvimento controlado, não uma aprovação de estabilidade geral.

Assim, não foi inventada uma funcionalidade grande nem alterado o renderer. A evolução delimitada de maior valor, de acordo com os requisitos fornecidos e as lacunas observadas no código, foi:

1. verificar a política já existente de camada para toda ferramenta e modo restritos, incluindo camada ausente/oculta/bloqueada;
2. tornar explícita a orientação de desfazer/refazer na ajuda de cada ferramenta;
3. colocar acesso direto à ajuda nos painéis específicos de pincel de terreno e biblioteca de assets, além do painel geral de configuração da ferramenta;
4. reexecutar a suíte, a matriz local de assets e a matriz de renderização Canvas sem alterar persistência, algoritmo gráfico ou cache.

## Estado confirmado na auditoria

- Canvas 2D continua como renderer de referência; PixiJS continua experimental.
- Exportação vetorial híbrida não existe. A decisão de não a implementar e suas limitações estão em [ETAPA-5.6-AVALIACAO.md](./ETAPA-5.6-AVALIACAO.md).
- A barra inferior compacta e a camada `text` dedicada da Etapa 5.6 já estão presentes. A migração de projetos legados e as limitações de composição também estão documentadas nessa avaliação.
- A política compartilhada em `layer-policy.js` cobre desenho, linhas, polígonos, terreno, assets, texto, paredes/portas/janelas, luzes, pontos de visão e as três ações de névoa. Seleção, câmera e borracha têm comportamento multi-camada ou de câmera e não recebem uma camada exclusiva.
- Antes desta alteração, havia ajuda específica para as 18 ferramentas e um botão no painel dinâmico de configuração. Os painéis próprios do pincel de terreno e da biblioteca de assets não tinham entrada local para essa ajuda; essa lacuna foi corrigida.
- A página de testes estava em **50/50** antes das alterações desta etapa. A contagem histórica de 44/44 na documentação da Etapa 5.5 era válida para aquela versão da suíte, mas estava desatualizada.
- A última conclusão da documentação de renderer mantinha a etapa em bloqueio de liberação, não por falta de funcionalidade no editor, mas pela cauda de latência da névoa e validação prolongada pendente.

## Implementações realizadas

### Ajuda contextual

- O diálogo de ajuda agora inclui uma seção **Desfazer e refazer** para todas as ferramentas. Ferramentas de edição informam Ctrl+Z/Ctrl+Shift+Z; a câmera informa corretamente que pan/zoom não alteram o documento nem entram no histórico.
- O painel geral de ferramenta mantém o botão `?`.
- O painel de pintura do terreno ganhou seu próprio botão de ajuda.
- A biblioteca de assets ganhou botão de ajuda ao lado da importação. O nome acessível distingue a biblioteca de imagens/tokens da biblioteca de texturas conforme a ferramenta ativa.
- Os controles chamam o mesmo diálogo contextual; não há cópia de conteúdo nem alteração do mapa ao abrir a ajuda.
- As seções de camadas, grade, propriedades, iluminação dia/noite e dimensões do mapa continuam com suas descrições/controles atuais; não são painéis de ferramentas independentes nesta entrega.

### Política de camadas e prevenção de regressões

A lógica de redirecionamento já estava centralizada e não foi reimplementada. Foi adicionada uma matriz de regressão para 18 combinações de ferramenta/modo:

| Categoria | Ferramentas/modos cobertos | Camada compatível |
|---|---|---|
| Traços e geometria | desenho, linha visual, polígono visual | Desenho livre |
| Terreno | pincel; polígono | Plano de fundo; Desenho livre |
| Paredes | ferramenta Parede, Linha em modo parede, Polígono em modo paredes, porta, janela | Paredes e oclusão |
| Assets e anotações | carimbo, texto | Imagens e tokens; Texto |
| Iluminação | luz radial, região de luz | Iluminação dinâmica |
| Névoa e visão | ponto de visão, revelar, ocultar, restaurar | Névoa de guerra |

Para cada combinação, os testes verificam destino pronto, redirecionamento para o destino preferido, impedimento por bloqueio, impedimento por ocultação e resposta quando todas as camadas compatíveis estão ausentes. A névoa é uma camada lógica única e não oferece duplicação; as demais categorias podem oferecer uma camada compatível dentro do limite da interface. A resolução é pura: não cria camada, não altera o projeto nem duplica objetos. Seleção, câmera e borracha permanecem sem destino exclusivo; a borracha segue as regras de edição dos objetos/camadas atingidos.

## Arquivos alterados

- `wwwroot/index.html`: adiciona os botões acessíveis de ajuda nos painéis de terreno e assets.
- `wwwroot/styles.css`: alinha o grupo de ajuda/importação no cabeçalho da biblioteca.
- `wwwroot/src/app.js`: conecta os botões ao diálogo contextual e atualiza o nome acessível da biblioteca conforme terreno ou carimbo.
- `wwwroot/src/tool-help.js`: acrescenta instrução específica de histórico para câmera e orientação de undo/redo às ferramentas de edição.
- `wwwroot/src/tests.js`: acrescenta a matriz de 18 ferramentas/modos e verifica a seção de desfazer/refazer em toda ajuda.
- `README.md`: referencia este relatório.
- `docs/RENDERER-NEXT-STEPS.md`: registra as medições desta validação e o estado atual da condição de liberação.

Não foram alterados renderer, modelo de projeto, formato persistido, histórico, política de cache, exportação, dependências ou configurações do backend.

## Validação funcional e visual

- Suíte de navegador após as alterações: **54/54 testes passaram**.
- A matriz unitária de camada inclui todos os casos da tabela acima; a aplicação já anuncia redirecionamentos e oferece a ação de criar camada quando permitido. A interface de criação de camada foi validada em Etapas anteriores para texto, mas não foi repetida por clique para cada ferramenta desta entrega.
- A ajuda foi aberta com Enter e fechada com Escape em cada uma das **18 ferramentas**; todos os diálogos exibiram o título correspondente e seis seções, inclusive desfazer/refazer.
- No fluxo do terreno, o modo Polígono permaneceu selecionado ao abrir e fechar a ajuda. O foco retornou ao controle que abriu o diálogo. Nenhuma edição do mapa é executada pela função de abertura/fechamento.
- A 760 × 700, o diálogo avançado coube na viewport (449,75 px de altura), sem recorte ou scroll interno de conteúdo nesse caso. A aplicação mantém largura mínima de layout de 950 px; portanto, 760 px foi um teste de viewport reduzida, não uma afirmação de suporte integral do layout abaixo do mínimo.
- Não houve regressão visual observada nos cabeçalhos da pintura/biblioteca nem sobreposição com o controle de importação.

## Estabilidade, assets, iluminação, névoa e exportação

### Matriz de assets

Executada em Windows x64, VS Code 1.142.0, Electron 43.7.7 / Chromium 150, viewport 1.440 × 900. O benchmark local concluiu em **3.182 ms**:

- 44 fixtures: 42 importadas e 2 rejeitadas como esperado (arquivo inválido e PNG de 8.193 × 1 fora do limite);
- as fases de importação liberaram seus canvases temporários; maior estimativa temporária de rasterização: 307.200 bytes;
- 42 assets decodificados e referenciados, estimativa de 139.874.304 bytes (133,3 MiB), 5.656.576 bytes acima do alvo estimado de 128 MiB; os assets usados ficam fixados. Essa estimativa não é memória total do processo nem limite rígido do navegador;
- histórico reteve referências compartilhadas a 42 payloads únicos;
- renderização assets + iluminação + bloqueadores: mediana 1,5 ms / p95 1,6 ms em cinco amostras;
- assets + iluminação + névoa: mediana 6,6 ms / p95 8,1 ms em cinco amostras;
- exportação PNG de 1.600 × 1.200 concluída, 128.533 bytes.

Uma amostra assets-only teve p95 de 111,1 ms, enquanto sua mediana foi 0,5 ms. Isso é um outlier de uma série de cinco, não evidência de uma falha recorrente nem motivo para descartá-la. O benchmark terminou sem OOM. O caso original do usuário segue não reproduzido, pois a entrada que o acionou continua indisponível.

### Matriz de renderização com pan simulado

Executada três vezes com o benchmark existente, cada matriz com 10 perfis, 5 aquecimentos e 3 repetições de 20 quadros medidos por perfil (60 amostras por perfil). Ambiente: Windows x64, VS Code 1.142.0, Electron 43.7.7 / Chromium 150, Canvas 2D, mundo 2.400 × 1.800, viewport 960 × 640 e zoom 0,55. O movimento da câmera é simulado; a métrica é submissão síncrona Canvas, não latência física de mouse nem conclusão da GPU.

| Perfil | Elementos relevantes | Mediana observada | p95 observado | p99 observado |
|---|---|---:|---:|---:|
| Representativo com assets, luzes, paredes e névoa | 100 assets; 24 luzes; 180 paredes; 28 regiões exploradas, 8 visíveis e 12 pinceladas manuais | 12,5–13,1 ms | 13,2–21,3 ms | 20,3–28,3 ms |
| Denso com assets, luzes, paredes e névoa | 250 assets; 48 luzes; 260 paredes; 80 regiões exploradas, 24 visíveis e 40 pinceladas | 40,2–40,8 ms | 45,4–48,2 ms | 47,6–66,1 ms |

No cenário denso, a névoa consumiu em média 36,8–37,7 ms por chamada. A cache de imagens foi estimada em 4.880.928 bytes, com 72 imagens decodificadas no perfil; isso não representa memória total. Os resultados repetidos confirmam que a cauda densa excede o orçamento de 16,7 ms por quadro. A variação dos p99 e dos p95 do perfil representativo também impede afirmar estabilidade uniforme.

A matriz de assets exercitou luzes, bloqueadores, névoa, histórico, remoção/troca de projeto e exportação em um ciclo controlado. Não reproduziu o arquivo original do OOM e não é um teste prolongado de sessões contínuas. As estimativas do heap JavaScript não incluem todas as alocações de canvas, decoder, GPU ou processo.

## Estado de conclusão

### Implementado e verificado

- Ajuda contextual acessível no painel geral, no painel de pincel e no painel da biblioteca.
- Orientação de desfazer/refazer nas 18 ajudas, distinguindo ferramentas de edição de pan/zoom.
- Cobertura unitária de compatibilidade, redirecionamento, camada bloqueada/oculta/inexistente para todas as ferramentas e modos com destino restrito.
- Suíte verde (54/54), interação de teclado/foco em 18 ferramentas, preservação da configuração de terreno e layout do diálogo.
- Benchmark de assets concluído e três execuções de benchmark Canvas registradas.

### Implementado, mas não validado suficientemente

- Criação da camada compatível pela interface foi verificada anteriormente para texto, mas não repetida por clique para cada categoria de camada.
- Matriz de assets é um ciclo reproduzível controlado, não reproduz o input original do OOM nem substitui observação prolongada em uma sessão real.
- O benchmark de renderização usa pan simulado e não valida latência física, GPU ou resposta contínua de entrada.

### Deliberadamente adiado

- Otimização/refatoração da composição da névoa: seu custo foi reproduzido, mas uma mudança de semântica ou cache amplo sem perfil detalhado traz risco à fidelidade e não é necessária para os ajustes de integração entregues.
- SVG híbrido, nova camada vetorial, Workers/OffscreenCanvas, novo cache de viewport e migrações de formato.
- Mudanças de iluminação, topologia de paredes, resolução de névoa e terreno vetorial.

## Recomendação

**Não declarar a Etapa 6 integralmente concluída nem remover a condição de liberação.** As lacunas de experiência e de cobertura de compatibilidade abordadas neste escopo estão verificadas, mas o critério documentado de desempenho continua reprovado para o perfil denso: p95 de 45,4–48,2 ms e p99 de até 66,1 ms. Também permanecem pendentes interação física contínua e reprodução do projeto que originou o OOM.

Próxima ação recomendada: perfilar a composição da névoa em cenas representativas e densas, identificar trabalho redundante sem mudar a semântica, e só então propor uma otimização pequena com comparação de pixels e regressões de histórico/persistência. Em paralelo, reproduzir sessões contínuas de troca/substituição de assets e interação com entrada real. Não avançar para mudanças maiores de renderer até esses resultados indicarem uma causa e um benefício mensurável.

## Continuação do gerenciador e caminhos cartográficos (21/10/2026)

Esta continuação implementa a tela inicial de projetos, os caminhos cartográficos e os ajustes restantes da biblioteca de pincéis. Canvas 2D continua sendo o renderer de produção; não houve migração de terreno/apagamento para tiles nem ativação de caches experimentais.

### Implementação e validação funcional

- O gerenciador local cria, lista por cursor, busca, ordena, abre, retoma, importa e exclui projetos. A entrada não abre mapas automaticamente; o renderer só é inicializado ao entrar no editor. A saída oferece salvar, descartar ou cancelar alterações pendentes.
- Curvas Bézier de estradas e rios são criadas por âncoras, e curvas selecionadas permitem arrastar âncoras e controles de tangente; curvas ainda não editadas mantêm alças automáticas. Novos gestos de pincel livre também persistem o resultado em tiles PNG embutidos no objeto, preservando os pontos originais; acabamento e redimensionamento regeneram os tiles, enquanto mover/girar transforma a imagem raster. A seleção, histórico, salvamento e exportação mantêm os dois dados. A suíte compara o raster reaberto com sua referência vetorial em um caminho que cruza a fronteira de tiles. A escolha de textura do caminho restaura a seleção de textura anterior do pincel ao fechar o seletor, sem cruzar as duas configurações.
- A predefinição **Disperso** usa marcas separadas em vez de um traço preenchido e também cria uma marca num clique sem arrasto. Cada preset aplica sua textura inicial até o usuário escolher uma textura manualmente; depois disso, a escolha manual é preservada ao trocar de preset. A validação da interface confirmou `grass` → `stone` ao trocar de preset e manteve `sand` depois de uma seleção manual seguida de nova troca.
- A execução histórica dessa etapa da suíte do navegador passou **70/70 testes**. O aviso de `willReadFrequently` continua restrito aos readbacks dos testes.
- Na validação manual do navegador, um mapa temporário de 900 × 700 recebeu duas estradas; foram conferidos padrão, largura, borda, escala e rotação. Um asset SVG local foi usado como textura de caminho e permaneceu referenciado no objeto depois de salvar, recarregar e retomar a edição. Undo/redo alterou a contagem de caminhos de 2 para 1 e de volta para 2. A exportação PNG reportou sucesso em 900 × 700. Busca, ordenação e **Retomar edição** também foram exercitados.
- A remoção dos mapas de smoke test deixou a tela inicial vazia e ocultou **Retomar edição**. Após voltar para a tela inicial, um evento de redimensionamento era capaz de enviar uma viewport de dimensão zero ao renderer mantido em memória; `resizeCanvas()` e `render()` agora ignoram essa condição. O fluxo de retorno foi repetido sem erros de página. Os projetos e o asset temporário de teste foram removidos depois da validação.
- A validação manual não cobriu colisões de ID/nome na importação, arquivo de projeto malformado ou uma exclusão concorrente com autosave pendente; esses cenários não devem ser considerados testes ponta a ponta concluídos. A validação do formato e das referências de assets continua coberta na suíte unitária.

### Medições do renderer nesta continuação

As medições abaixo foram executadas no mesmo ambiente Electron/Chromium indicado nos relatórios anteriores, com viewport de 960 × 640 e zoom 0,55. Cada perfil mediu 3 repetições de 20 renders após 5 aquecimentos. São submissões síncronas ao Canvas, não latência física, conclusão da GPU ou comparação A/B do renderer.

- Stage 5, perfil representativo (414 objetos, 24 luzes, 180 paredes, 28 regiões exploradas, 8 visíveis e 12 pinceladas manuais): mediana/p95 com névoa **15,3/25,5 ms**, `drawFog` médio **13,352 ms**, 840 redesenhos da cena.
- Stage 5, perfil denso de névoa (444 objetos, 24 luzes, 120 paredes, 100 regiões exploradas, 36 visíveis e 64 pinceladas manuais): mediana/p95 **54,1/62,6 ms**, média **56,550 ms**, `drawFog` médio **53,232 ms**, 2.880 redesenhos da cena.
- Stage 5.5, perfil representativo (100 assets, 24 luzes, 180 paredes, 28 regiões exploradas, 8 visíveis e 12 pinceladas manuais): mediana/p95/p99 **12,6/14,2/24,0 ms**, `drawFog` médio **10,893 ms**, 1.064 redesenhos.
- Stage 5.5, perfil denso (250 assets, 48 luzes, 260 paredes, 80 regiões exploradas, 24 visíveis e 40 pinceladas manuais): mediana/p95/p99 **40,0/47,3/63,2 ms**, média **41,050 ms**, `drawFog` médio **37,553 ms**, 2.204 redesenhos.

Os dois benchmarks densos usam fixtures diferentes e seus resultados não devem ser comparados como uma medição A/B; ambos excedem o orçamento aproximado de 16,7 ms. A variação confirma que a cauda de desempenho da névoa continua sem resolução demonstrada. As medições históricas desta avaliação permanecem como registros de suas respectivas execuções, não como a linha de base atual.

**Conclusão atualizada:** o fluxo principal do gerenciador, caminhos e reabertura foi exercitado, e a suíte está verde, mas a Etapa 6 continua incompleta. A pendência de desempenho denso da névoa persiste; a migração de terreno/borracha e qualquer cache de produção seguem deliberadamente adiados até haver comparação controlada, equivalência e ganho mensurável.

## Continuação controlada de renderer e tiles (21/10/2026)

Esta seção atualiza a avaliação anterior, que não incluía a autorização de desenvolvimento da Etapa 6 nem as mudanças e medições abaixo. O projeto foi auditado no diretório de trabalho atual, sem metadados Git disponíveis; por isso não há hash de commit. Foram relidos os documentos de próximos passos, performance, estabilidade de memória e avaliação da Etapa 5.6. Canvas 2D, formato persistido, iluminação e caminho de exportação foram preservados.

### Decisões técnicas e mudanças

- A iluminação e a névoa continuam com estados e máscaras separados. O cache de obstáculos limitado ao `renderMap` já compartilha geometria de bloqueio entre composições aninhadas; não foi criada uma segunda camada de cache nem compartilhado estado de exploração com iluminação.
- `renderer.js`: caminhos `Path2D` transitórios são preparados uma vez por composição para reutilizar a mesma geometria explorada/visível; a decodificação RLE de tiles é restrita ao retângulo de tiles do viewport. A existência global de exploração é verificada com saída antecipada, preservando o escurecimento do viewport quando os tiles explorados estão fora da tela. O fallback sem `Path2D` foi comparado pixel a pixel. Não há nova imagem persistente ou mudança no formato do projeto.
- `renderer.js`: o tamanho de tile do cache de viewport pode ser selecionado somente entre 128, 256 e 512 px pela ferramenta de benchmark/testes; mudar o tamanho descarta os tiles antigos. A configuração de usuário/produção continua em 256 px e o cache continua desativado por padrão.
- `renderer-cache-benchmark.js`: matriz A/B passou a comparar os três tamanhos com o renderer direto, usando cenas simples, densas e complexas.
- `tests.js`: foram acrescentadas regressões para máscaras RLE fora do viewport, saída inalterada, ausência de redesenho de cena, uma única decodificação de máscara local, fallback sem `Path2D` e equivalência pixel a pixel dos tamanhos de tile. Os testes existentes continuam cobrindo mutação localizada, histórico, remoção, camadas, pan/zoom, descarte LRU e independência da exportação.
- `RENDERER-PERFORMANCE.md` e `RENDERER-NEXT-STEPS.md`: registram as condições, medições, limites e recomendação atualizados.

### Validação e medições atuais

- Suíte completa do navegador: **67/67 testes passaram**. O aviso não fatal do Chromium recomenda `willReadFrequently` para os readbacks de teste; nenhuma falha de renderer foi reportada.
- Matriz Stage 5.5: Windows x64, VS Code 1.142.0 / Electron 43.7.7 / Chromium 150.0.7871.250, viewport 960 × 640, mundo 2.400 × 1.800, zoom 0,55, três repetições, cinco warm-ups e 20 amostras por repetição. No perfil representativo com névoa, mediana/p95/p99 foi **12,9/16,2/19,3 ms**, com `drawFog` médio **10,845 ms** e 1.064 redesenhos em 76 chamadas medidas e de aquecimento. No denso, foi **40,5/48,6/52,6 ms**, com `drawFog` médio **37,686 ms** e 2.204 redesenhos. As fases são inclusivas; os tempos não devem ser somados. Em relação à medição anterior, as diferenças são pequenas e não provam ganho estável. O perfil denso permanece bem acima de 16,7 ms por quadro.
- O cache de desenho com 128/256/512 px foi comparado contra Canvas direto, em 3 repetições de 5 aquecimentos + 20 quadros nas cenas simples, 1.500 traços e complexa. Para cenas simples, mediana estática foi **0,3 ms direto** versus **0,6/0,5/0,4 ms**; edição localizada foi **0,3 ms** versus **1,3/1,3/1,2 ms**. Para 1.500 traços, estático foi **4,7 ms** versus **5,8/5,4/5,2 ms**, e localizado **4,6 ms** versus **5,9/5,4/5,2 ms**. Na cena complexa, fora da elegibilidade do cache, a diferença foi pequena e mista. Tamanho 512 foi o menos desfavorável em algumas amostras, mas não superou consistentemente o renderer direto, sobretudo em edição localizada; por isso não foi adotado nem habilitado por padrão.
- A suíte confirmou imagem exata entre renderer direto e tiles nos três tamanhos. O caminho de exportação PNG permanece independente do cache de viewport.
- Matriz de assets: **44 fixtures**, 42 importações válidas e duas rejeições esperadas; 42 imagens decodificadas, estimativa de **139.874.304 bytes (133,3 MiB)** de backing RGBA, 5.656.576 bytes acima do alvo estimativo de 128 MiB. Após limpeza, os contadores controlados de imagens/canvas voltaram a zero; os três ciclos repetidos também terminaram em zero. A exportação PNG decodificou para 1.600 × 1.200. O benchmark levou 2.930 ms, mas uma amostra de cinco renders de assets teve p95 de 123,7 ms, portanto é insuficiente para caracterizar latência estável.
- A comparação da névoa foi limitada aos dados realmente disponíveis. A nova regressão de máscaras confirma o comportamento pixel a pixel e elimina trabalho para tiles fora da tela, mas a matriz densa de regiões vetoriais/strokes mantém o mesmo número de composições; a mudança não resolveu o custo geral.

### Estado real da migração e pendências

O renderer já tinha um caminho derivado de tiles para conteúdo vetorial simples de desenho, linhas e polígonos, restrito a viewport alinhado e opt-in. Esta execução o validou em 128/256/512 px, mas não o ampliou. Terreno texturizado, pintura com suavidade/ruído e apagamento parcial continuam no caminho Canvas de referência; os objetos vetoriais no projeto continuam sendo a fonte de verdade. Não foi alterado o histórico, persistência ou serialização. A suíte verifica edição localizada, undo/redo, remoção e restauração do cache existente, mas não constitui um teste de interação física ponta a ponta da borracha em todas as combinações de pincel.

Regressões preexistentes/bloqueios observados:

- O perfil denso da névoa continua excedendo o orçamento aproximado de 16,7 ms; a alteração não demonstrou ganho robusto de p95/p99.
- O cache de tiles permanece mais lento em muitas operações simples e localizadas, devido ao custo de coletar/serializar assinaturas; ativá-lo por padrão ou ampliar sua elegibilidade não é justificável.
- O incidente histórico de Out of Memory não foi reproduzido com o projeto/arquivos originais. A execução de assets é sintética e não mede memória total do processo, GPU ou decoder.
- Não foram medidos latência física do ponteiro, sessões prolongadas de edição/troca de projetos ou exportação estressada em um projeto real desta etapa.

**Conclusão:** a Etapa 6 não está concluída. A otimização limitada da névoa e os tamanhos experimentais de tile estão implementados e cobertos pelos testes, mas não há benefício geral de desempenho demonstrado. Próxima etapa recomendada: perfilar uma cena densa real e a entrada contínua com medições repetidas; não migrar terreno/borracha para tiles até reduzir o custo de assinaturas e provar equivalência, histórico, persistência e ganho mensurável em uma alteração isolada.

## Correção da iluminação em mapas novos (21/10/2026)

### Causa reproduzida

O projeto em branco começa com `lighting.enabled: false`. O gesto da ferramenta Luz criava e desenhava o marcador da fonte, mas não alterava essa configuração. O renderizador recebe esse estado como `includeLighting`; com ele desligado, omite a composição das fontes pontuais, embora seus marcadores continuem visíveis. O mapa de demonstração não reproduzia a falha porque `buildDemo()` já ativava a iluminação e configurava ambiente em 0,38. A diferença foi confirmada rastreando a inicialização e o caminho de renderização, e por teste de pixels em uma cena neutra; não foi uma falha de geometria nem de invalidação de cache.

### Correções implementadas

- A inserção de uma fonte em mapa sem iluminação ativa habilita o modo global na mesma operação de histórico da criação. Desfazer remove a fonte e restaura o estado global anterior; refazer restaura ambos.
- Projetos existentes/importados com fontes ativas e modo global desligado recebem diagnóstico explícito e uma ação para ativar a composição, sem sobrescrever silenciosamente a preferência persistida.
- `validateProject()` completa somente propriedades ausentes de iluminação/fontes legadas. O default global continua desligado em mapas antigos onde estava ausente ou explicitamente falso.
- A ajuda da ferramenta Luz explica o comportamento de mapas novos e o diagnóstico para projetos existentes.
- A suíte testa a oclusão comparando a mesma luz vermelha antes/depois da parede; a comparação anterior cruzava cores diferentes e não isolava a sombra.
- A comparação PNG com renderização de referência permite diferença de até um nível por canal, observada em arredondamento do gradiente do Canvas; dimensão, iluminação, sombra e amostras nas fronteiras continuam verificadas.
- Foi acrescentado teste para aceitar os extremos de mosaico 128 e 2.048 px e recusar 127 e 2.049 px.

Arquivos alterados nesta correção: `wwwroot/index.html`, `wwwroot/src/app.js`, `wwwroot/src/model.js`, `wwwroot/src/tool-help.js` e `wwwroot/src/tests.js`. Não foram adicionadas dependências nem alterados o renderer Canvas 2D, PixiJS experimental, formato persistido ou os algoritmos de oclusão/fog.

### Verificação funcional e regressão

- A suíte local do navegador passou **74/74 testes**, incluindo luz pontual em mapa recém-criado, cor, alcance, intensidade, movimento/remoção da fonte, câmera, parede, migração de campos legados, iluminação dia/noite, luz e sombra no PNG, validação dos limites de mosaico e regressões existentes de portas, janelas, névoa, histórico e assets.
- Na UI, um mapa vazio recém-criado começou com o modo global desligado e a mensagem de orientação; inserir a primeira luz ativou a composição. A leitura central mudou de `[98,118,78]` sem luz para `[211,162,93]` com luz; pontos próximos/distantes mostraram gradiente (`[89,86,61]` e `[47,54,43]`). O teste automatizado usa fundo neutro para isolar o contraste.
- Após salvar e reabrir esse mapa, modo, mensagem e amostras permaneceram iguais. Em uma importação com luz ativa e modo global desligado, a UI exibiu o diagnóstico e o botão; ativá-lo produziu a cor azul da fonte.
- No mapa de demonstração, alternar a composição mudou **972.572 canais RGB**, com diferença máxima de 131, e a restauração deixou as duas fontes ativas. Em outro mapa em branco criado depois da demonstração, desfazer/refazer a primeira luz alternou corretamente o modo global.
- A alteração manual de alcance atualizou a imagem sem trocar ferramenta. A UI informou sucesso de exportação para PNG de **700 × 500**; a regressão automatizada decodificou o PNG e comparou-o ao Canvas integral, com diferença máxima de um nível por canal. A automação não inspecionou o arquivo baixado pela interface; as verificações de bytes/dimensões são feitas pela suíte de exportação.
- As regressões geométricas existentes continuam verificando paredes, portas abertas/fechadas e passagens de luz em janelas. O novo teste de sombra confirmou redução de iluminação atrás de parede.

### Benchmark antes/depois

Foi executada novamente a matriz Stage 5.5 no mesmo perfil determinístico: Windows x64, VS Code 1.142.0 / Electron 43.7.7 / Chromium 150.0.7871.250, mundo 2.400 × 1.800, viewport 960 × 640, zoom 0,55, cinco aquecimentos e três repetições de 20 amostras por perfil. É tempo síncrono de submissão Canvas durante pan simulado, não conclusão da GPU, memória total ou latência de entrada.

| Perfil | Referência histórica mediana/p95/p99 (ms) | Após correção mediana/p95/p99 (ms) |
|---|---:|---:|
| 100 assets, 24 luzes, 180 paredes, 28 regiões exploradas, 8 visíveis e 12 strokes de névoa | 12,9 / 16,2 / 19,3 | 12,8 / 16,2 / 26,9 |
| 250 assets, 48 luzes, 260 paredes, 80 regiões exploradas, 24 visíveis e 40 strokes de névoa | 40,5 / 48,6 / 52,6 | 40,7 / 47,8 / 52,3 |

Também foram medidos perfis sem névoa: 24 luzes sem paredes, **0,8 / 1,2 / 1,4 ms**; 24 luzes e 180 paredes, **1,7 / 3,0 / 3,2 ms**. Os perfis com névoa densa permanecem muito acima de 16,7 ms. Como esta correção altera integração/UI e não o renderer, estes números são uma verificação de não-regressão, não evidência de ganho; a variação de p99 do perfil representativo impede alegar melhoria. O perfil denso continua bloqueado pela composição da névoa.

### Auditoria delimitada e pendências

- A criação, abertura, importação e carregamento da demonstração limpam/inicializam caches e estados transitórios; a assinatura automática da névoa também é reiniciada. O autosave verifica geração e ID do projeto antes e depois de persistir, evitando aplicar um timer antigo ao projeto novo. Não foi reproduzida alteração cruzada entre projetos.
- As dimensões lógicas continuam limitadas a 100.000 px por lado, sem teto fixo de 32 megapixels. O limite lógico não valida viabilidade prática; mapas acima de 200 milhões de pixels pedem confirmação na exportação. Nenhuma dimensão extrema foi alocada.
- PNG usa mosaicos transitórios e scanlines em `CompressionStream`, mas o Blob final ainda precisa caber nos recursos do navegador. Falta `CompressionStream` ou falha de montagem gera erro explícito. Não há cancelamento nem gravação direta em arquivo via streaming; essas limitações estão descritas no `README.md`.
- A cache de oclusão/visibilidade já possui invalidação por dependências e limite de entradas; a regressão de mover parede continua passando. Não foi alterada nem expandida. A suíte existente cobre assets alfa e fallback de geometria; não foi feita nova sessão prolongada de troca de mapas nem reproduzido o incidente histórico de OOM.
- A avaliação anterior de assets continua sendo evidência de ciclo controlado, não um limite de memória do processo. Esta correção não adiciona recursos gráficos persistentes e as mudanças de projeto já limpam o cache transitório.
- As aproximações conhecidas permanecem: junções geométricas complexas, espessura simplificada, amostragem alfa até 64 × 64, fallback retangular, sombras 2D e máscara automática de névoa em células de 8 px. Não foram ampliados caches nem alteradas semânticas de névoa, exploração ou objetos.

### Matriz de prioridades e decisão de etapa

- **P0 iluminação:** corrigido e coberto pelos testes e fluxos manuais descritos acima.
- **P0 consistência/persistência:** criação, importação, salvar/reabrir e defaults legados foram exercitados; teste manual de um arquivo legado real não estava disponível, mas a migração correspondente é coberta por fixture.
- **P0 exportação:** luz/sombra decodificadas e limites 128–2.048 px passam; não foi tentado exportar dimensões extremas.
- **P1 desempenho:** não resolvido. O perfil denso ainda mede mediana 40,7 ms e p95 47,8 ms, com 80 regiões exploradas, 24 visíveis e 40 strokes. Sem reprovação nova de invalidação ou defeito geométrico além da causa de ativação.
- **P1 memória/ciclo de vida:** nenhum vazamento foi reproduzido nesta validação; sessão prolongada e OOM original permanecem sem verificação conclusiva.
- **P2:** cancelamento/streaming de arquivo, maior precisão geométrica, silhuetas, tiles derivados de terreno e rasterização do apagador permanecem adiados.

**A Etapa 6 continua incompleta** por desempenho denso de névoa e validações prolongadas não realizadas. A correção da luz remove o bloqueio P0 reproduzido, mas não autoriza declarar toda a Etapa 6 concluída. A Etapa 7 pode iniciar sua investigação controlada somente mantendo essa pendência explícita e usando os critérios e a linha de base documentados em [ETAPA-7-PLANO-DE-VALIDACAO.md](./ETAPA-7-PLANO-DE-VALIDACAO.md).

## Etapa 6.5 — cache derivado de terreno e exportação escalada (21/10/2026)

Esta continuação atualiza a limitação anterior que dizia não haver tiles compostos de terreno. A mudança é restrita ao caminho de renderização normal; não migra nem achata os dados persistidos.

### Resultado implementado

- `project.objects` continua como fonte de verdade editável, serializada e usada pelo histórico. Projetos existentes não recebem migração nem guardam imagens auxiliares de tiles.
- O renderer mantém uma LRU transitória de tiles de terreno alinhados ao mundo, com 512 unidades por lado e orçamento estimado de 48 MiB. Os tiles são compostos a partir dos strokes autoritativos e reconstruídos após descarte.
- A cache só é elegível quando a ordem da camada de fundo pode ser preservada (strokes ao final da camada); durante edição/translação elegível, em zoom não suportado e na exportação, há fallback vetorial. Mudanças confirmadas, undo/redo, alterações de camada e substituição de assets invalidam tiles conforme sua dependência.
- O apagamento continua recortando os strokes e usando o histórico existente; a composição em pixels é derivada e não apaga camadas adjacentes.
- Exportação PNG recebeu fatores 1×–4× e tamanho de mosaico de 128–2.048 px. A dimensão final é exibida antes da execução, a rasterização é repetida no fator de saída, há progresso por banda e cancelamento explícito. A exportação não depende da câmera ou da cache derivada da viewport.

### Evidências e limites

- Suíte completa do navegador: **78/78 testes passaram**, incluindo pixels do terreno cacheado, reconstrução/invalidação regional, memória estimada, dimensões PNG em 1×–4× e cancelamento.
- A/B intercalado no Chromium 150.0.7871.250 / Electron 43.7.7: cena sintética com 500 strokes, viewport 960 × 640 e zoom 0,55. Renderer vetorial direto: mediana/p95/p99 **5,0/5,6/6,3 ms**; tiles quentes: **0,1/0,2/0,2 ms**, com 40 amostras por caminho. O índice de cena foi preparado uma vez e reutilizado 99 vezes; o caminho quente cacheado não percorreu nem desenhou o sufixo de strokes. Durante o A/B, foram reconstruídos 20 tiles, registrados 722 hits e 574 interseções stroke/tile rasterizadas; 20 tiles residentes estimavam 28.277.552 bytes, abaixo do alvo de 48 MiB. Trata-se de custo síncrono de submissão Canvas em terreno estático elegível, não de latência física nem de ganho geral em pintura, borracha, fog ou cenas completas.
- A diferença visual da fixture macia cacheada foi limitada pelo teste a no máximo um nível por canal e menos de 0,1% dos canais; não é igualdade pixel a pixel para todo tipo de pincel.
- A interface foi exercitada em mapa temporário: exportação real em 4× reportou **5.600 × 4.000 pixels (1,6 MB)**. O projeto criado para essa verificação foi removido depois. Isso não prova a viabilidade de saídas extremas, nem elimina limites de Blob/memória do navegador.
- Tiles são derivados e não sobrevivem a reinício; após salvar/reabrir, são reconstruídos dos strokes. O limite de 48 MiB cobre a estimativa do cache de terreno, não o processo. Testes físicos prolongados de pincel/borracha, sequência de centenas de undo/redo, trocas repetidas de projetos com tiles residentes e benchmark denso de fog permanecem pendentes.

**Conclusão:** a otimização está implementada com fallback e cache limitado e apresenta redução grande no caso estático sintético avaliado. A etapa não está concluída: o custo alto da névoa densa continua em aberto, e os ensaios prolongados de ciclo de vida e interação real não foram feitos. Ver [RENDERER-PERFORMANCE.md](./RENDERER-PERFORMANCE.md) para metodologia e métricas completas.

## Fechamento de caminhos raster livres e edição Bézier (22/10/2026)

Esta entrega fecha a persistência dos novos caminhos livres em raster e a pendência de edição posterior das curvas Bézier. O objeto livre guarda seus pontos originais e PNGs imutáveis em tiles de 512 × 512; Bézier e caminhos legados continuam vetoriais. Acabamento e redimensionamento regeneram a superfície livre, e movimento/rotação reaproveitam os tiles. No modo Bézier, o usuário pode arrastar âncoras ou alças de entrada/saída; os controles explícitos são persistidos em coordenadas normalizadas no próprio objeto, sem mudança da versão do formato. Curvas anteriores sem alças explícitas preservam a suavização automática. O renderer e a exportação usam o raster livre quando decodificado, com fallback vetorial durante o carregamento.

### Verificação final

- Suíte completa no Chromium integrado: **80/80 testes passaram**. Inclui persistência/validação de alças Bézier explícitas, compatibilidade com curvas automáticas, caminho livre atravessando a fronteira de tiles, serialização/reabertura, limites, comparação de pixels com tolerância explícita, histórico, acabamento e exportação 2×.
- O teste integrado grava e reabre pelo IndexedDB um projeto com tiles de terreno, asset, caminho livre rasterizado, caminho Bézier e metadados de noise pattern; a exportação é feita após reconectar ao banco.
- Validação manual no editor: criação de estrada livre, alteração de acabamento, salvamento e reabertura; a estrada permaneceu visível. O mapa temporário usado no smoke test foi excluído após a verificação.
- Validação manual de Bézier: seleção da curva, arraste de uma alça e de uma âncora, indicação de edição concluída e confirmação de undo/redo. Limites de escala e persistência das alças também são cobertos pela validação de modelo.
- Os limites e as diferenças de composição Canvas observadas estão descritos em [RENDERER-PERFORMANCE.md](./RENDERER-PERFORMANCE.md); não foi realizado benchmark amplo de caminhos ou teste prolongado de memória.

Este fechamento **não declara a aplicação nem a Etapa 6 integralmente concluídas**. Permanecem grafo topológico/editável de conexões de paredes, artefatos de iluminação em junções complexas e validação prolongada de desempenho/memória. A névoa de guerra foi removida do produto; medições históricas de desempenho da névoa são contexto legado, não uma funcionalidade atual.

## Revisão visual dos presets de pincel (22/10/2026)

A galeria `/brush-preview.html` foi inspecionada no Chromium integrado sem noise pattern e com pattern Erosão, usando as mesmas trajetórias, opacidade 0,8 e zoom 1. Os oito estilos são distinguíveis: borda definida, suavização, contorno orgânico, granulação de giz, pontos granulares, marcas dispersas, textura e borda irregular. A verificação foi repetida nos tamanhos mínimo 4, usual 22 e máximo 48.

No tamanho mínimo, o preset Disperso produzia marcas muito pequenas e de baixo contraste, dificultando perceber a pintura. O raio mínimo foi aumentado de 0,6 para 0,9 px e a opacidade-base das marcas ao longo do traço de 0,5 para 0,68, mantendo o espaçamento e a separação visual. O caso de clique único recebeu o mesmo raio mínimo. Um teste de regressão exige pelo menos 80 pixels alterados no tamanho 4, em relação à cena vazia.

A inspeção visual é uma checagem funcional de legibilidade em uma configuração de navegador, não uma aprovação artística, validação em outros navegadores ou avaliação de toda combinação de zoom, textura e hardware. O renderer e as amostras permanecem os mesmos; renderização e estimativa de buffers na galeria são medidas locais, não um benchmark de memória total.

## Auditoria pré-Etapa 7 e correção da borracha vetorial (28/10/2026)

Esta entrada registra o estado observado no código e nos testes executados nesta data. As avaliações anteriores permanecem como histórico de suas versões; suas contagens e medições não representam esta execução. A Etapa 7 não foi iniciada.

### Inventário auditado

| Sistema | Estado nesta auditoria | Evidência ou pendência |
|---|---|---|
| Modelo, camadas e migrações | Implementado e validado nos casos da suíte | `model.js` mantém `formatVersion: 3`, valida camadas, projetos, assets, tiles de terreno e rasters de caminhos. Não foi feita uma campanha com projetos reais de quota extrema. |
| Geometria Bézier de paredes | Implementada; validação incompleta de material/performance | `wall-geometry.js` fornece achatamento adaptativo e `renderer.js` desenha material sobre uma faixa estrutural limitada por alpha. Regressões existentes cobrem junções agudas, asset transparente e exportação em bandas; não há comparação aprovada com referência artística. |
| Estradas e rios | Implementados por objeto; união visual não implementada | O renderer compõe cada objeto de caminho separadamente. A sobreposição de caminhos semitransparentes foi reproduzida com acumulação de cor (detalhes abaixo). |
| Apagador vetorial geral | Defeito de escopo corrigido e regressão adicionada | O primeiro ponto do gesto apagava os traços elegíveis em camadas visíveis, mas as amostras seguintes passavam o ID da camada ativa. A correção remove o filtro de camada para a borracha geral; a borracha específica de terreno permanece limitada à camada escolhida. |
| Terreno raster e histórico | Implementados; limites operacionais conhecidos | Tiles PNG persistidos são substituídos após rasterização temporária; o histórico compartilha referências imutáveis e mantém até 100 entradas. Não há compactação nem descarte por orçamento de memória; quota cheia e sessões longas continuam sem ensaio. |
| Exportação PNG | Implementada e coberta em escala/mosaicos | Renderiza do documento, fora da câmera/cache da viewport, libera canvases temporários em `finally`, aborta compressor em erro/cancelamento e informa falha de Blob. As estimativas de 384/768 MiB são guardas heurísticas, não disponibilidade garantida de memória. |
| Iluminação e oclusão | Implementadas como aproximações 2D | As regressões de paredes/aberturas/oclusão passam. Não há grafo topológico completo; silhuetas complexas e sombras sem altura real continuam aproximações. |
| Noise patterns | Validação estrutural implementada; validação artística incompleta | Manifesto, caminho local, cabeçalho/canais PNG, dimensões, cache e transparência em intensidades altas são testados. Não houve revisão artística completa em múltiplos navegadores. |
| Assets e memória | Ciclo controlado documentado; estabilidade geral não comprovada | Assets ativos ficam fixados mesmo quando a estimativa de cache excede 128 MiB. Isso evita churn, mas não limita memória total do processo; OOM original e sessão prolongada não foram reproduzidos nesta auditoria. |
| Operação offline e ferramentas | Implementadas | O runtime portátil respondeu como Node 22.23.4; `tools/scripts/check-js.cmd` passou. A aplicação não ganhou dependências de runtime. |

### Defeito corrigido: apagamento vetorial entre camadas

O fluxo no `app.js` chamava o apagador sem camada no ponto inicial, mas enviava `interaction.layerId` nas amostras seguintes. Como essa propriedade era a camada ativa, um gesto iniciado sobre traços em mais de uma camada podia deixar segmentos residuais nas camadas não ativas.

A geometria foi isolada em `wwwroot/src/stroke-eraser.js` e agora aplica a regra de escopo no helper: o apagador geral varre todas as camadas visíveis e desbloqueadas; o apagador do pincel de terreno continua restrito à camada recebida. O helper usa limites rotacionados do objeto para a triagem e o ponto inverso compartilhado de `geometry.js` para reconstruir fragmentos no sistema local do objeto. O modelo continua sendo a fonte dos dados, sem superfície de cache nova.

O teste `borracha vetorial remove o gesto em camadas visíveis e preserva pixels, histórico e PNG` usa duas camadas, remove o meio de dois traços, verifica que os fragmentos externos persistem, desfaz/refaz, serializa/reabre e compara pixels amostrados da viewport com a exportação PNG. Isso valida o resultado final automatizado, não o movimento físico contínuo nem a transição visual enquanto a rasterização assíncrona de terreno está em curso.

### Defeito reproduzido ainda aberto: união de rios e estradas

Uma sondagem de pixels no Chromium criou duas estradas da mesma camada, cruzadas, com preenchimento `#b08050`, alpha 0,5 e borda desligada. No centro do cruzamento, uma estrada isolada produziu `[196,170,144]`; as duas sobrepostas produziram `[185,147,109]` sobre o mesmo fundo opaco. A diferença confirma acúmulo de alpha/cor em caminhos independentes, não apenas uma impressão visual. O código aplica cada caminho em ordem de objeto com `source-over`; não existe superfície/união por componentes conectados.

**Este defeito continua reproduzível e não foi corrigido.** Ainda faltam a composição de superfícies conectadas por tipo, o tratamento de caminhos rasterizados e Bézier em conjunto, uma regra documentada para materiais/estilos diferentes e regressões de T, cruzamentos, separação física, desfazer/refazer e exportação. A suíte valida curvas e lagos individuais, mas não comprova união visual entre objetos independentes. A documentação vigente não define essa união como dependência formal da Etapa 7; por isso, para a decisão desta auditoria, ela é uma pendência cartográfica de prioridade alta, mas não um bloqueio geral à investigação independente de iluminação/renderização. Não se deve apresentar caminhos sobrepostos como já unidos, e uma etapa futura que altere caminhos deve tratar este defeito como gate da sua própria saída.

### Parede texturizada e medidas de desempenho

O renderer preserva um traço estrutural contínuo e compõe segmentos de material dentro de uma superfície temporária limitada pelo alpha estrutural. As regressões existentes detectam vazamento da textura em junções agudas, corpo estrutural com asset transparente e consistência de PNG em bandas; permanecem sem comparação com uma imagem de referência fornecida pelo usuário e sem validação de interação física. A geometria de faixa/bevel em `wall-geometry.js` não substitui a composição estrutural existente.

Foram feitas medições locais reproduzíveis no Chromium 150.0.7871.250 / Electron 43.7.7, Windows x64, viewport 960 × 640 e mundo 2.400 × 1.800. Cada render usa cinco aquecimentos e 30 amostras. São tempos síncronos de submissão Canvas, não latência do ponteiro nem conclusão da GPU:

| Cenário | Mediana | p95 | Observação |
|---|---:|---:|---|
| 100 paredes Bézier com textura procedural | 15,4 ms | 20,4 ms | Renderização de viewport; a culling espacial deixa parte dos objetos fora do quadro. |
| 100 caminhos curvos com textura procedural | 1,9 ms | 2,5 ms | Estradas/rios em geometria determinística. |
| 100 strokes em duas camadas, 10 amostras de borracha por execução | 0,8 ms | 2,0 ms | Apenas cálculo/fragmentação JavaScript em 30 execuções; exclui renderização, rasterização de terreno e entrada física. |

Esses valores são uma linha de base desta execução, não uma comparação antes/depois nem garantia de desempenho geral. A diferença entre o custo da parede e o dos caminhos justifica medir de novo qualquer mudança na tesselação/segmentação de paredes antes de alterar a amostragem.

### Verificação atual e decisão

- `tools/scripts/check-js.cmd`: passou após a correção.
- `/tests.html` no Chromium integrado: **95/95 testes passaram** nesta revalidação. Além do apagamento mult camada, caminhos persistidos, mosaicos, iluminação e terreno, foi testado o limite de 100 snapshots com 130 operações e a migração de um projeto v1 salvo como dado legado no IndexedDB, fechado/reaberto e validado; a migração preserva a parede e remove apenas os campos legados previstos.
- O editor anuncia quando o histórico alcança 100 ações que, ao continuar, as mais antigas deixam de estar disponíveis para desfazer. O estado-limite é testado no helper; a mensagem de interface não tem teste automatizado de leitor de tela.
- O teste novo confirma pixels após conclusão, reabertura e exportação. Não foram simulados arraste físico contínuo, aba recarregada com projeto real, armazenamento cheio ou sessão prolongada de troca de assets.
- O teste de PNG verifica conteúdo persistido, dimensões e regiões amostradas; não aloca limites máximos nem mede memória total do processo.

## Revalidação de prontidão para a Etapa 7 (28/10/2026)

Esta revalidação diferencia as evidências executadas agora de resultados de etapas anteriores. Não iniciou funcionalidades centrais da Etapa 7. A versão atual do plano de Etapa 7 identifica-se como histórica/superada porque descrevia névoa de guerra, removida do produto; as antigas medições e gates baseados em fog não são tratados como estado atual. A documentação não contém um gate ativo e versionado que substitua integralmente esse protocolo. Essa lacuna impede uma certificação formal de liberação até que o escopo e os critérios vigentes da próxima etapa sejam confirmados, mas não é evidência de corrupção ou defeito executável.

### Matriz de prontidão

| Funcionalidade | Estado real de implementação | Risco identificado | Evidência/teste atual | Correção necessária | Critério objetivo de aprovação | Gate Etapa 7 |
|---|---|---|---|---|---|---|
| Modelo, limites e migração | Implementados; v1/v2 são normalizados para v3 | Projetos no limite de quota/número máximo não foram exercitados com armazenamento cheio | 95/95; migrações unitárias; projeto v1 legado salvo, conexão IndexedDB fechada/reaberta e dados não legados preservados | Nenhuma correção demonstrada necessária; testar falha real de quota num banco descartável antes de alterar persistência | Reabrir projeto sem perda fora dos campos legados explicitamente removidos; falha de gravação mantém a última cópia válida | **Aprovado com risco** |
| Persistência real e exportação após reabertura | Implementadas via IndexedDB; teste integrado cobre terreno, assets, parede e caminhos | Ainda não é recarga completa da página/editor nem projeto real do usuário | Teste `IndexedDB real reabre tiles, assets, caminhos e exporta após nova conexão`; gravação abortada não cria registro parcial; exporta 2× após nova conexão | Nenhuma correção demonstrada necessária | Projeto reaberto valida e exporta conteúdo/pixels esperados; transação abortada não deixa estado parcial | **Aprovado no escopo automatizado** |
| Histórico e payloads imutáveis | Até 100 snapshots; referências a payloads são compartilhadas | O histórico anterior ao centésimo snapshot deixa de ser desfazível; operações pesadas não foram submetidas a carga longa | Novo teste faz 130 operações, confirma 100 entradas/estado-limite e undo/redo nos estados retidos; teste existente verifica compartilhamento de assets | Aviso na UI ao atingir 100 ações implementado; sem compactação até medir carga pesada | Últimos 100 estados desfazem/refazem na ordem, o limite é anunciado e o projeto atual permanece intacto | **Aprovado com risco operacional** |
| Terreno raster e borracha | Tiles PNG persistidos; caches derivados reconstruíveis; borracha vetorial mult camada corrigida | Transição visual durante rasterização e arraste físico contínuo não foram exercitados | Suíte verifica reconstrução/invalidação, apagamento quadrado, pixels, histórico, reabertura e PNG | Nenhuma mudança ampla de cache; executar teste de gesto físico e apagamento em projeto longo | Após apagar, viewport, estado reaberto e exportação concordam; pixels fora da máscara permanecem iguais | **Aprovado no escopo automatizado; interação pendente** |
| Rios e estradas | Livres rasterizados e Bézier vetoriais continuam editáveis por objeto; união geométrica não existe | Sobreposição semitransparente acumula cor/opacidade; fixture anterior mediu `[196,170,144]` isolado contra `[185,147,109]` no cruzamento | Curvas/lagos individuais e rasterização testados; a união entre objetos independentes não é | Manter como prioridade cartográfica; implementar união por tipo apenas com preservação geométrica, histórico e regras de estilos | Cruzamentos/T/finais conectados sem costuras ou alpha duplicado; separados e tipos diferentes permanecem separados; viewport/exportação concordam | **Não bloqueia a Etapa 7 genérica; bloqueia declarar união concluída** |
| Paredes linha/Bézier/polígono | Geometria e materiais persistidos; cobertura estrutural limita textura | Referência artística externa e arraste físico não disponíveis; junções 2D continuam aproximadas | Testes de geometria aguda, asset transparente, aberturas, histórico e exportação por bandas | Nenhuma reescrita; manter comparação de imagem para mudanças de geometria | Sem vazamentos/lacunas nos fixtures e pixels compatíveis entre viewport/PNG dentro das tolerâncias existentes | **Aprovado funcionalmente; fidelidade artística não verificada** |
| Exportação PNG | Independente da câmera/cache viewport; bandas com bleed, cancelamento e liberação de canvas | Falha de quota/Blob do navegador não foi injetada; picos reais de memória não são conhecidos | Suíte 95/95; harness progressivo executado agora em 1.400×1.000, 2.400×1.800, 8.200×1.200 e 256×8.200; dimensões/bandas corretas e comparações de pixels amostrados com delta máximo 0; viewport tiles permaneceram 0 | Revogação da URL temporária agora ocorre em `finally`, inclusive se configurar/clicar o link falhar; manter injeção de falha Blob/quota como teste futuro | Dimensões escolhidas e pixels de fronteira/reference coincidem; cancelamento/falha não retorna sucesso nem altera projeto | **Aprovado nos cenários executados; falha de Blob não injetada** |
| Iluminação, oclusão e sombras | Aproximações 2D com cache limitado; sem topologia completa | Junções complexas, fallback retangular e sombras sem altura são limitações conhecidas, não corrupção demonstrada | Testes de segmentos, portas/janelas, fallback e PNG; este turno não repetiu benchmark do renderer | Nenhuma alteração necessária para esta auditoria; qualquer mudança futura requer fixture visual e benchmark comparativo | Estado de portas/luzes após edição e exportação corresponde ao modelo; limites/fallbacks são informados | **Aprovado para experimento controlado; sem gate de 3D** |
| Assets e ciclo de memória | Importação local, paginação e caches transitórios implementados | Alvo de 128 MiB é estimado e pode ser excedido por imagens ativas; OOM original desconhecido | Matriz atual: 44 arquivos, 42 válidos, 2 recusas esperadas, 5.568 ms; IndexedDB/reabertura/troca/3 limpezas; estimativa ativa 139.874.304 B (5.656.576 B acima do alvo), e decodificadores/canvas temporário retornaram a zero após limpeza | Nenhuma redução forçada que evicte imagens ativas; repetir com a biblioteca real e em sessão prolongada | Rejeições explícitas; zero canvas/import decode pendente após limpeza; ativos mantidos sem ciclos de evicção/decodificação | **Aprovado em fixture sintética; risco de memória residual** |
| Offline e ferramentas | Aplicação estática; sem dependência de Node para uso normal | Não houve captura de tráfego de rede em sessão offline real | Node portátil `v22.23.4`; verificação sintática passou; pesquisa no código da aplicação não encontrou dependências HTTP obrigatórias (URLs de namespace SVG e documentação vendorizada são falsos positivos) | Nenhuma mudança demonstrada necessária | Abrir, editar, persistir e exportar com recursos locais e sem solicitação remota obrigatória | **Aprovado por inspeção local; offline físico não verificado** |
| Gate e escopo ativo da Etapa 7 | Plano publicado está marcado histórico/superado; fog foi removida | Não há critérios correntes versionados para atestar dependências/release da Etapa 7 | Auditoria documental; plano antigo mantém referências a fog e seus benchmarks | Atualizar o plano vigente com escopo e gates atuais antes de certificar a liberação | Cada dependência atual da Etapa 7 tem critério de teste, resultado e decisão explícitos | **Não verificado; bloqueia certificação formal** |

### Resultados desta execução

- Suíte em `/tests.html`, Chromium integrado (VS Code 1.143.1 / Chromium 150.0.7871.250 / Electron 43.7.7): **95/95 passaram**, `data-failed=0`.
- `tools/scripts/check-js.cmd`: passou. Runtime portátil local: `v22.23.4`.
- Harness PNG, uma execução, mosaico 1.024 px: 1.400×1.000 em 32,4 ms; 2.400×1.800 em 83,0 ms; 8.200×1.200 em 149,4 ms; 256×8.200 em 129,2 ms. Os quatro PNGs decodificaram nas dimensões esperadas, totalizaram as 8/15/10/65 bandas esperadas e apresentaram delta máximo de 0 nas amostras testadas. São tempos locais de uma execução, não uma comparação de performance nem limite garantido.
- Harness de assets, viewport 862×780: 44 fixtures, 42 importadas e duas rejeitadas conforme esperado; 1.600×1.200 exportada em 166.802 bytes. As 42 imagens referenciadas ficaram fixadas, estimando 139.874.304 bytes de RGBA; o excesso de 5.656.576 bytes acima do alvo aproximado de 128 MiB é intencional e não representa memória total do processo. Após limpar renderer e em três ciclos de repetição, decodificadores e canvases temporários voltaram a zero.
- `app.js` agora agenda a revogação da URL do PNG em bloco `finally`, para que erro ao configurar/clicar no link temporário também libere o recurso; a falha foi corrigida por inspeção do fluxo, mas não foi injetada em teste de navegador.
- Não houve benchmark de otimização nesta execução; os tempos acima são smoke/stress do estado atual. Nenhuma comparação antiga foi apresentada como medição atual.
- Arquivos alterados neste ciclo: `wwwroot/src/history.js` e `wwwroot/src/app.js` (limite/aviso do histórico e revogação da URL de download em falha), `wwwroot/src/tests.js` (carga do histórico e migração v1 real pelo IndexedDB), `README.md` e esta avaliação (resultados atuais), `docs/ASSET-MEMORY-STABILITY.md`, `docs/RENDERER-PERFORMANCE.md` e `docs/RENDERER-NEXT-STEPS.md` (atualização datada e marcação explícita do material histórico).

### Decisão de liberação

**Não certifico uma liberação formal da Etapa 7 nesta auditoria**, porque o plano vigente está explicitamente superado e não define o escopo/gate pós-remoção de fog. Isso não equivale a declarar um defeito de dados bloqueador: a suíte de persistência, migração v1 e exportação passou, e não foi reproduzida corrupção. Antes de iniciar funcionalidades centrais, os responsáveis pelo roadmap devem publicar/confirmar critérios atuais da Etapa 7 e mapear suas dependências aos testes da matriz.

Pendências que seguem **não bloqueadoras para uma investigação de iluminação/renderização independente**: união visual de estradas/rios (prioridade alta para edição cartográfica), interação física contínua, transição do apagamento raster durante gesto, quota cheia, sessão prolongada com a biblioteca real e falha forçada ao criar Blob. Mitigações: não usar união como funcionalidade concluída; manter renderer Canvas 2D e exportação por bandas; não evictar assets ainda referenciados; preservar mensagens explícitas de falha; executar as matrizes locais antes de qualquer alteração nas áreas correspondentes. A união passa a ser gate se a Etapa 7 incluir ou modificar caminhos.

Responsabilidade de acompanhamento por componente: renderer/caminhos para união e continuidade; editor/QA para gestos físicos e transição do apagamento; persistência/QA para quota e reabertura sob falha; exportação/QA para injeção de erro no Blob; responsável pelo roadmap para publicar os critérios correntes da Etapa 7. A matriz automatizada deve ser atualizada junto à mudança de cada componente.

# ATLAS — documentação mestre de implementações, arquitetura e roadmap

**Revisão:** 8 de novembro de 2026  
**Base de evidência:** código presente no workspace, `README.md`, relatórios de etapa e desempenho, checkpoints até o 062 e validação atual do incremento 6.4 em 08/11/2026.  
**Escopo:** consolidar estado e histórico; não altera código de produção nem substitui os relatórios especializados.

> **Como interpretar este documento.** “Confirmado no código” significa que a estrutura ou o comportamento foi encontrado nos módulos atuais. “Validado” significa que existe um resultado de teste ou de smoke documentado para o escopo indicado — não que todo o produto tenha sido validado. “Parcial”, “histórico”, “bloqueado” e “não determinado” preservam lacunas em vez de inferir conclusão. Tempos síncronos de Canvas não são FPS, latência física de entrada nem conclusão da GPU.

## Sumário

- [Parte I — Visão geral](#parte-i--visão-geral-do-projeto)
  - [1. Identificação do ATLAS](#1-identificação-do-atlas)
  - [2. Situação atual do desenvolvimento](#2-situação-atual-do-desenvolvimento)
- [Parte II — Arquitetura e código](#parte-ii--arquitetura-e-organização-do-código)
  - [3. Arquitetura atual](#3-arquitetura-atual)
  - [4. Estrutura dos arquivos](#4-estrutura-dos-arquivos)
  - [5. Fluxos principais](#5-fluxos-principais-do-aplicativo)
- [Parte III — Histórico](#parte-iii--histórico-das-implementações)
  - [6. Implementações por etapa e incremento](#6-implementações-por-etapa-e-incremento)
- [Parte IV — Sistemas](#parte-iv--sistemas-e-funcionalidades-existentes)
  - [7. Terreno e pintura](#7-terreno-e-pintura)
  - [8. Ruído e noise patterns](#8-ruído-e-noise-patterns)
  - [9. Renderer e desempenho](#9-renderer-e-desempenho)
  - [10. Caminhos, rios e estradas](#10-caminhos-rios-e-estradas)
  - [11. Paredes, aberturas e iluminação](#11-paredes-portas-janelas-e-iluminação)
  - [12. Persistência e histórico](#12-persistência-e-histórico)
  - [13. Importação, exportação e assets](#13-importação-exportação-e-assets)
- [Parte V — Problemas e dívida técnica](#parte-v--problemas-limitações-e-dívida-técnica)
  - [14. Problemas conhecidos](#14-problemas-conhecidos)
  - [15. Limitações atuais](#15-limitações-atuais)
  - [16. Dívida técnica](#16-dívida-técnica)
- [Parte VI — Futuro](#parte-vi--melhorias-e-implementações-futuras)
  - [17. Melhorias possíveis](#17-melhorias-possíveis)
  - [18. Roadmap](#18-roadmap-de-implementação)
  - [19. Próximas três ações](#19-próximas-implementações-concretas)
- [Parte VII — Validação](#parte-vii--testes-e-validação)
  - [20. Estado dos testes](#20-estado-dos-testes)
  - [21. Matriz de validação](#21-matriz-de-validação)
- [Parte VIII — Decisões e regras](#parte-viii--decisões-e-regras-de-desenvolvimento)
  - [22. Decisões arquiteturais](#22-decisões-arquiteturais)
  - [23. Regras para futuras implementações](#23-regras-para-futuras-implementações)
- [Apêndice A — Fontes e limites da consolidação](#apêndice-a--fontes-e-limites-da-consolidação)

---

# PARTE I — VISÃO GERAL DO PROJETO

## 1. Identificação do ATLAS

ATLAS é um editor desktop-local, executado no navegador, para criar mapas de RPG. O usuário cria, importa e edita documentos cartográficos no dispositivo. O aplicativo não requer conta, serviço remoto, CDN ou compilação em runtime. Os projetos, assets locais e prefabs são armazenados no IndexedDB.

### 1.1 Funcionalidades principais

- Gerenciador local de projetos: criação, busca, ordenação, reabertura explícita do último mapa, importação e exclusão com confirmação.
- Edição de mapa com dimensões, fundo, grade quadrada/hexagonal, snap, camadas e ferramentas de desenho.
- Ferramentas de seleção/área, câmera, pincel, linha, polígono, terreno, borracha, parede, porta, janela, luz, área de luz, carimbo, texto e biblioteca de prefabs.
- Pintura de terreno raster por pincel e entidades vetoriais por polígono; mistura inteligente de materiais e apagamento raster.
- Desenhos, linhas, polígonos, texto, imagens/tokens, carimbo, distribuição determinística de assets e prefabs.
- Caminhos livres rasterizados, curvas Bézier editáveis, rios e estradas com materiais, texturas, noise patterns e configurações de borda.
- Paredes poligonais/curvas, portas, janelas, conexões topológicas opcionais e edição de bloqueio de luz.
- Iluminação dinâmica, oclusão, áreas locais de luz e composição dia/noite.
- Histórico Undo/Redo, autosave local, importação/exportação de projeto JSON e exportação visual PNG.
- Bibliotecas offline de assets e noise patterns, ajuda contextual, páginas de testes e benchmarks.

### 1.2 Arquitetura e tecnologias

| Aspecto | Estado atual |
|---|---|
| Aplicação | HTML, CSS e JavaScript ES modules, sem framework obrigatório no caminho principal. |
| Servidor local | `Start-Atlas.ps1` / `Iniciar-ATLAS.cmd`; serve arquivos estáticos em localhost usando PowerShell. |
| Renderer de produção | Canvas 2D; o caminho principal é `renderMap` e a exportação é `renderFullMap` em `wwwroot/src/renderer.js`. |
| Renderer experimental | PixiJS local, opt-in por `?renderer=pixi`; PoC parcial, com fallback para Canvas. Não é renderer de produção. |
| Persistência | IndexedDB v3 com stores `projects`, `assets`, `prefabs` e `assetMetadata`; ele armazena o formato portátil v4 sem mudança de versão do banco. `localStorage` guarda somente preferências/identificadores auxiliares. |
| Formato portátil | JSON `.atlas.json`, `formatVersion: 4`; migra v1/v2/v3 e mantém PNGs de assets, terreno e caminhos embutidos em data URLs. |
| Testes | Suíte de navegador em `/tests.html`; verificação sintática em `tools/scripts/check-js.cmd`; páginas de benchmark separadas. |
| Dependências de runtime | APIs nativas do navegador, Canvas 2D, IndexedDB, `createImageBitmap` e `CompressionStream` para exportar PNG. O PixiJS está empacotado localmente. |

### 1.3 Estado geral e principais limitações

O editor principal está implementado e possui cobertura extensa, mas isso não equivale à conclusão das etapas de estabilidade ou de renderer. Canvas 2D continua sendo o único backend de produção integralmente funcional. O formato portátil v4 migra projetos v1/v2/v3; o IndexedDB permanece v3. Os testes não cobrem todo o espaço de projetos, navegadores, quota e memória física.

As pendências de maior relevância documentadas são:

1. A Etapa 7.4.0.3 permanece bloqueada por diferenças RGB residuais entre renderização direta e regional, sem tolerância aprovada, e validação visual manual incompleta.
2. O smoke operacional de 7.4.0.4 foi concluído na retomada: gesto real, Canvas 2D, Undo/Redo, salvar/reabrir e PNG validado. Download físico não foi confirmado; ver [auditoria 7.4.0](./ETAPA-7.4.0-AUDITORIA.md).
3. O perfil sintético atual de rio/estrada com 80 pontos encontrou render síncrono acima de 16,7 ms nas fases medidas, mas oito amostras e alta variabilidade não justificam otimização sem confirmar impacto no fluxo visual real.
4. A Ferramenta 4 da Etapa 7 foi aprovada em 07/11/2026 nos cenários verificados. Junções transparentes e com materiais diferentes preservam a composição das paredes individuais, com acúmulo/variação visível aceitos como limitações explícitas.
5. Não foi possível comparar os quatro noise patterns atuais com os PNGs históricos percebidos como referência.
6. O incidente original de Out of Memory não foi reproduzido; um caso distinto de churn de cache de imagens foi identificado e corrigido.

## 2. Situação atual do desenvolvimento

Legenda de evidência: **Confirmado** = código presente; **Validado** = teste/execução documentados para o escopo; **Parcial** = há validações ou limitações pendentes; **Bloqueado** = há gate explícito; **Não iniciado** = planejado sem implementação identificada.

| Área | Estado | Evidência e ressalva |
|---|---|---|
| Canvas 2D e ferramentas centrais | Confirmado; amplamente exercitado | `renderer.js`, `app.js`, suíte do navegador. A cobertura não substitui a matriz manual integral. |
| Projetos v4, migração e IndexedDB v3 | Confirmado; validado em cenários descritos | `model.js`, `storage.js`, `project-file.js`; quota cheia e falha física de disco não simuladas. |
| Terreno raster/mistura inteligente | Implementado; ferramenta 7.2 aprovada após correções | Tiles PNG persistentes e regressões 1×–4×. Avaliação artística multiplataforma e memória total não medidas. |
| Distribuição de objetos | Implementada; ferramenta 7.1 registrada como concluída | Planejador determinístico, prévia confirmável e operação única de histórico; seus resultados não aprovam a Etapa 7 como um todo. |
| Prefabs | Implementados e aprovados no escopo documentado | Store próprio; banco IndexedDB atual v3 (Prefabs introduzidos na versão 2); integração de destinos com o projeto v4. |
| Topologia de paredes | Ferramenta 4 aprovada com limitações visuais aceitas | Matriz L/T/cruzamento, espessuras, materiais, opacidade, aberturas, luz e PNG; mistura de materiais/transparência preserva a composição independente, sem promessa de superfície universalmente contínua. |
| Cache regional de terreno ruidoso (7.4.0.3) | Parcial e bloqueado | Cota rígida de 48 MiB, fallback de camada inteira e testes de pressão/exportação; deltas RGB sem decisão e inspeção manual incompleta. |
| Reuso do canvas na rasterização de caminhos livres | Incremento e smoke operacional concluídos no escopo exercitado | `path-raster.js`; gesto real, Undo/Redo, salvar/reabrir e PNG validado em origin isolado; download físico não confirmado. |
| Índice de junções sem paredes | Incremento implementado e testado | Bypass sem paredes e equivalência de pixels; medição sintética pequena e sem objetos visíveis. |
| Rios/estradas com ruído | Perfil atual complementar medido; nenhuma otimização iniciada | Fixture sintética 80 pontos; primeiro render, pan, zoom e preview, com cache bypass/editor pareados. Não mediu latência física; amostra insuficiente para otimização preventiva. |
| Culling, emendas/qualidade do ruído e otimizações adicionais | Parcialmente investigados ou planejados | Correções de emenda já existem; sua matriz completa e outras melhorias previstas continuam abertas. |
| PixiJS/WebGL | PoC opt-in, etapa 7.3 não aprovada para expansão | Diferença visual grande na fixture e desempenho inconsistente; não usar como substituto de Canvas. |
| Ferramenta 5 exportação local e integração futura | Concluída no escopo local em 08/11/2026; VTT/transferência remota não iniciados | PNG e prévia em bandas, pacote `.atlas-map.zip` contrato v1, destinos locais; smoke 1×–4×/3× e erros. Download físico e impressão física não observáveis. |
| Ferramenta 6 asset manager | Ferramenta 6 aprovada após os incrementos 6.1–6.4 | Metadados, busca/filtros/paginação, auditoria local e substituição somente no mapa aberto; `/tests.html` 175/175; schema v3 naquele fechamento, migrado depois para v4 pela Ferramenta 7. |
| Ferramenta 7 andares semânticos | Primeiro incremento funcional; **B — funcional com limitações** | Modelo/migração v4 e integração inicial do renderer/editor/PNG; UI de operações e matriz visual ainda incompletas. |
| Névoa de guerra / visão | Removida | Projetos legados descartam dados exclusivos de fog/vision; não é funcionalidade atual nem dependência futura. |

**Próxima prioridade recomendada:** completar a UI e os gates pendentes da Ferramenta 7 por incrementos. `backgroundFill` segue o escopo da camada após a migração; eventos v3 permanecem no andar original. Permanecem aprovados o formato v4, a migração v1–v3, `layer.order` como única ordem, isolamento de luz/oclusão e duplicação com remapeamento/preflight. O smoke de caminho livre e o perfil de rios/estradas são atividades independentes; 7.4.0.3 continua bloqueada e não impede o trabalho da Ferramenta 7.

# PARTE II — ARQUITETURA E ORGANIZAÇÃO DO CÓDIGO

## 3. Arquitetura atual

### 3.1 Modelo, geometria e cena

`model.js` define projeto, tipos lógicos de camada, defaults, limites e validação/migração. O documento mantém lista ordenada de camadas e objetos. `geometry.js` fornece conversões de câmera, snaps, bounds, interseções, curvas, segmentos espaciais e geometria de visibilidade. O renderer prepara uma cena derivada por projeto/revisão; esses índices e canvases são transitórios e não fazem parte do documento.

O documento possui seis tipos lógicos obrigatórios: `background`, `drawing`, `text`, `assets`, `occlusion` e `lighting`. A ordem global das camadas define a ordem visual. Camadas ocultas são excluídas do desenho e dos bloqueadores de luz; camadas bloqueadas ou ocultas não são destinos de edição válidos.

### 3.2 Renderização

`app.js` mantém o estado editável e encaminha projeto, assets e opções ao contrato de `renderer-interface.js`. `canvas-renderer.js` adapta o backend de referência para o contrato comum. `renderer.js` compõe fundo, camadas, objetos, padrões, terreno raster, paths, paredes, iluminação e overlays de editor em Canvas 2D.

`renderMap` renderiza o viewport transformado pela câmera. Seleção, previews, cursor, grade e marquee são opções da composição do editor. `renderFullMap` não usa a câmera nem as imagens do cache de viewport: recompõe o documento em coordenadas de mapa através de mosaicos/bandas limitados.

### 3.3 Terreno e rasterização

Terreno pintado é persistido como tiles PNG 512 × 512 em `project.terrainSurfaces`. `terrain-surface.js` rasteriza cada operação, substitui tiles afetados somente depois do sucesso e conserva superfícies por ordem/material. A renderização de viewport pode usar o cache transitório regional; a exportação lê os tiles persistidos. A rasterização de paths livres também guarda tiles PNG de 512 × 512 no objeto (`pathRaster`), além de conservar geometria de pontos no modelo.

### 3.4 Caminhos e paredes

Estradas/rios usam objetos de caminho com geometria livre ou Bézier, estilo e referências de assets/patterns. O fluxo livre recebe raster autoritativo opcional em PNG por tile; curvas permanecem editáveis vetorialmente por âncoras e tangentes. `wall-geometry.js` amostra curvas e constrói superfícies/malhas de parede; `wall-topology.js` mantém relações opcionais de nós, segmentos e aberturas vinculadas.

### 3.5 Iluminação

O canal atual é bloqueio de **luz**, não de visão. `light-occlusion.js` define elegibilidade e comportamento em lote. `renderer.js` deriva segmentos, contornos alfa para assets e polígonos de visibilidade; `geometry.js` contém consultas espaciais e interseções. Os caches de geometria/visibilidade são temporários, limitados e invalidados por alterações relevantes. Dia/noite e áreas locais de luz são composição Canvas 2D com aproximações 2D.

### 3.6 Persistência e histórico

`storage.js` encapsula transações IndexedDB. O banco atual é v3; a migração adiciona o store `assetMetadata` sem reescrever projetos/assets/prefabs. `project-file.js` serializa e lê JSON portátil v4. `model.js` normaliza versões 1 e 2 para v3 e migra v3→v4; `history.js` registra snapshots com limite de 100 operações na inicialização do app, compartilha referências de payloads imutáveis e trata tiles raster sem copiar cada payload inteiro em toda operação.

### 3.7 Importação, assets e UI

`asset-import.js` detecta formatos, valida dimensões, sanitiza SVG e produz PNG portável para formatos que precisam de rasterização. `asset-library.js` trata miniaturas, percorrimento, reconciliação de pastas e normalização de metadados. `app.js` conecta essas operações à biblioteca, às ferramentas e ao projeto.

### 3.8 Testes e benchmarks

`wwwroot/tests.html` carrega `wwwroot/src/tests.js` no navegador. Testes determinísticos cobrem modelo, geometria, renderização, persistência, histórico e PNG. Páginas separadas em `wwwroot/` executam benchmarks de renderer, equivalência, cache, assets e topologia. Resultados de benchmark devem ser interpretados com o ambiente, fixture, número de amostras e escopo; não são indicadores físicos de FPS por si só.

### 3.9 Diagrama de dependências

```mermaid
flowchart LR
  UI["index.html + styles.css"] --> APP["app.js — estado, ferramentas e interação"]
  APP --> MODEL["model.js — validação e migração"]
  APP --> HIST["history.js — undo/redo"]
  APP --> DB["storage.js — IndexedDB"]
  APP --> FILE["project-file.js — JSON portátil"]
  APP --> TERR["terrain-surface.js — raster de terreno"]
  APP --> PATH["path-raster.js — PNG de paths livres"]
  APP --> BACKEND["renderer-interface.js"]
  BACKEND --> CANVAS["canvas-renderer.js"]
  CANVAS --> RENDER["renderer.js — Canvas 2D"]
  RENDER --> GEO["geometry.js"]
  RENDER --> NOISE["noise-patterns.js"]
  RENDER --> TEX["texture-patterns.js"]
  RENDER --> WALL["wall-geometry.js"]
  WALL --> TOPO["wall-topology.js"]
  APP --> ASSET["asset-import.js + asset-library.js"]
  APP --> PREFAB["prefabs.js"]
  APP --> TESTS["tests.js / páginas de benchmark"]
  BACKEND -. opt-in parcial .-> PIXI["pixi-renderer.js"]
```

## 4. Estrutura dos arquivos

### 4.1 Módulos de produção

| Arquivo ou módulo | Responsabilidade | Funcionalidades principais | Dependências | Situação |
|---|---|---|---|---|
| `wwwroot/src/app.js` | Aplicação e interação | Inicialização, UI, ferramentas, eventos, autosave, bibliotecas, undo/redo, import/export | Quase todos os módulos do núcleo | Central e muito grande (~295 KB); principal concentração de estado/handlers. |
| `wwwroot/src/model.js` | Modelo e validação | Projeto v4, andares/camadas, defaults, limites, migrações v1–v4 | `png-validation.js`, `wall-topology.js` | Fonte normativa dos limites e da compatibilidade. |
| `wwwroot/src/floor-operations.js` | Operações atômicas de andar | Preflight, duplicação/exclusão, remapeamento topológico e fallback de navegação | `model.js`, `wall-topology.js` | Primeiro incremento v4; operações validadas em clone. |
| `wwwroot/src/geometry.js` | Geometria comum | Câmera, snaps, bounds, polígonos, curvas, índices espaciais e ray casting | Independente do app | Módulo compartilhado; usado também pela iluminação. |
| `wwwroot/src/renderer.js` | Renderização Canvas 2D | Viewport, objetos, terreno, patterns, iluminação, cache e PNG | `geometry`, `model`, noise, texturas, paredes | Renderer central (~212 KB); forte acoplamento de composição, cache e exportação. |
| `wwwroot/src/renderer-interface.js` | Contrato backend | Normalização de opções e validação da interface | Nenhum backend concreto | Implementado; contrato não torna o núcleo Canvas neutro. |
| `wwwroot/src/canvas-renderer.js` | Adaptador de produção | Encaminha viewport e export ao renderer Canvas | `renderer.js`, interface | Backend integral suportado. |
| `wwwroot/src/pixi-renderer.js` | PoC alternativa | Primitivas básicas, câmera, camadas e sprites | Bundle Pixi local e interface | Experimental e parcial; não promover sem gates visuais/performance. |
| `wwwroot/src/history.js` | Histórico de documento | Snapshots, Undo/Redo, retenção de referências de assets/tiles | Modelo de dados por convenção | Limite instanciado em 100 operações. |
| `wwwroot/src/storage.js` | IndexedDB | Projetos, assets e prefabs; transações | `prefabs.js` | Banco atual v3; armazena projetos v4; stores independentes. |
| `wwwroot/src/project-file.js` | Arquivo portátil | JSON em blocos e parse de `.atlas.json` | `model.js`, APIs Web Streams | Projeto segue schema v4; tamanho máximo portátil de 320 MiB. |
| `wwwroot/src/terrain-surface.js` | Superfícies de terreno | Rasterização, apagamento, migração de strokes para tiles | `geometry.js`, `model.js` | PNG 512 × 512; persistente. |
| `wwwroot/src/path-raster.js` | Raster de paths livres | Tiles PNG finais de caminhos com reaproveitamento de canvas de trabalho | `renderer.js` (`pathVisualBleed`) | Incremento recente validado por A/B sintético e PNGs exatos. |
| `wwwroot/src/noise-patterns.js` | Catálogo de noise | Manifesto, verificação do cabeçalho PNG, carga sob demanda e LRU | Arquivos locais em `wwwroot/assets/noise` | Cache próprio de 32 MiB, distinto de padrões compostos do renderer. |
| `wwwroot/src/texture-patterns.js` | Textura repetível | Espelhamento, blend de seams, cache de preparação | Canvas 2D | Cache gerado limitado a 16 MiB. |
| `wwwroot/src/wall-geometry.js` | Malha de parede | Flattening, quads de textura, superfícies e geometria de junção | `geometry.js` | Implementado; limitações de fase/material e transparência documentadas. |
| `wwwroot/src/wall-topology.js` | Relações de paredes | IDs de nós/segmentos, conexões, ciclos, aberturas e validação | `geometry.js` | Ferramenta 4 aprovada; alpha/material mistos têm comportamento visual explicitamente limitado. |
| `wwwroot/src/asset-import.js` | Importador de imagem | PNG/JPEG/WebP/GIF/SVG, dimensionamento seguro, sanitização e thumbnail | `model.js`, `png-validation.js` | Importação local; entradas limites e quota real ainda têm cobertura parcial. |
| `wwwroot/src/asset-library.js` | Biblioteca de assets | Miniaturas, pastas e reconciliação de arquivos | Nenhuma | Sincronização explícita/manual; sem monitoramento do disco. |
| `wwwroot/src/prefabs.js` | Prefabs | Validação, captura de seleção e preparação de inserção | `geometry`, modelo, topologia | Persistidos sem payloads de assets. |
| `wwwroot/src/object-distribution.js` | Distribuição determinística | RNG com seed, amostragem por distância, espaçamento e índice espacial | Modelo | Até 64 assets selecionados e 500 objetos/tentativas por gesto, conforme o fluxo. |
| `wwwroot/src/stroke-eraser.js` | Borracha vetorial | Recorta strokes e cria fragmentos | `geometry.js` | Diferente do apagador raster de terreno. |
| `wwwroot/src/light-occlusion.js` | Política de bloqueio de luz | Elegibilidade e plano de edição em lote | Modelo/objetos | Não inclui canal ativo de visão. |
| `wwwroot/src/layer-policy.js` | Destino de ferramenta | Resolve camadas visíveis, desbloqueadas e compatíveis | Modelo | Compartilhado pelas ferramentas restritas. |
| `wwwroot/src/brush-presets.js`, `brush-preview.js` | Presets e comparação | Presets de pincel e harness visual | Canvas/modelo | Auxiliares e página de teste. |
| `wwwroot/src/frame-scheduler.js` | Coalescimento | Agrupa atualizações de render por quadro | APIs de frame | Helper curto, cobertura própria. |
| `wwwroot/src/png-validation.js` | Segurança/integridade PNG | Base64, chunks, CRC e dimensões embutidas | APIs binárias do navegador | Usado por validação de payload e modelo. |
| `wwwroot/src/tool-help.js` | Ajuda contextual | Orientação específica de ferramenta, camadas e histórico | UI | Conteúdo embutido, offline. |
| `wwwroot/src/noise-pattern-viewer.js` | Visualizador local | Inspeção de patterns, canais e amostras | Catálogo e renderer | Ferramenta diagnóstica, não modifica imagem. |

### 4.2 Testes, benchmarks, interface e recursos

| Arquivo ou diretório | Responsabilidade | Situação |
|---|---|---|
| `wwwroot/index.html`, `wwwroot/styles.css` | Interface do gerenciador/editor | Superfície visual principal; `app.js` contém grande parte do wiring. |
| `wwwroot/tests.html`, `wwwroot/src/tests.js` | Suíte de navegador | Fonte dos testes automatizados; `tests.js` é grande (~417 KB) e acumula casos de vários subsistemas. |
| `wwwroot/renderer-benchmark.html`, `src/renderer-benchmark.js` | Perfis de terreno, caminho, câmera e cenas combinadas | Medição síncrona de renderer; matriz completa pode ser demorada. |
| `wwwroot/renderer-cache-benchmark.html`, `src/renderer-cache-benchmark.js` | Cache genérico de viewport | Opt-in; ganho não consistente, permanece desligado. |
| `wwwroot/renderer-equivalence.html`, `src/renderer-equivalence.js` | Métricas Canvas/Pixi | Fixture local e comparação explícita sem tolerância implícita. |
| `wwwroot/renderer-stage5-benchmark.html`, `src/renderer-stage5-benchmark.js` | Estresse de exportação PNG | Histórico do harness foi adaptado; não mede fog atual. |
| `wwwroot/renderer-stage55-benchmark.html`, `src/renderer-stage55-benchmark.js` | Assets/iluminação/oclusão e pan simulado | Harness síncrono; resultados antigos com fog são históricos. |
| `wwwroot/wall-topology-benchmark.html`, `src/wall-topology-benchmark.js` | Paredes e atualização de oclusão | Cenas com 50/200/600 paredes. |
| `wwwroot/asset-stability-benchmark.html`, `src/asset-stability-benchmark.js` | Ciclo de importação/cache/export | Sintético; não reproduz o incidente OOM original. |
| `wwwroot/noise-patterns.html`, `wwwroot/brush-preview.html` | Visualizadores e comparadores | Diagnóstico visual local, não aprovação artística geral. |
| `wwwroot/tests/fixtures/renderer-basic.atlas.json` | Fixture determinística | Existe e é carregada por URL relativa ao módulo. Não é fixture real de terreno vetorial ruidoso. |
| `wwwroot/assets/noise/` | Manifesto e PNGs offline | Quatro patterns atuais; sem referência histórica preservada. |
| `wwwroot/vendor/pixi/` | Bundle e avisos de licença do PixiJS | Experimental, distribuído localmente. |
| `tools/scripts/check-js.cmd` | Verificação de sintaxe | Não substitui testes de navegador. |
| `tools/scripts/generate-noise-patterns.ps1` | Geração offline dos PNGs | Windows/PowerShell e System.Drawing; fórmula determinística. |
| `Start-Atlas.ps1`, `Iniciar-ATLAS.cmd` | Inicialização/servidor estático | Windows PowerShell; execução não requer npm. |

### 4.3 Pontos de manutenção

Os maiores módulos observados por tamanho são `tests.js`, `app.js` e `renderer.js`. Os dois últimos concentram muitos fluxos porque estado de UI, ferramentas, desenho, efeitos e exportação evoluíram incrementalmente. Isso é uma dificuldade de navegação/manutenção, mas não justifica uma reescrita ampla sem perfil, fronteira funcional clara e testes que protejam o comportamento atual. Os relatórios especializados e a suíte estão separados por subsistema, mas boa parte dos testes ainda reside em um único arquivo.

## 5. Fluxos principais do aplicativo

### 5.1 Inicialização e abertura local

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as app.js
  participant N as noise-patterns.js
  participant DB as storage.js / IndexedDB
  participant M as model.js
  participant T as terrain-surface.js
  B->>A: carrega index.html e módulo
  A->>N: carrega manifesto local
  A->>DB: abre banco v3
  A->>DB: restaura assets/lista resumida
  A->>B: conecta eventos; mostra gerenciador
  B->>A: usuário escolhe projeto
  A->>DB: loadProject(id)
  DB-->>A: documento salvo
  A->>M: validateProject(clone:false), defaults/migração
  A->>T: migra terreno vetorial legado se aplicável
  A->>A: reconcilia assets, camadas e estado do editor
  A->>A: inicializa renderer quando entra no editor
```

O renderer não é inicializado apenas para mostrar o gerenciador. O último projeto não abre automaticamente; a retomada exige ação do usuário. Falhas ao abrir banco/arquivo são reportadas na interface.

### 5.2 Edição, rasterização, histórico e autosave

```mermaid
flowchart TD
  INPUT["Evento da ferramenta em app.js"] --> VALID["Validação de camada/seleção/modelo"]
  VALID --> CAND["Operação ou candidato temporário"]
  CAND -->|terreno| TERR["rasterizeTerrainOperation"]
  CAND -->|path livre| PATH["rasterizeFreehandPath"]
  CAND -->|geometria comum| OBJ["Atualiza objetos/camadas"]
  TERR --> COMMIT["Commit atômico no documento"]
  PATH --> COMMIT
  OBJ --> COMMIT
  COMMIT --> HIST["DocumentHistory.record(before, after)"]
  HIST --> INVALID["Invalidação de caches/revisão da cena"]
  INVALID --> RENDER["renderMap — viewport Canvas 2D"]
  HIST --> SAVE["Agendamento de autosave no IndexedDB"]
```

Pré-visualizações são transitórias e não devem persistir ou entrar no PNG final. A operação concluída deve produzir uma entrada coerente de histórico; em operações assíncronas, os tiles só são substituídos após rasterização e validação dos limites.

### 5.3 Importação e exportação

```mermaid
flowchart LR
  IMPORT["Arquivo .atlas.json"] --> SIZE["Checagem de tamanho portátil"]
  SIZE --> PARSE["parseProjectFile / JSON.parse"]
  PARSE --> VALID["validateProject e migração v1/v2 -> v3"]
  VALID --> TERRAIN["Migração de terreno legado, se houver"]
  TERRAIN --> DB["IndexedDB"]
  DB --> APP["Projeto editável"]
  APP --> SNAP["Snapshot do documento"]
  SNAP --> SERIAL["serializeProjectFile em chunks"]
  SERIAL --> DOWNLOAD["Blob .atlas.json"]
  APP --> PNGOPT["Opções de PNG, escala e tile"]
  PNGOPT --> EST["Estimativa conservadora e confirmação se necessária"]
  EST --> RASTER["renderFullMap em bandas/mosaicos com bleed"]
  RASTER --> COMP["CompressionStream / PNG Blob"]
  COMP --> PNG["Download PNG; progresso e cancelamento"]
```

O `.atlas.json` continua portátil e editável; o PNG é uma projeção visual sem estado de seleção/câmera. A estimativa de memória é uma heurística. O arquivo final e buffers do navegador continuam sujeitos a limites externos ao aplicativo.

# PARTE III — HISTÓRICO DAS IMPLEMENTAÇÕES

## 6. Implementações por etapa e incremento

### 6.1 Método e cronologia

O workspace não contém metadados Git. Portanto, não é possível determinar commits, diffs exatos ou a ordem completa por commit. A sequência abaixo combina relatórios datados, README, código/testes atuais e checkpoints do histórico da sessão. Referências antigas não são tratadas como estado atual se relatórios mais recentes ou código mostram mudança posterior.

### 6.2 Fundação e correções iniciais

| Período/identificador | Problema e objetivo | Implementação confirmada / módulos | Testes e resultado registrado | Estado, ressalvas e continuidade |
|---|---|---|---|---|
| Fundação do editor | Criar editor local com ferramentas cartográficas, camadas, histórico e exportação | Projeto JavaScript/Canvas, modelo, geometry, app, renderer, IndexedDB e servidor local | Base substituída por registros posteriores; não há baseline original completo neste workspace | Implementação atual confirmada; histórico inicial exato não pode ser reconstruído sem Git. |
| Texturas e paredes (checkpoints 003–004; relatório de texturas) | Repetição de textura, curvas e costuras internas de paredes | `texture-patterns.js`, `wall-geometry.js`, `renderer.js`; texturas preparadas com cache e malha de quads | Regressões de pixels em paredes/texturas e export tiled; 0.75 device-pixel overlap removeu as seams testadas | Correção confirmada para fixtures; não prova todas as combinações/transparências/fases. |
| Borracha vetorial (checkpoint 005; Etapa 6) | Remover segmentos atingidos sem apagar stroke inteiro | `stroke-eraser.js` recorta polilinhas em círculo/quadrado e fragmenta objetos; integração em `app.js` | Testes de fragmentação e histórico registrados nos relatórios da Etapa 6 | Confirmada; click sem arraste mantém remoção do objeto conforme README, arrasto remove trechos. |
| Etapa 5.6 — texto/camadas e geometria | Texto sobre desenho precisava de camada/tipo próprio; necessidade de avaliar SVG | Migração compatível de camadas `text`; modelo v1 no relatório histórico; avaliação de exportação SVG | Suíte histórica 53/53; validação de exportação Canvas/PNG | Texto editável em camada dedicada confirmado. SVG híbrido foi avaliado, não implementado. Relatório [ETAPA-5.6-AVALIACAO.md](./ETAPA-5.6-AVALIACAO.md). |
| Grade hexagonal e correção de exportação | Geometria hexagonal irregular/duplicada; botão PNG ignorava grade visível | `geometry.js`, `renderer.js`, `app.js`, interface Canvas/Pixi | Geometria e regressões PNG registradas; diferenças Canvas/Pixi permanecem mensuradas sem tolerância aceita | Correção Canvas atual; ferramenta separada de seleção hexagonal não existe. |
| Cache genérico de viewport | Repetir render de desenhos simples | Cache regional opt-in, tiles 256 px e LRU em `renderer.js` | A/B exato e suíte histórica 49/49; assinatura/serialização custou mais que o desenho nos cenários avaliados | Desativado por padrão; não expandir sem ganho pareado. Export PNG independente. |

### 6.3 Etapa 6 e estabilização

| Incremento | Problema/objetivo e técnica | Módulos e evidência | Estado atual |
|---|---|---|---|
| Ajuda contextual e política de camadas | Explicar ferramenta e impedir escrita em camadas ocultas/bloqueadas/incompatíveis | `tool-help.js`, `layer-policy.js`, `app.js`, `index.html`; matriz histórica das 18 combinações de modo | Implementado. A matriz histórica inclui opções de visão/fog removidas; não reintroduzir essas ferramentas. |
| Gerenciador local e bibliotecas | Gerir projetos e assets no dispositivo, sincronizar uma pasta selecionada | `app.js`, `storage.js`, `asset-import.js`, `asset-library.js`, `index.html` | Fluxos principais presentes. A sincronização de pasta é manual; não existe watcher irrestrito. |
| Estabilidade de importação/cache de imagens | Evitar churn LRU de imagens ainda usadas | `renderer.js`, `asset-import.js`, histórico e harness de assets | Churn reproduzido e corrigido por pinning de assets referenciados; cache decodificado alvo best-effort de 128 MiB. O OOM original continua sem confirmação. |
| Correção da primeira luz em mapas novos | Marcador aparecia sem composição quando iluminação global estava desligada | `app.js`, `model.js`, `tool-help.js`; primeira luz ativa composição na mesma ação; projetos legados têm aviso explícito | Testes de pixel, undo/redo, save/reopen e PNG documentados; nenhum algoritmo de oclusão foi substituído. |
| Superfície de terreno raster e export escalado (Etapa 6.5) | Pintura vetorial persistida aumentava objetos; limitar trabalho por tile e escalar PNG sem canvas integral | `terrain-surface.js`, `renderer.js`, `app.js`, histórico/modelo | Tiles persistidos, migração aditiva e PNG mosaico. Limites e escala documentados; não implica renderização ilimitada. |
| Mistura inteligente e materiais | Borda de material com transição determinística, mantendo materiais editáveis | `terrain-surface.js`, `renderer.js`, `app.js`, `model.js`, `history.js` | Ferramenta 2/Etapa 7.2 aprovada após correções (29/10); superfícies com `terrainMaterial`, sem alterar v3. Tiles antigos achatados continuam sem decomposição retroativa. |
| Caminhos cartográficos e edição Bézier | Preservar curvas e adicionar raster persistente para gesto livre | `path-raster.js`, `renderer.js`, `app.js`, modelo | Rios/estradas livres e Bézier são diferentes: freehand com `pathRaster` opcional e pontos preservados; Bézier com alças editáveis. |
| Exportação PNG e robustez | Corrigir grade, tiles e progresso; suportar mapas de dimensões grandes em mosaicos | `renderer.js`, `app.js`, `png-validation.js`, testes de decodificação | Limites de memória/arquivo e dimensões informadas; tamanho máximo lógico não é garantia de exportação prática. |
| Revisão visual de pincéis e bloqueio de luz em lote | Ajustar preset e editar `blocksLight` em conjunto sem alterar tipos incompatíveis | `brush-presets.js`, `light-occlusion.js`, `app.js`, `tests.js` | Implementado e testado; os presets são uma escolha artística registrada, não equivalência histórica. |
| Etapa 6 geral | Fechar validação de estabilidade/desempenho | Auditorias e matrizes sintetizadas em `ETAPA-6-AVALIACAO.md` | **Não declarada concluída.** A evidência não fecha o OOM original, estabilidade prolongada nem todos os gates de interação. |

Detalhes e classificações por subárea permanecem em [ETAPA-6-AVALIACAO.md](./ETAPA-6-AVALIACAO.md), [ASSET-MEMORY-STABILITY.md](./ASSET-MEMORY-STABILITY.md) e [RENDERER-PERFORMANCE.md](./RENDERER-PERFORMANCE.md).

### 6.4 Etapa 7 — ferramentas

| ID | Nome/problema | Implementação técnica e arquivos | Testes/resultados registrados | Situação atual e limitações |
|---|---|---|---|---|
| 7.1 / Ferramenta 1 | Distribuir vários assets com gesto reproduzível | `object-distribution.js`: RNG com seed, amostras por distância independentes da frequência do mouse, índice espacial, probabilidade por asset, limites; UI/prévia em `app.js`; objetos `image` e referências `assetId` existentes | Teste de fluxo: gesto, uma operação de histórico, Undo/Redo, save/reopen e PNG 1×/2×; suíte e sintaxe aprovadas em registros do plano; benchmark isolado do planejador | Implementada e registrada. Não altera schema v3. Bench do planejador não mede rasterização da prévia nem latência física. |
| 7.2 / Ferramenta 2 | Mistura inteligente de terreno | Máscara temporária por stroke, transição alfa determinística em coordenadas globais e seed, superfícies raster por material; repintura no topo e alternância de superfície; apagador em todos os materiais | Regressões de seed, ordem, borda x=512, limites, atomicidade, Undo/Redo, IndexedDB e PNG 1×–4×; manual limitado a Chromium | Aprovada em 29/10 após corrigir validação de superfície fora do loop e limite portátil. Assets de superfície antiga sem material permanecem intactos. |
| 7.3 / Ferramenta 3 | Prefabs reutilizáveis | `prefabs.js` com formato próprio v1, camadas/objetos relativos e referências de assets sem payload; IndexedDB v2 com store `prefabs`; inserção com escala/rotação/espelho, mapeamento de camadas e uma ação de histórico | Regressões de validação, transformações, IDs, asset ausente, persistência, Undo/Redo e PNG; smoke de UI documentado | Implementada/aprovada no escopo. Projeto continua `formatVersion: 3`; não implica resolução automática de assets ausentes. |
| 7.4 / Ferramenta 4, incrementos 1–2 | Conectividade explícita de paredes e aberturas | `wall-topology.js`: IDs de nós/segmentos, conexão de extremidades até 14 px, bloqueio de ciclos, alinhamento atômico, movimento compartilhado e vínculo de portas/janelas; validação no modelo e remapeamento em prefabs | Testes de tolerância/ciclo/rollback/aberturas/JSON/PNG; smoke manual de conexão, desconexão, cancelamento e persistência | Incrementos 1 e 2 aprovados. Paredes legadas não ganham topologia automaticamente. |
| 7.4 / Ferramenta 4, incremento 3 | Junções visuais e oclusão incremental | `wall-geometry.js` cria patch visual; `renderer.js` desenha após parede incidente e omite o patch quando materiais não coincidem. Opacidade não é achatada; `blocksLight` continua baseado na geometria original | Matriz sintética visual L/T/cruzamento, espessuras, material/opacidade, aberturas/luz e PNG 2×; suíte 164/164 e sintaxe aprovadas em 07/11/2026 | Ferramenta 4 aprovada para os casos verificados; alfa/material mistos podem exibir sobreposição/escurecimento e não prometem continuidade universal. |
| Ferramenta 5 | Perfis PNG e prévia de impressão; futuro VTT estrutural | UI com Digital 1×, Detalhe 2×, Impressão 4×, escala/tile configuráveis e grade opcional; usa renderer em bandas e valida envelope PNG antes de download/prévia; pacote neutro local em `atlas-map-package.js` | Smoke da prévia observou decodificação e dimensões 1×–4×/3×; popup bloqueado e falha de codificação explícitos; suíte completa posterior 169/169. O navegador não confirma gravação física/resultado da impressora. | Aprovada para PNG, prévia e pacote local raster; VTT/transferência futura não implementados. |
| Ferramenta 6.1 | Organização local de assets | `assetMetadata` separado por `assetId`; UI em `app.js`/`index.html` para categoria customizada, tags, favorito e coleções; payloads e projeto v3 inalterados | Normalização/limites, migração v2→v3 com preservação, CRUD/reabertura e remoção atômica; smoke da UI após reload; suíte da revisão 169/169 | Incremento aprovado; metadados locais não são exportados e Undo/Redo do mapa não os inclui. |
| Ferramenta 6.2 | Busca, filtros e paginação de assets | Helper compartilhado por biblioteca e seletor de texturas/tokens; filtros combináveis, busca multi-termo, 120 itens por página e miniaturas lazy | Catálogo sintético de 241 entradas, facetas e busca/filtros; smoke visível; suíte 170/170 em registro de 08/11/2026 | Aprovada; não houve perfil de desempenho em bibliotecas reais de grande porte. |
| Ferramenta 6.3 | Auditoria local de identidade, uso e disponibilidade | Scanner por cursores para assets/projetos/prefabs; relatório somente-leitura com resumo de referências, payload/origem e limites; alerta antes de remoção | `check-js.cmd`; `/tests.html` 174/174; smoke visível em `localhost:5176`, seguido de limpeza verificada do IndexedDB | Aprovada no escopo local. SHA-256 converge uploads idênticos; caminhos distintos não são comparados por conteúdo. Não prova ausência externa e não verifica pastas offline em tempo real. |
| Ferramenta 6.4 | Substituição referenciada e prévia de metadados | Prévia comparativa e confirmação para trocar `assetId`/`fillAssetId` somente no mapa aberto; metadados e assets globais preservados | `check-js.cmd`; `/tests.html` 175/175; smoke visível com Undo/Redo, autosave, reabertura e limpeza do IndexedDB isolado | Aprovada no escopo map-only; outros projetos/prefabs não são alterados e metadados não são transferidos. |
| Ferramenta 7 | Camadas semânticas/andares | Direção-base aprovada; auditoria C identificou correções; `backgroundFill` por camada decidido | Nenhum teste de ferramenta ou alteração de código | Não iniciar até cumprir as condições restantes da auditoria; ver proposta e plano vigentes. |

O plano e a ordem completa estão em [ETAPA-7-PLANO.md](./ETAPA-7-PLANO.md). O antigo [ETAPA-7-PLANO-DE-VALIDACAO.md](./ETAPA-7-PLANO-DE-VALIDACAO.md) é histórico; referências a névoa ali não são requisitos atuais.

### 6.5 Etapa 7.3.0 — backend PixiJS/WebGL

| Problema/objetivo | Implementação | Evidência | Estado |
|---|---|---|---|
| Avaliar composição acelerada sem migrar o editor | Contrato de backend, adaptador Canvas e backend PixiJS local/opt-in, com fallback; suporte parcial para camadas, grade, formas básicas, sprites e câmera | Benchmarks locais, métricas de diferença de pixels e testes de perda/restauração do contexto nos registros de etapa | PoC presente; diferença observada de 41,68% dos pixels do quadro, 98,544% dentro da máscara do polígono texturizado na fixture indicada. Desempenho não é consistentemente superior. |
| Migração total | Nenhuma | Canvas tem dependências amplas de `renderer.js`; iluminação, texturas, paths, paredes, texto e export permanecem Canvas | Não aprovada; Canvas 2D continua sendo referência de produção. |

Ver [WEBGL-STAGE-7.3.0.md](./WEBGL-STAGE-7.3.0.md), [WEBGL-RENDERING-ASSESSMENT.md](./WEBGL-RENDERING-ASSESSMENT.md) e [RENDERER-NEXT-STEPS.md](./RENDERER-NEXT-STEPS.md).

### 6.6 Etapa 7.4.0 — renderer, ruído e desempenho

| Incremento | Problema e técnica | Testes/resultados documentados | Estado e dependências |
|---|---|---|---|
| 7.4.0.1 — baseline | Isolar custo de ruído, terreno, paredes, iluminação e culling antes de alterar produção | Cenários Canvas com fases e contadores; metodologia e limites em relatórios canônicos | Diagnóstico concluído; medições sintéticas não são generalização do mapa real. |
| 7.4.0.2 — composição de ruído | Remover readback redundante da máscara; composição usa máscara via `destination-in`, preservando a fórmula e mantendo readback do destino | Regressão de pixels/alfa; mediana pareada documentada 33,4 → 11,4 ms na fixture inicial, repetição 11,1 ms; avaliação visual lado a lado aprovada naquela rodada | Implementada/aprovada no escopo de composição. Não elimina custo de primeiro render/pan/preview; a melhoria não deve ser extrapolada a qualquer cenário. |
| 7.4.0.3 — terreno ruidoso regional | Eliminar mistura híbrida de tiles residentes e fallback ruidoso após evicção/capacidade insuficiente; usar camada direta integral ou camada regional só quando working set cabe | Testes de LRU/pressão/export e comparação sintética; deltas RGB persistiram; smoke raster real não é fixture vetorial | **Bloqueada**: não aprovada tolerância RGB nem concluída validação manual. Cota regional rígida de 48 MiB. |
| 7.4.0.4 — caminhos livres | Reduzir criação repetida de canvas/contexto na rasterização sequencial de tiles livres | A/B em Chromium: mediana 30,7 → 23,4 ms; p95 36,2 → 32,4 ms; cinco Data URLs e coordenadas exatas; smoke real de gesto, Undo/Redo, salvar/reabrir e PNG validado na retomada | Validação operacional concluída no escopo exercitado; download físico, outros browsers e noise on/off no gesto não foram confirmados. |
| Incremento independente (07/11/2026) — índice de junções sem paredes | Evitar criar mapa de ordem de todos os objetos quando não há paredes com junção topológica | Teste de bypass e equivalência pixel a pixel; suíte 162/162; fase índice média 0,190 → 0,005 ms em cena sintética com 4.000 caminhos ocultos | Incremento implementado; não possui identificador 7.4.0.x próprio nos relatórios consultados. O tempo absoluto é pequeno e a fixture não representa cena visível real. |
| Candidato de readback direto | Eliminar cópia de pixels para canvas buffer em contexto `willReadFrequently` | A/B mostrou variação; fase de destino não melhorou de forma reproduzível; comparação experimental corrigida para mesmo estado inicial | **Descartado e removido.** Manter caminho buffered, não retomar sem nova hipótese/evidência. |
| 7.4.0.5 — rios/estradas | Medir composição de paths ruidosos no fluxo atual, separando frio, pan/zoom e preview | Perfil sintético atual pareado com 80 pontos, contexto 2D padrão, 8 amostras e 2 aquecimentos por fase; números em `ETAPA-7.4.0-AUDITORIA.md` | Perfil complementar concluído; sem mudança de produção ou otimização justificada por esta fixture. |
| 7.4.0.6 — desempenho de paredes | Perfil de render, topologia e movimentos local/global | Benchmark com 50/200/600 paredes em harness específico | Baseline existente; otimização seguinte não implementada. |
| 7.4.0.7 — emendas de parede | Corrigir artefatos internos de malha texturizada | Correções anteriores de overlap e regressões de pixels confirmadas; matriz ampla manual ainda pendente | Passos prévios existem; o item planejado não está fechado como matriz final. |
| 7.4.0.8 — qualidade de ruído | Comparar e ajustar qualidade percebida | Os quatro PNGs atuais coincidem com reconstrução de suas fórmulas, mas não há PNG histórico confiável | Não alterado; depende de referência histórica/aprovação visual, não de especulação. |
| 7.4.0.9 — culling | Reduzir trabalho de conteúdo fora de vista | Fixture 3 objetos visíveis/3 fora; render e pixels processados medidos | Diagnóstico, não implementação nova aprovada. |
| 7.4.0.10–.13 | Workers/OffscreenCanvas, GPU, regressão integrada e documentação | Não implementados/avaliados como etapa completa | Não iniciar workers/WebGL por antecipação; manter gates e evidência separada. |

O estado mais recente está em [ETAPA-7.4.0-AUDITORIA.md](./ETAPA-7.4.0-AUDITORIA.md) e [RENDERER-PERFORMANCE.md](./RENDERER-PERFORMANCE.md). Os contadores podem ter mudado entre revisões; acima, o ID é tratado como organização da auditoria, e não como declaração de gate aprovado.

# PARTE IV — SISTEMAS E FUNCIONALIDADES EXISTENTES

## 7. Terreno e pintura

### 7.1 Representações

- **Terreno raster atual:** cada superfície guarda tiles PNG persistentes 512 × 512 em `terrainSurfaces`, por camada e, opcionalmente, `terrainMaterial`. A pintura não cria um objeto convencional por amostra do ponteiro.
- **Polígonos de terreno:** continuam como objetos vetoriais, editáveis no modelo e na camada apropriada.
- **Terreno vetorial legado:** no fluxo de abertura/importação, após `validateProject`, `migrateLegacyTerrain` agrupa strokes legados aplicáveis pela ordem visual e produz superfícies raster antes de remover os objetos substituídos. A busca histórica não encontrou uma fixture persistida genuinamente vetorial com ruído ativo; portanto, o comportamento regional para esse caso não foi validado em mapa real.
- **Compatibilidade de materiais:** superfícies antigas sem `terrainMaterial` continuam intactas. Não é possível decompor retroativamente uma superfície já achatada nos materiais que a originaram.

### 7.2 Rasterização, mistura e apagamento

`rasterizeTerrainOperation` calcula tiles afetados pelo bounds real, reutiliza o tile anterior quando necessário e compõe todas as substituições antes de alterar o projeto. A operação recusa limites excedidos e evita criar PNG vazio/no-op. A mistura inteligente usa máscara e transição determinística em coordenadas globais; alternar material cria uma superfície posterior para preservar ordem temporal, repintar o material do topo pode substituir seus tiles.

O apagamento raster aplica alfa transparente em todas as superfícies finais da camada. A borracha vetorial é outro sistema: `eraseVectorStrokesAt` em [stroke-eraser.js](../wwwroot/src/stroke-eraser.js) corta trajetos vetoriais em fragmentos, sem reescrever superfícies PNG.

### 7.3 Persistência, histórico, cache e exportação

- Tiles persistidos fazem parte do projeto v4; cache de viewport/regional não é dado de projeto.
- Limites documentados: 10.000 superfícies, 40.000 tiles e 100 MiB em caracteres PNG de terreno, com validação integral mesmo em projeto sem objetos.
- Histórico compartilha os tiles inalterados e identifica alterações por conteúdo/referência, evitando snapshot completo por movimento.
- Cache regional de terreno ruidoso tem teto rígido de 48 MiB; se o conjunto visível não cabe, usa-se fallback direto para a camada inteira, sem mistura parcial inconsistente.
- Exportação recompõe os dados-fonte persistidos. Não depende das imagens reduzidas/evictadas do viewport.

### 7.4 Limitações e melhorias

Pintura grande ou mistura pode custar dezenas de milissegundos de rasterização/codificação síncrona em fixtures; isso não mede GPU, autosave ou latência completa. Alternar materiais repetidamente acumula superfícies, até os limites. Prioridades: terminar smoke de fluxo real; manter regressões de atomicidade/fronteira; medir apenas workloads atuais antes de otimizar.

## 8. Ruído e noise patterns

### 8.1 Catálogo e geração

`wwwroot/assets/noise/manifest.json` enumera quatro patterns locais, seus caminhos relativos seguros, canais, compatibilidade e parâmetros defaults. Os PNGs atuais têm 512 × 512 e são gerados por `tools/scripts/generate-noise-patterns.ps1` com seeds fixas e procedimentos offline; não há rede ou download. O manifesto permite imagens até 1.024 px por lado e há limites de bytes/validação no carregador.

`noise-patterns.js` carrega sob demanda, verifica dimensões/canais declarados, compartilha cargas em andamento, registra falhas e mantém cache LRU separado com orçamento configurado em 32 MiB. `texture-patterns.js` é outro mecanismo: prepara patterns repetíveis, inclusive mistura de emendas e preservação de alfa, com orçamento de 16 MiB. Não confundir esses limites com o cache de imagens de assets ou a memória do processo.

### 8.2 Parâmetros e composição

Projetos guardam IDs/referências e transforms de pattern (escala, rotação, deslocamento e intensidade/cor) nos objetos ou configurações da ferramenta; não duplicam os quatro PNGs locais em cada projeto. Ao rasterizar terreno/pintura ou path livre, parte do efeito pode ser incorporada nos pixels persistentes. Para objetos vetoriais como rios e estradas, renderer compõe o ruído durante a visualização. A exportação aguarda os recursos referenciados quando necessário e usa fallback reportado se um pattern local não puder ser carregado.

No passe de ruído, `applyNoiseVariation` obtém a amostra e os pixels de destino para aplicar a variação. O incremento 7.4.0.2 combina a máscara com a amostra por `destination-in`, eliminando uma leitura separada e mantendo a leitura do destino. A cache exata posterior reutiliza resultado somente para a mesma revisão/vista; pan, zoom e previews não são resolvidos por ela.

### 8.3 Evidência e lacunas

- Os benchmarks históricos mediram custo alto de `getImageData` em algumas fixtures ruidosas, com loop de composição menor que os readbacks.
- A cache exata reduziu aproximadamente pela metade rerenders estáticos em determinadas fixtures, mas não o primeiro render ou mudança de câmera.
- Uma proposta de recortar por bounds alfa teve área menor em um fixture, mas microbenchmark não reduziu a mediana; não foi implementada.
- Um teste de readback diretamente no canvas `willReadFrequently` não mostrou melhoria reproduzível; foi removido.
- Reconstrução independente confirma os quatro PNGs atuais contra suas fórmulas, mas **não** contra a aparência histórica. Nenhuma melhoria artística foi escolhida.
- Terrenos vetoriais persistidos com ruído não estavam disponíveis; a ausência já foi pesquisada e não deve provocar buscas repetidas sem nova fonte.

## 9. Renderer e desempenho

### 9.1 Canvas 2D e fluxo de render

`renderer.js` desenha a cena ordenada, com transformações do mundo/câmera, culling por bounds, textura, paths, paredes, iluminação, grade e overlays. `renderMap` é o caminho interativo; `renderFullMap` é o caminho PNG. O pipeline de exportação usa mosaicos e bandas com sobreposição, libera superfícies transitórias e relata falhas em vez de tratar falha de encoding como sucesso.

### 9.2 Caches: escopo e limites

| Cache/recurso | Estado/limite | Semântica |
|---|---|---|
| Cache regional de terreno | 48 MiB, limite rígido | Tiles persistidos/derivados; composição ruidosa regional só com conjunto visível residente. |
| Cache de imagens decodificadas | Alvo aproximado 128 MiB, best-effort | Assets referenciados no mapa ativo ficam pinned; pode ultrapassar o alvo. Não é limite de processo. |
| Noise patterns decodificados | 32 MiB | Cache separado do de assets. |
| Patterns repetíveis gerados | 16 MiB | Cache de preparação; fonte original permanece asset do projeto. |
| Cache genérico de viewport | 32 MiB/128 entradas conforme experimento | Opt-in e desligado por padrão após A/B sem ganho consistente. Export PNG nunca o usa. |
| Cache exato de composição ruidosa | 16 MiB/32 entradas | Serve reaproveitamento exato de vista/estado; invalidação por revisão, mudanças e previews. |
| Cache de `CanvasPattern` | 64 entradas | Recurso ligado a contexto/fonte; há auditoria de ciclo de vida por contexto. |
| Cache de terreno/tiles | Demais dimensões registradas em `renderer.js` | Transiente; limpeza/evicção e bytes são estimativas. |
| Cache de iluminação/noite | Limites locais de entradas/bytes no renderer | Segmentos, polígonos de visibilidade e máscaras com invalidação específica. |

As estatísticas `estimatedCacheBytes`, RGBA por dimensões e `performance.memory` não somam uma medição completa de heap, memória nativa, decoder, canvas, GPU e processo. Ativos usados não devem ser despejados para fazer a métrica parecer menor.

### 9.3 Exportação e orçamento

O mapa aceita dimensões lógicas até 100.000 px por lado, mas isso não significa que todas as dimensões possam ser alocadas ou exportadas. PNG valida dimensões, pixels/banda e uma estimativa de working set. Valores acima de 384 MiB pedem confirmação; acima de aproximadamente 768 MiB estimados são recusados. O mosaico é configurável entre 128 e 2.048 px e o processo usa bandas limitadas em vez de um canvas integral. O PNG exige `CompressionStream`; o Blob final ainda consome recursos do navegador e não é escrito por stream diretamente em arquivo.

### 9.4 Benchmarks notáveis e contexto

| Evidência | Resultado | Interpretação válida |
|---|---|---|
| 7.4.0.2, composição de ruído pareada | Mediana documentada 33,4 → 11,4 ms numa fixture e repetição posterior 11,1 ms | A/B local; escopo da fórmula/readback; não generalizar a mapas/câmeras diferentes. |
| Cache exato de noise, estático | Reduções perto de 50% em alguns cenários de terrenos/rios/estradas | Somente rerender da mesma vista; primeiro render e movimento continuam caros. |
| Rasterização path livre, 5 tiles | 30,7/36,2 → 23,4/32,4 ms (mediana/p95) | A/B sintético pareado, sem noise; PNGs exatos; não mede latência de gesto. |
| Índice de junções sem paredes | fase 0,190 → 0,005 ms média; render 0,3/0,5 → 0,1/0,3 ms mediana/p95 | A cena sintética oculta 4.000 paths; tempos muito curtos/próximos do timer. Benefício estrutural mais forte que efeito percebido. |
| Culling | Três de seis objetos são desenhados; outros três fora do viewport | Prova a contagem nessa fixture; não prova redução adicional de custo nem qualidade de todos os bounds. |
| Paredes | Cena de 600: render ~5–6 ms; movimento global com p95 alto no cenário registrado | Benchmark de topologia; amostras/visibilidade limitadas e não equivale a gesto real. |
| Cache genérico de viewport | Pixels equivalentes, ganho não consistente | Mantido opt-in/desligado por padrão. |
| PixiJS | Medianas melhores em alguns cenários, regressões em outros e grandes diferenças de pixels | Não promove backend nem demonstra equivalência. |

Perfis, contexto, aquecimentos e limites constam em [RENDERER-PERFORMANCE.md](./RENDERER-PERFORMANCE.md), [RENDERER-AUDIT-2026-11.md](./RENDERER-AUDIT-2026-11.md) e [RENDERER-NEXT-STEPS.md](./RENDERER-NEXT-STEPS.md).

## 10. Caminhos, rios e estradas

### 10.1 Representações e criação

Objetos de caminho cobrem rios e estradas. A ferramenta permite criação Bézier por âncoras ou freehand interpolado. Curvas Bezier mantêm alças de controle que podem ser movidas; curvas sem alças explícitas usam suavização automática. Caminhos freehand preservam pontos e podem conter `pathRaster`, versão 1, com tiles PNG 512 × 512. Projetos antigos sem `pathRaster` continuam vetoriais.

Os estilos incluem cor/opacidade/largura, assets e texturas, escala/rotação/deslocamento de texture, bordas e patterns locais. O conteúdo efetivo de raster de um path é persistente no objeto; o processo de edição/textura e previews do editor permanecem vivos no caminho Canvas. Movimentar/girar o objeto transforma a superfície; alterações de acabamento/redimensionamento podem exigir nova rasterização, conforme README e testes.

### 10.2 Reuso de canvas em `path-raster.js`

Antes, `rasterizeFreehandPath` criava elemento canvas e contexto `willReadFrequently` para cada tile, embora o processamento seja sequencial. A implementação atual cria um canvas/contexto de trabalho por operação, limpa o tile, ajusta a transformação para coordenadas do tile, lê alfa e codifica PNG. O `finally` restaura contexto e reduz canvas a 1 × 1 inclusive em falha. Mantém tamanho e layout dos tiles, bleed visual, pontos vetoriais, encoder, limites e persistência.

No A/B alternado em Chromium 150/Electron 43.8.3/Windows x64, uma estrada sintética sem ruído de 1.800 × 520 px, 28 pontos, 28 px e cinco tiles, após quatro aquecimentos e 20 pares:

| Caminho | Mediana | p95 |
|---|---:|---:|
| Canvas/contexto novo por tile | 30,7 ms | 36,2 ms |
| Canvas/contexto reutilizado | 23,4 ms | 32,4 ms |

As coordenadas e Data URLs PNG coincidiram exatamente. É um caso local/sintético, de rasterização síncrona, que não prova ganho com ruído, noutro navegador ou em interação. O smoke do gesto completo e ciclo Undo/Redo/save/reopen/PNG continua uma validação recomendada.

### 10.3 União, continuidade e limites

Relatórios da Etapa 6 registram que rios/estradas sobrepostos continuam sendo compostos como objetos independentes; união visual não está implementada. Isso é uma limitação confirmada/documentada, não evidência de falha recente de exportação. O comportamento para lago fechado/superfície única não foi estabelecido por evidência atual suficiente para afirmar que existe como entidade distinta. A ferramenta e renderer precisam ser inspecionados antes de qualquer proposta que dependa dessa distinção.

Limites documentados de paths raster: até 40.000 tiles e 100 MiB de PNGs agregados no projeto, além de até 5 milhões de unidades de trabalho ponto×tile por operação. Esses guardas são independentes da quota de terreno. Exportação tem testes de tiles/fronteiras, mas não há matriz real completa de todos os estilos e dimensões.

## 11. Paredes, portas, janelas e iluminação

### 11.1 Geometria e topologia

`wall-geometry.js` transforma linhas, polylines, curvas Bézier e loops em superfícies, quads e mapeamentos de textura com distância acumulada. A malha de textura usa uma máscara estrutural e um pequeno overlap antialiasado. A correção removeu as costuras internas nas fixtures testadas; não altera a geometria de bloqueio de luz.

`wall-topology.js` suporta, em paredes que têm metadados, IDs de nós/segmentos, conexões explícitas de extremidades, vínculos de aberturas, movimento de nó compartilhado e prevenção de ciclo. A tolerância máxima registrada é 14 px no mapa. Paredes antigas podem permanecer sem topologia até ação explícita suportada. Cópias/prefabs remapeiam IDs para evitar compartilhar relações da origem.

### 11.2 Junções e risco visual

O patch de junção é visual e desenhado uma vez após a parede incidente representativa. A geometria de luz continua vindo dos segmentos originais. O material/cor escolhido depende da parede representativa; paredes/camadas com opacidade diferente de 1 omitem patch para não duplicar alfa. Essas escolhas evitam alguns artefatos, mas impedem afirmar continuidade visual universal para materiais/opacidades diferentes.

O cálculo `wallJunctionsAfterWall` recentemente evita indexar todos os objetos quando não há paredes elegíveis. O fast path usa dados da cena e preserva ordem entre paredes. Teste exige bypass e pixels iguais em caso sem paredes; o benchmark sintético mediu redução de uma fase de índice, não desempenho geral de cenas de parede.

### 11.3 Iluminação e oclusão

O renderer suporta fontes de luz, ambient, propriedades `blocksLight` e `lightPasses`, portas/janelas com regras de passagem, contornos por alfa, retângulo e polígono customizado para assets, áreas locais de luz e dia/noite com sombras direcionais aproximadas. Objetos em camadas ocultas não são oclusores ativos. O contorno alfa tem tetos de amostragem/segmentos e fallback retangular indicado na interface.

Uma grade espacial seleciona segmentos próximos; para cenários densos, índice angular reduz candidatos por raio, preservando a interseção exata por segmento candidato e fallback ao caminho direto quando necessário. Cache de blockers, visibilidade e máscaras é transitório, limitado e invalidado por mudanças.

### 11.4 Limitações

- Não há alturas reais; sombras direcionais são aproximações 2D.
- Junções complexas, espessura e amostragem de contorno são aproximações.
- Patch não cobre uniformemente combinações de transparência/material e ainda requer matriz manual de T/cruzamento, espessuras, portas/janelas, movimento, iluminação e PNG.
- Bloqueio de visão e névoa não são funcionalidades atuais.

## 12. Persistência e histórico

### 12.1 Projeto e migração

O modelo portátil é `.atlas.json` UTF-8 compacto e `formatVersion: 4`; versões v1/v2 são normalizadas para v3 antes da migração v3→v4. `validateProject` migra em clone, valida o candidato e só o substitui após sucesso; rejeita IDs duplicados, referências de andar/camada inválidas, coordenadas/estilos fora de faixa, referências e PNGs raster inválidos. Dados exclusivos de fog/vision são eliminados na migração; não convertem `blocksVision` em `blocksLight`.

Outras migrações documentadas: camada `text` ausente, strokes legados de terreno convertidos em raster, defaults para propriedades de iluminação/path/eraser e compatibilidade com campos opcionais. Migração de terreno cria superfícies antes de remover os objetos antigos para que falhas não deixem estado parcial.

### 12.2 IndexedDB e dados

`storage.js` abre o banco `atlas-rpg-map-studio`, versão 3, com stores:

- `projects`: projeto salvo e metadados de última atualização.
- `assets`: biblioteca local compartilhada.
- `prefabs`: registros de prefab v1, acrescentados na versão 2 sem substituir os stores anteriores.
- `assetMetadata`: metadados locais de assets, acrescentados na versão 3 sem reescrever projetos/assets/prefabs.

Assets usados por objetos são referenciados por `assetId`; payloads não são duplicados por instância. Prefabs guardam referências e exigem substituto explícito se asset não está no projeto. A seleção de pasta é mediada por API do navegador e sincronizada somente por ação explícita.

### 12.3 Limites

Valores atuais no modelo importam mais que tabelas antigas:

- Projeto: até 10.000 objetos e 100 camadas; dimensões lógicas entre 100 e 100.000 px por lado.
- Arquivo portátil: até 320 MiB; serialização compacta em blocos de texto e checagem de bytes ao produzir o stream. Importação ainda lê o arquivo e faz parse/validação do objeto; isso requer memória proporcional ao documento.
- Asset: 15 MiB por arquivo importado, lados até 8.192 px, 32 megapixels, 35 MiB de caracteres embutidos por asset e 100 MiB agregado por categoria no projeto.
- Terreno: 10.000 superfícies, 40.000 tiles, 100 MiB de dados PNG.
- Raster path: 40.000 tiles e 100 MiB por caminho; limites de trabalho também aplicados.
- Histórico: 100 entradas na instância atual; snapshots podem compartilhar objetos/payloads imutáveis.

Limites de caracteres Base64/JSON não equivalem exatamente a bytes comprimidos em disco ou pico de memória. IndexedDB quota depende do navegador/dispositivo; o projeto não garante a capacidade física.

### 12.4 Undo/Redo e autosave

`DocumentHistory` registra par `before/after`, limpa redo após nova ação e compartilha refs de assets/tile. A operação de ferramenta deve ser atômica e uma confirmação de grupo deve formar uma única entrada. Autosave é agendado após alterações/migrações e verifica projeto/geração para não gravar timer de projeto antigo. Histórico não é armazenado como log permanente no IndexedDB; após reabrir, controles de Undo/Redo iniciam desabilitados.

## 13. Importação, exportação e assets

### 13.1 Assets

Importa PNG/JPEG/WebP/GIF/SVG. PNG original pode ser embutido; outros formatos são rasterizados para PNG; GIF é estático; SVG é sanitizado (scripts, conteúdo ativo e referências externas não permitidos). Dimensões são lidas/validadas antes de alocar canvas quando possível. `asset-import.js` cria thumbnails limitados e libera canvas/decoders temporários. Importação de pasta é serial, tem progresso, cancelamento entre arquivos e falhas por arquivo.

A biblioteca pagina resultados em blocos de 120 e usa miniaturas lazy-load. Metadados de organização ficam no store IndexedDB `assetMetadata`, separados do projeto v4 e da imagem: categoria personalizada, tags, favorito e coleções são relacionados por `assetId`. `filterAndPageAssets` e `getAssetLibraryFacets` são compartilhados entre biblioteca e seletor de texturas/tokens para busca, categorias hierárquicas, filtros e páginas, sem carregar miniaturas extras. A migração v2→v3 do banco cria apenas o store novo; remoção de asset e metadados é uma transação atômica. Ativos removidos do diretório que ainda são referenciados podem permanecer como `missing`; o projeto não perde silenciosamente a referência.

### 13.2 Arquivo `.atlas.json`

`project-file.js` serializa JSON compacto em chunks de 64 Ki caracteres, contando bytes UTF-8 e recusando exceder o teto portátil. `parseProjectFile` checa tamanho antes de `file.text()` e parse. O formato atual é schema v4; espaçamento não é schema. O app salva/reabre pelo IndexedDB e pode importar/exportar um arquivo editável para cópia/movimentação entre dispositivos.

### 13.3 PNG

`renderFullMap` rasteriza em identidade de câmera por tiles/bandas com bleed para não cortar objetos em fronteiras; não cria canvas do tamanho do mapa. A UI escolhe escala 1×–4×, dimensão/tamanho de tile, mostra estimativa/progresso e permite cancelar. A grade acompanha `project.grid.visible`, salvo override explícito. Export usa renderer Canvas 2D mesmo quando Pixi está selecionado.

Medições históricas cobriram mapas de várias dimensões e testes compararam dimensões PNG, pixels e fronteiras. Isso não prova dimensão lógica máxima, falhas forçadas de Blob/CompressionStream ou memória total.

### 13.4 Falhas ou limitações

- `CompressionStream` é requisito de PNG no fluxo atual; o Blob final pode exceder capacidade disponível.
- Não existe gravação direta para arquivo via stream nem garantia de cancelamento de trabalho que esteja em seção síncrona.
- Assets são embutidos para portabilidade; um projeto grande pode exigir memória alta no parse/decodificação.
- O limite de 320 MiB foi criado após quotas de payload distintas; não é promessa de que qualquer máquina possa importar/exportar até o teto.
- O problema original de OOM não foi reproduzido com seus arquivos; churn de um conjunto de assets ativo foi corrigido como problema separado.
- Os testes de exportação cobrem fronteiras e escalas selecionadas, não todas as fontes/filtros/textos/efeitos possíveis em todas as fontes instaladas.

# PARTE V — PROBLEMAS, LIMITAÇÕES E DÍVIDA TÉCNICA

## 14. Problemas conhecidos

Severidade classifica impacto conhecido/prioridade de investigação, não probabilidade absoluta. “Evidência” diferencia defeito reproduzido de lacuna/hipótese.

| ID | Tipo / gravidade | Descrição e reprodução conhecida | Impacto / módulos | Evidência e situação | Próxima solução / risco |
|---|---|---|---|---|---|
| K1 | Gate técnico; médio | Comparação sintética direta/regional de terreno ruidoso apresenta deltas RGB residuais; matriz manual não concluída. Reproduzir com harness/fixture equivalente, mantendo escala/contexto de renderer. | Pode impedir certificação de fidelidade do cache regional; `renderer.js`, `tests.js`. | Deltas foram observados e não receberam tolerância. Nenhum terreno vetorial real persistido foi encontrado; não se pode declarar pixel-perfect nem generalizar defeito para todo mapa. | Recuperar/gerar fixture legítima ou restringir decisão ao caminho testável; inspecionar RGB/alfa e fronteiras. Risco alto de mascarar diferença alterando tolerância ou ampliar custos. |
| K2 | Desempenho; médio/alto | Paths/terreno com noise podem demandar readbacks síncronos; primeiro render, pan/zoom e preview não se beneficiam da cache exata de mesma vista. | Quadros podem exceder 16,7 ms em fixtures densas; `renderer.js`, `noise-patterns.js`, `app.js`. | Perfis sintéticos atuais confirmam readback caro em certos casos. Candidato direto foi medido sem ganho e descartado. | Medir rivers/roads no fluxo real por fase antes de otimizar; preservar fallback e pixels. Risco de regressão visual e pressão de memória se cache aumentar. |
| K3 | Validação pendente; médio | Reuso de canvas em rasterização final de paths não recebeu smoke real integral nesta rodada histórica. | Possível regressão em gesto, undo/redo, salvar/reabrir e PNG; `path-raster.js`, `app.js`. | Equivalência exata de tile sintético e suíte documentadas; UI real, save/reopen, noise on/off ainda recomendados. | Fazer ciclo descartável no editor. Risco baixo/moderado; não repetir benchmark antigo sem motivo. |
| K4 | Limitação visual aceita; média | Junções com opacidade não 1 ou materiais diferentes não recebem patch; cada parede conserva sua composição/ordem individual. | Pode haver acúmulo/escurecimento ou transição visível no nó; `wall-geometry.js`, `renderer.js`. | Matriz sintética L/T/cruzamento, alfa/material, aberturas/luz e PNG executada; Ferramenta 4 aprovada em 07/11/2026 com ressalva explícita. | Evitar compor material/alfa artificialmente sem regra do produto; reabrir apenas com requisito visual e referência aprovados. |
| K5 | Continuidade visual; baixo/médio | Rios e estradas sobrepostos são compostos como objetos separados, sem união visual geral. | Sobreposição pode destacar costura/opacidade; renderer e modelo de path. | Limitação explicitamente registrada na Etapa 7; não confundir com linha central visual. | Avaliar composição superficial unificada com fixture e sem mudar geometria/editabilidade; risco em ordem de desenho, alpha, histórico e rasterização. |
| K6 | Qualidade artística não confirmada | Não há PNG histórico dos noise patterns percebidos como referência. | Não é possível provar recuperação ou regressão artística histórica; assets/gerador. | Os PNGs atuais coincidem com a fórmula reconstruída, mas comparação histórica impossível. | Obter referência aprovada antes de trocar frequência/contraste/escala. Risco de alteração artística sem critério objetivo. |
| K7 | Incidente não reproduzido | Relato antigo de Out of Memory sem arquivo exato ou passos disponíveis. | Memória de processo não totalmente observável; importer, renderer, storage. | Cache churn específico foi reproduzido/corrigido; não prova causa ou resolução do incidente original. | Se retornar, preservar projeto e coletar etapa/heap/processo/cache em máquina alvo. Não concluir ausência de vazamento. |
| K8 | Exportação/recursos | Dimensionamento máximo lógico pode exceder recursos práticos; PNG depende de Blob/CompressionStream e não grava direto em arquivo por stream. | Falha de export em dispositivos limitados; `renderer.js`, `app.js`, `project-file.js`. | Estimativas e testes até dimensões menores existem; memória real não foi medida. | Exercitar falhas e tamanhos representativos; avaliar File System Access/stream separadamente com fallback. Risco em compatibilidade de browser e integridade de download. |
| K9 | Backend experimental | Pixi apresenta diferença visual grande e suporte parcial. | Renderer não é intercambiável para texto/iluminação/terreno; `pixi-renderer.js`, interface. | Comparação pixel-delta e benchmarks registram divergências/regressões. | Não expandir backend até gates de equivalência e ganho. Risco alto de perda de recursos e comportamento. |
| K10 | Cobertura; baixo | Quota cheia, persistência prolongada, falhas físicas e ciclos extensos de troca de projeto/asset não são simulados completamente. | Condições de borda de storage e memória podem passar despercebidas. | Limitação explícita em auditorias de assets e etapa 6. | Testes de falha controlada, sem destruir dados reais. Risco de testes lentos e flakiness se dependem de quota do navegador. |

Não há evidência suficiente, na documentação/código consultados, para afirmar um defeito ativo geral de corte de texto/assets em PNG, perda de projeto em Undo/Redo ou corrupção dos formatos v3/v4. Isso não equivale a provar ausência desses defeitos.

## 15. Limitações atuais

| Categoria | Limitação (não necessariamente defeito) |
|---|---|
| Exportação | PNG é raster; mapa lógico de 100.000 px não é tamanho de export prático garantido; há Blob final, bandas e limites heurísticos. |
| Vetorial | Não existe exportador SVG significativo ou geral; PNG é a exportação visual completa atual. |
| VTT/print | Perfis PNG e prévia de impressão iniciais implementados; VTT estrutural ainda não selecionado por falta de contrato confiável no workspace. |
| Estradas/rios | União visual entre objetos independentes ausente; curvas e freehand mantêm fluxos diferentes. |
| Parede | Topologia não é adicionada automaticamente em paredes antigas; transformações de grupos conectados são restritas; junction patches possuem restrições de alpha/material. |
| Terreno | Tiles são dados persistidos e podem crescer; superfícies legadas achatadas não recuperam material original. |
| Noise | Catálogo atual pequeno; não há referência artística antiga verificável. |
| Assets | Catálogo embutido consome memória do projeto aberto; alvo de decode é soft e ativos usados ficam pinados; pasta local sincroniza manualmente. |
| Iluminação | Ray casting e sombras são 2D; contorno alfa pode recorrer a bounds retangulares; cache não mede memória total. |
| PixiJS | Parcial, experimental, sem várias features de produção e diferença visual não aceita. |
| Interface | Priorizada para desktop; sem colaboração/sync remoto. |
| Testes | Chromium/Windows predomina; automação sintética não cobre todos os navegadores, fontes, GPUs e operações prolongadas. |

## 16. Dívida técnica

| Item | Evidência | Oportunidade pequena | Risco/prioridade |
|---|---|---|---|
| `app.js` grande e muito acoplado | ~295 KB, concentra handlers, estado, fluxo de save/export, ferramentas e UI | Extrair somente após fronteira de comportamento com testes e quando alteração localizada demonstrar dor concreta | Não fazer refatoração geral; risco alto para estado, seleção, histórico e listeners. |
| `renderer.js` grande | ~212 KB; combina desenho, iluminação, caches, instrumentação e PNG | Continuar incrementos localizados; extrair helper apenas quando partilhado e isolado | Alto risco visual/cache; preservar comportamento byte/pixel e invalidation. |
| `tests.js` monolítico | ~417 KB; suíte de subsistemas em um módulo | Dividir por harness/arquivo em tarefa própria se tempos/navegação indicarem benefício, mantendo carregamento e contagem íntegros | Não misturar reorganização com mudança visual. |
| Estado visual vs persistido | Alguns sistemas são raster persistente, outros vetoriais e outros derivados | Documentar em cada mudança quais dados são fonte de verdade e cache descartável | Invalidação errada pode produzir imagem stale ou documento divergente. |
| Evidência histórica sem Git | Workspace não tem `.git`/commit metadata | Registrar datas, versões de fixtures, ambiente, checksums e fonte da medição nos relatórios | Não recriar commit history por inferência. |
| Dependência de fonte local | Texto usa Canvas/fontes do sistema | Testes explícitos com fontes disponíveis e comparação PNG; não assumir shaping uniforme entre máquinas | Embed de fonte tem questão técnica/licença e não é solução trivial. |
| Cobertura de UI manual | Testes automatizados provam helpers/pixels, não cada interação real | Manter smoke mínimo por mudança que afeta gesto, save/reopen, undo ou PNG | Automação browser pode ser frágil em página oculta; preferir visível e relatar limite. |
| Caches e métricas separadas | Vários budgets pertencem a subsistemas diferentes | Nomear sempre cache, unidade, pinning e se o valor é rígido/estimado | Métricas compostas podem induzir falsa segurança de memória. |

# PARTE VI — MELHORIAS E IMPLEMENTAÇÕES FUTURAS

## 17. Melhorias possíveis

| Melhoria | Problema/benefício esperado | Complexidade | Risco | Dependências/evidência necessária | Prioridade |
|---|---|---:|---:|---|---|
| Perfil real pareado de rios/estradas ruidosos | Diferenciar custo de primeiro render, pan/zoom e preview; selecionar gargalo real | Média | Baixo se diagnóstico apenas | Projeto descartável; fases limpas; fixture e contexto de editor; comparar noise ligado/desligado | Necessária, próxima investigação |
| Otimização localizada do passe de noise | Reduzir readbacks/loops repetidos sem alterar fórmula/pixels | Média/alta | Alto visual e memória | Ganho reproduzível na fase dominante, comparação RGBA e fallback buffered | Necessária somente após perfil |
| Smoke completo do path livre | Fechar lacuna em gesto, histórico, save/reopen e PNG | Baixa | Baixo | Projeto descartável e endpoint de teste; registro no relatório | Necessária para fechar incremento |
| Revisão em mapas reais de junções mistas | Confirmar alcance da limitação aceita em projetos reais sem reabrir geometria aprovada | Baixa/média | Baixo se apenas validação; alto se mudar composição | Casos reais e referência visual aprovada; manter alfa/material sem regra arbitrária | Opcional, posterior à aprovação da Ferramenta 4 |
| Culling/dirty regions | Reduzir trabalho fora da tela ou em alterações locais | Média/alta | Alto, pode perder pixels com efeitos/bleed | Profiling visível/fora de tela, bounds conservadores, referência pixel a pixel | Importante, após medir ordem do plano |
| União de superfície de caminhos | Remover sobreposição/seams entre objetos | Alta | Alto: ordem, alpha, geometria e persistência | Modelo precisa distinguir superfície/lago/rios; cenários reais e migração compatível | Opcional/funcional |
| Persistência/PNG em streaming direto | Reduzir picos de memória em mapas grandes | Alta | Alto de browser/IO e cancelamento | APIs alvo, fallback, falhas de escrita e arquivos reais | Opcional até evidência de necessidade |
| Histórico com orçamento/memória mensurado | Controlar snapshots raster crescentes | Média/alta | Alto: undo pode perder estado | Medição de referências/tiles e regra de descarte aprovada | Opcional; não alterar limite arbitrariamente |
| Exportação SVG híbrida | Fornecer conteúdo vetorial em apps terceiros | Alta | Alto de fidelidade/fontes/efeitos | Escopo explícito, fontes, rasterização de efeitos e fixture comparativa | Opcional |
| Ferramentas de asset tagging/coleções | Busca, favoritos e relatório de uso | Média | Médio: refs e memória | Aprovação da sequência Ferramenta 5/Etapa 7 | Tags/categorias/favoritos/coleções 6.1 concluídos; duplicatas/uso/disponibilidade/substituição pendentes |
| Andares semânticos | Organizar mapas de vários níveis | Alta | Alto: ordem/iluminação/persistência | Modelo de semântica separado da ordem e migração | Planejado, não iniciado |
| Pixi/WebGL produção | Avaliar melhor submissão de primitivas em grandes cenas | Muito alta | Muito alto, diferença visual medida | Resolver divergências e provar ganho end-to-end em projetos reais | Não recomendado agora |

## 18. Roadmap de implementação

P0 indica risco crítico à integridade/uso, P1 impacto importante, P2 útil e P3 opcional. **Não foi encontrado nesta revisão um defeito P0 ativo confirmado.** O status “bloqueado” é gate/evidência, não sinônimo automático de P0.

| ID | Implementação | Problema | Dependências | Prioridade | Complexidade | Estado |
|---|---|---|---|---|---|---|
| R0 | Preservar formato e validar atomicidade de dados em qualquer mudança | Risco transversal de corrupção | Model/history/storage/testes relacionados | P0 (regra contínua) | N/A | Obrigatório em todo incremento; não há bug atual confirmado. |
| R1 | Smoke de caminho livre: gesto, Undo/Redo, save/reopen, PNG e noise on/off | Fechar validação operacional do novo reuso de canvas | Projeto descartável e ambiente browser visível | P1 | Baixa | Pendente recomendado |
| R2 | Perfil de rios/estradas no editor: cold, pan/zoom e preview | Medir próximo custo real antes de otimizar | R1 é útil, mas não bloqueio técnico; fixtures e instrumentação | P1 | Média | Próxima implementação/investigação |
| R3 | Melhorar etapa de composição ruidosa conforme perfil | Reduzir custo síncrono de readback se confirmado | Resultado de R2 e equivalência pixel-level | P1 | Média/alta | Não iniciar por hipótese; candidato |
| R4 | Gate manual e formal do incremento 3 de topologia/junções | Concluir L/T/cruzamento, materiais/opacidade, aberturas, luz e PNG | Decisão explícita de limites ou correção | P1 | Média | Aprovado em 07/11/2026 com limitações explícitas |
| R5 | Completar caminho de paredes com mudanças pequenas baseadas em benchmark | Custo em cenas densas e movimento global | Baseline de 50/200/600 já existe; validar cenário relevante real | P1/P2 | Média | Implementação não iniciada |
| R6 | Concluir/mensurar emendas de parede após gate visual | Evitar costuras internas universais | R4 e fixtures de textura/transparência | P2 | Média | Correções locais existem; matriz incompleta |
| R7 | Reavaliar qualidade de ruídos com referência confiável | Percepção de mudança estética sem baseline | PNG histórico ou referência aprovada | P2 | Baixa para comparação; média para mudança | Bloqueado por referência ausente |
| R8 | Implementar culling adicional somente com perfil | Reduzir objetos/pixels fora de viewport | Evidência por cena e bounds/bleed; teste de saída | P2 | Média/alta | Diagnóstico, sem implementação validada |
| R9 | Matriz integrada após incrementos de desempenho | Detectar interação entre terrain/path/walls/lights/export | R1–R8 conforme escopo; fixture determinística | P1 antes de certificação etapa | Média | Pendente |
| R10 | Avaliar falhas de persistência/quota e ciclo prolongado | Cobrir riscos de assets/storage | Browser alvo e projeto descartável | P2 | Média | Parcial |
| R11 | Ferramenta 5 exportação local | PNG/impressão e pacote neutro para integração futura | Ferramenta 4 aprovada; VTT somente com especificação verificável | P2 | Alta | Destinos locais implementados e validados; contrato VTT/transferência não iniciado |
| R12 | Ferramenta 6 asset manager | Organização do catálogo | Ferramenta 5 | P2 | Média | 6.1–6.4 aprovadas no escopo local; sem substituição global |
| R13 | Ferramenta 7 andares semânticos | Edição por nível | Ferramenta 6 | P2 | Alta | Primeiro incremento funcional v4 e integração inicial; status B com limitações. Completar UI/persistência e matriz antes da aprovação final |
| R14 | SVG híbrido e streaming de arquivos | Formatos/picos de memória | Demanda e browser alvo claros | P3 | Alta | Avaliação, sem implementação |
| R15 | Promoção de Pixi/WebGL | Aceleração potencial | Equivalência, estabilidade GPU e performance demonstradas | P3 (não priorizar) | Muito alta | PoC somente |

A ordem 7.4.0.x vem dos relatórios especializados e deve ser conciliada com dependências reais. A pendência RGB 7.4.0.3 não bloqueia incrementos independentes; também não deve ser declarada aprovada ou apagada do histórico.

## 19. Próximas implementações concretas

### 19.1 Ferramenta 6 — gate final aprovado em 08/11/2026

- 6.1–6.4 estão aprovadas conforme seus escopos documentados; 6.4 implementa prévia comparativa e substituição explícita somente nas referências do mapa aberto.
- A ação cobre `assetId` de imagem e `fillAssetId` de textura com um único passo de Undo/Redo e autosave. Projetos/prefabs externos, assets e metadados globais não são reescritos nem consolidados; o projeto segue `formatVersion: 3`.
- Validação atual após remover um teste duplicado: `tools/scripts/check-js.cmd` passou e `/tests.html` concluiu **175/175**, sem falhas. O teste determinístico cobre salvar/reabrir, exportação/importação v3, metadados e vínculos independentes.
- Smoke visível em origem isolada confirmou seleção, comparação de metadados, contagem, confirmação, Undo/Redo, autosave e reabertura. A base de teste foi limpa e reaberta com zero projetos/assets/metadados.
- Decisão: Ferramenta 6 aprovada para o escopo local implementado. Limitação aceita: não há substituição global em outros projetos ou prefabs; não há cópia de metadados.

### 19.2 Ferramenta 7 — auditoria pré-implementação (registro histórico)

- A análise do modelo, renderer, editor, histórico, armazenamento, exportação e prefabs está registrada em [FERRAMENTA-7-ARQUITETURA-E-MIGRACAO.md](./FERRAMENTA-7-ARQUITETURA-E-MIGRACAO.md).
- A auditoria mantém as decisões-base já aprovadas: `layer.order` como única ordem global, formato v4 com leitura/migração v1–v3, eventos background legados preservados, isolamento de luz/oclusão por andar e duplicação com remapeamento/preflight.
- Classificação daquela auditoria: **C — PRECISA DE CORREÇÕES**. Foram identificados riscos na duplicação com camadas compartilhadas intercaladas, fallback/seleção de andar, referências topológicas e âncoras de terreno, seleção/cache/exportação, escolha de camada de prefab e sequência/persistência da migração. O IndexedDB v3 é independente da versão do formato portátil e não exige bump do banco.
- Decisão obtida nesta auditoria: `backgroundFill` segue o escopo da camada após a migração; os eventos v3 permanecem no único andar original. Restam as condições técnicas/documentais descritas na proposta e no plano.
- Naquela auditoria, nenhum modelo, renderer, formato de projeto, banco ou projeto salvo havia sido alterado. A retomada e o estado atual estão registrados abaixo.

### 19.3 Ferramenta 7 — retomada e incremento inicial funcional

- Implementados formato portátil v4, migração segura/idempotente v1/v2/v3→v4 e validação em clone antes da substituição; IndexedDB permanece v3. `backgroundFill` segue a camada e projetos migrados preservam os eventos do andar inicial.
- Corrigidas operações atômicas de duplicação/exclusão de camadas e andares, com remapeamento de topologia/IDs, referências explícitas, preflight de limites, superfícies raster e assets sem duplicar payloads. A duplicação preserva a posição relativa a camadas compartilhadas na ordem global.
- Integrados controles e estado de andar no editor, seleção/hit-testing, fallback de navegação, renderer Canvas 2D/cache, iluminação/oclusão, prefabs e PNG. `layer.order` segue sendo a única ordem de composição.
- Arquivos alterados: `wwwroot/src/model.js`, `layer-operations.js`, `floor-operations.js`, `renderer.js`, `app.js`, `prefabs.js`, `layer-policy.js`, `wall-topology.js`, `tests.js`, `wwwroot/index.html`, `wwwroot/styles.css` e os três documentos da Ferramenta 7.
- Validação automatizada: `tools/scripts/check-js.cmd` passou; `/tests.html` concluiu **187/187** sem falhas na origem local isolada `http://localhost:5182/`. A cobertura inclui migração, atomicidade/Undo/Redo, ordem global, fallback, persistência de andares no IndexedDB, isolamento de cena/cache e PNG.
- Smoke de UI isolado confirmou criação/troca de andar, seis camadas, Undo/Redo, autosave e reabertura com os dois andares, selecionando o de maior ordem. O projeto sintético foi removido e o IndexedDB isolado ficou sem projetos/assets/prefabs/metadados. O navegador integrado não suporta `window.prompt()`, então duplicação/exclusão/renomeação não foram verificadas manualmente; operações subjacentes têm testes automatizados.
- Limitações: a inspeção visual manual completa e os casos de persistência/Undo/Redo para cada ação da UI ainda estão pendentes; a matriz visual em escalas 1×–4× não foi completada. **Classificação do incremento: B — funcional com limitações documentadas.**
- Próximo incremento recomendado: substituir prompts agrupados por controles acessíveis e testáveis, validar persistência/Undo/Redo das operações da UI e concluir os casos pendentes de escopo de renderer/editor/exportação antes de declarar a Ferramenta 7 aprovada.

**Trabalho independente do renderer concluído nesta retomada:** smoke operacional de caminho livre e perfil sintético atual de rio/estrada (primeiro render, pan, zoom e preview), com evidência, limitações e números registrados em [ETAPA-7.4.0-AUDITORIA.md](./ETAPA-7.4.0-AUDITORIA.md). A 7.4.0.3 continua bloqueada por falta de decisão visual; sua proposta de tolerância não foi aprovada.

### 19.4 Ferramenta 7 — UI acessível, operações e validação visual (09/11/2026)

- Controles separados substituíram prompts agrupados; renomeação valida nome vazio/duplicado e limita o campo a 80 caracteres. Duplicação e exclusão mostram prévias; exclusão oferece transferência explícita ou remoção de conteúdo. Cancelamento não muta o projeto; último andar e último visível são protegidos.
- Operações reais foram exercitadas por automação do navegador integrado: criar, renomear, reordenar, ocultar/exibir, duplicar, excluir por transferência ou remoção, cancelar, validar nomes e trocar de andar em estado transitório. Undo/Redo foi exercitado; autosave observado para criação/renomeação/duplicação e reabertura confirmou o maior andar visível. Não foi interação humana manual e não há harness E2E persistido.
- Corrigidas a sobreposição da barra de ações em viewport estreito e a seleção inválida ao ocultar o andar ativo. Uma regressão do PNG também foi reproduzida: bleed calculado com paths/paredes de outros andares alterava a origem dos tiles. O estimador agora recebe o andar exportado e considera apenas layers visíveis próprias e compartilhadas.
- `tools/scripts/check-js.cmd` passou; `/tests.html` concluiu **187/187** sem falhas ou skips na execução final. Um primeiro teste falhou por path sintético inválido, corrigido antes da execução final.
- Fixture isolada: dois andares, camadas próprias/compartilhadas, backgrounds, vetor/texto/imagem, terreno/path raster, paredes/aberturas, luz e bloqueador. PNGs dos dois andares em 1×–4× tiveram as dimensões esperadas e foram pixel-idênticos ao mesmo projeto filtrado sem conteúdo de outros andares. Comparações entre tiles 128/512 não foram pixel-idênticas: Entrada teve 3.267 diferenças (Δmáx. 2) em 1× e 711.799 (Δmáx. 4) em 4×; Mezanino 0 em 1× e 1.269 (Δmáx. 6) em 4×. Não se adotou tolerância. Ghost/reference floor não foi localizado; inspeção visual integral e investigação das diferenças de tile seguem pendentes.
- Arquivos do incremento: `wwwroot/src/app.js`, `floor-operations.js`, `renderer.js`, `tests.js`, `wwwroot/index.html`, `wwwroot/styles.css`, `tools/scripts/local-test-server.js` e os três documentos da Ferramenta 7. Fixture `F7 fixture isolada` removida; IndexedDB isolado verificado com zero projetos/assets/prefabs/metadados. O servidor foi encerrado e a porta 5183 confirmada sem listener.
- **Classificação do incremento e da Ferramenta 7: B — funcional com limitações.** Próximo gate: investigar diferença de tiles a 4×, concluir inspeção visual/ghost, e persistir testes de UI que cubram Undo/Redo, autosave e reabertura por operação.

# PARTE VII — TESTES E VALIDAÇÃO

## 20. Estado dos testes

### 20.1 Tipos de validação disponíveis

- **Sintaxe:** `tools/scripts/check-js.cmd` confere os módulos JavaScript, não semântica visual.
- **Modelo/geometria:** funções de projeto, camadas, validação, grade, curvas, colisões, topologia e oclusão.
- **Renderer:** testes Canvas para composição, transparência, textura, seams, iluminação, cache e invalidação.
- **Persistência/histórico:** testes de IndexedDB, migração/JSON, Undo/Redo, Prefabs e compartilhamento de payloads em fixtures.
- **Exportação:** PNG decodificado, dimensão, pixels amostrados/integrais, tiles, fronteiras e diferentes escalas.
- **Performance:** páginas de harness para terrain/noise, paths, assets, parede, culling, viewport cache, Pixi equivalence e stress PNG.
- **Manual:** smoke tests datados e escopados nos relatórios; muitos não cobrem a matriz completa nem outros browsers.

### 20.2 Resultado mais recente registrado

O relatório de pausa de **08/11/2026** registra `tools/scripts/check-js.cmd` aprovado e `/tests.html` **175/175**, sem falhas; esse é o baseline histórico. Nesta retomada, `tools/scripts/check-js.cmd` passou e `/tests.html` concluiu **187/187**, sem falhas, na origem local isolada `http://localhost:5182/`. A suíte cobriu migrações v1–v4, fallback, operações atômicas/Undo/Redo, ordem global, persistência de andares no IndexedDB, isolamento de renderer/cache e PNG. O smoke de UI isolado confirmou criação/troca de andar, Undo/Redo, autosave e reabertura com dois andares; o projeto sintético foi removido. As operações de duplicar/excluir/renomear não foram manualmente exercitadas porque o navegador integrado não suporta `window.prompt()`. Não houve alteração de dados da origem principal.

**Atualização mais recente — 09/11/2026:** após a implementação dos controles e da correção de bleed por andar, `tools/scripts/check-js.cmd` passou e `/tests.html` concluiu **187/187** na origem isolada `http://127.0.0.1:5183/`. A execução final não teve falhas/skips; houve uma falha intermediária de fixture sem `pathKind`, corrigida antes de repetir a suíte. UI real foi automatizada no navegador integrado. Os PNGs dos dois andares foram gerados em 1×–4×, com dimensões corretas e igualdade de pixels (zero diferenças) entre o projeto completo e uma variante sem objetos do outro andar. O teste de comparação entre tiles 128/512 encontrou diferenças registradas em 19.4, ainda sem tolerância aprovada. A inspeção completa de ghost/reference floor e do renderer/exportação continua pendente.

Resultados mais antigos (46/46, 117/117, 135/135, 141/141, 156/156, 161/161, 162/162 etc.) pertencem a snapshots distintos e não devem ser somados ou comparados como se tivessem o mesmo conjunto de testes.

### 20.3 Lacunas

- Testes sintéticos não validam aparência em projeto real nem todas as fontes/ambientes.
- Nenhum terreno vetorial real persistido com noise ativo foi encontrado; não usar fixture básica de renderer para alegar cobertura regional.
- A matriz manual nova cobre fixtures sintéticas L/T/cruzamento, material/opacidade, aberturas, luz e PNG; não substitui verificação em mapas reais nem aprovação visual universal de materiais mistos/transparência.
- O smoke operacional solicitado para caminho livre foi concluído nesta retomada; não confirma gravação física do download nem cobertura em outros browsers.
- OOM original, quota cheia, falha física de disco e memória total do processo não foram reproduzidos/medidos.
- Uma comparação de pixels que usa um limite por canal em um teste local não aprova a tolerância de outra etapa.
- Suíte rodando em página oculta pode ficar parada em `requestAnimationFrame`; execução deve ser observada em página visível, sem desativar testes.
- Na Ferramenta 7, a comparação completa vs. andar isolado passou em pixels nas escalas 1×–4×. Em 24/11/2026 o exportador normalizou o mosaico interno em 512 px e passou a exigir igualdade RGBA entre mosaicos 128 e 512 em 1×/2×/4×. `/tests.html` passou em 188/188; não foi usada tolerância. A UI foi automatizada parcialmente, mas ainda não existe harness E2E reutilizável. Ghost/reference floor não existe no código atual e não foi criado. Inspeção visual integral em mapa real permanece pendente.

## 21. Matriz de validação

| Funcionalidade | Teste automatizado | Teste manual | Persistência | Undo/Redo | PNG | Situação |
|---|---|---|---|---|---|---|
| Distribuição de assets | Seed, espaçamento, limites, refs e camada | Prévia/confirmação em gesto documentada | IndexedDB/asset refs documentados | Uma operação testada | 1×/2× testado | Implementada; não significa Etapa 7 concluída. |
| Terreno raster | Tiles, fronteira, limits e pixels | Pintura e controles em alguns fluxos | v3/tiles testados | Compartilhamento e restore de tiles testados | 1×–4× em fixtures | Implementado; cenário regional vetorial real ausente. |
| Mistura inteligente | Determinismo/material/atomicidade | Chromium; revisão artística limitada | v3 compatível | Testado | Testado 1×–4× | Ferramenta aprovada em escopo. |
| Path freehand raster | Tiles/PNG exatos vs implementação antiga | Gesto real, inspeção Canvas, Undo/Redo, salvar/reabrir concluídos | Smoke no IndexedDB isolado; limpo após reload | Smoke manual concluído | PNG 1.400 × 1.000 validado; download físico não confirmado | Validação operacional concluída para o escopo exercitado. |
| Curva Bézier | Geometria/alças, model | UI de edição parcialmente documentada | Dados no projeto | Histórico documentado | Caminho Canvas | Confirmada, cobertura não exaustiva. |
| Ruído vetorial em paths | Fórmula, cache, invalidação e pixels em fixtures | Perfil sintético atual 80 pontos separado por primeiro render, pan, zoom e preview | Configuração salva; patterns locais | Cobertura seletiva | Export testa fixture | Perfil não mediu latência física; nenhuma otimização foi iniciada. |
| Emendas de parede | Pixel tests de malha e junções | Matriz completa pendente | Relações v3 e prefabs testados | Testes de conexões e movimento | Fronteira de tile testada | Incremento 3 bloqueado formalmente. |
| Iluminação/oclusão | Geometria, portas/janelas, alpha e pixels | Smoke documentado em alguns cenários | Configurações v3 | Movimento e estado cobertos em parte | PNG com luz em fixture | Aproximação 2D, não certificação universal. |
| Projeto JSON/migração | Validadores, versões, PNG/Base64 | Import de amostra real documentada | IndexedDB, arquivo editável | Histórico reinicia após reopen | Não aplicável | v3; 320 MiB não é promessa de memória. |
| Assets | Formatos, limites, SVG sanitization, erros e thumbnails | Biblioteca/folder smoke parcial | IndexedDB | Referências compartilhadas | PNG e assets em fixtures | OOM original desconhecido; quotas não simuladas. |
| Prefabs | Validação, transformações, refs/topologia | Inserção/preview e cancelamento documentados | Store v2 testado | Uma inserção por ação | Pixels/espelhamento testados | Ferramenta concluída no escopo documentado. |
| PNG tiled/bands | Dimensões, pixels, grade, seams, escalas | Download nem sempre inspecionado após UI | Export não altera documento | Não aplicável | Nativo | Limites extremos e memória total não cobertos. |
| Andares semânticos e UI da Ferramenta 7 | Migração, escopo, operações, Undo/Redo e PNG | Harness Playwright persistente em Edge: criação, Undo/Redo, ocultação/fallback, duplicação, exclusão por transferência e reabertura — 10/10 PASS | Autosave confirmado no ciclo da UI e reabertura real do projeto | Exercitado nas operações cobertas pelo harness | Ambos andares 1×–4×; mosaicos 128/512 iguais em pixels após correção | **Funcional com lacunas E2E adicionais e inspeção visual**: renomeação/reordenação/removal completo/exportação pela UI e assets/raster/paredes no E2E persistente permanecem pendentes; Ghost não existe e não foi criado. |
| Pixi PoC | Testes de interface, camera/sprites e fixture | Inspeção incompleta | Usa projeto comum | Não é backend de edição independente | PNG delegado ao Canvas | Experimental; diferença de pixels não aprovada. |
| Cache regional 7.4.0.3 | LRU, pressão, fallback e export | Comparação manual incompleta | Dados fonte preservados | Sem mudança de conteúdo | Testes sintéticos e reais raster | Bloqueado por RGB residual/fixture. |

# PARTE VIII — DECISÕES E REGRAS DE DESENVOLVIMENTO

## 22. Decisões arquiteturais

| Decisão | Razão/evidência | Não reabrir sem |
|---|---|---|
| Canvas 2D é produção e referência | Único backend com suporte integral; Pixi tem diferenças visuais e não possui iluminação/texto/terreno completos | Perfil real que prove gargalo, plano por sistema e equivalência funcional/visual. |
| PixiJS permanece opt-in, local e experimental | PoC foi útil para investigar, mas diferenças e regressões não autorizam promoção | Comparação de pixels por recurso, benchmarks em projetos reais e validação em browsers/GPU. |
| Sem Workers/OffscreenCanvas neste ciclo | Restrição explícita; primeiro devem ser usados perfis e otimizações Canvas 2D | Um perfil atual que prove bloqueio main-thread e estratégia de cancelamento/fallback/lifecycle aprovada. |
| Nenhum fog/vision | Subsistema removido; migração descarta somente dados exclusivos legados | Nova decisão de produto e compatibilidade independente; não inferir de docs históricos. |
| Schema `.atlas.json` v3 é o formato atualmente implementado | A Ferramenta 7 tem direção v4 aprovada, mas a auditoria pré-implementação C ainda exige correções e decisão de escopo de `backgroundFill` | Gate documental resolvido e migração/testes compatíveis; a auditoria atual não autoriza implementação. |
| Cache é transitório | Projeto preserva fonte editável; caches são reconstruíveis e não mudam export | Evidência de necessidade de persistência e estratégia de invalidação/compatibilidade. |
| Cache regional duro de 48 MiB | Guardrail de memória explícito para cache regional | Medição de working set/benefício e decisão formal; não aumentar para mascarar fallback. |
| Cache de imagens 128 MiB é best-effort | Imagens usadas ficam pinadas para evitar churn e não somem visualmente | Nova política de redução de resolução com qualidade/export preservados. |
| Não desfixar recursos ativos | O teste real identificou churn ao despejar imagens ainda referenciadas; cache-alvo não é limite total | Outra estratégia testada contra decodificação repetida e fidelidade. |
| Preservar assets e referências | Instâncias referenciam `assetId`, prefabs não duplicam payload; portabilidade de projeto mantém dados embutidos | Migração verificável e plano de recuperação de refs ausentes. |
| Preservar Undo/Redo e operação atômica | Ferramentas em lote e raster têm snapshot/commit; falha não pode deixar metade da mudança | Não reduzir histórico nem mudar granularidade sem requisito e testes. |
| PNG export independente do viewport | Câmera/caches de viewport são apresentação transitória; export deve representar documento completo | Nunca trocar por screenshot do editor; nova estratégia deve comparar pixels e fronteiras. |
| Tolerâncias visuais não se propagam | Diferenças Canvas/Pixi e regional são distintas; tolerância mascara classes diferentes de defeito | Acordo por recurso, fixture e métrica independente (RGB e alfa). |
| Não declarar memória total por estimativa | RGBA/caches/heap não incluem processo/decoder/canvas/GPU completamente | Ferramenta de medição com escopo demonstrado e ambiente explicitado. |
| Sequência Ferramentas 5–7 condicionada | Plano de Etapa 7 registra dependências reais e gate da Ferramenta 4 | Aprovação explícita do gate anterior, sem apagar correções existentes. |

## 23. Regras para futuras implementações

1. Ler primeiro `README.md`, plano vigente e relatório canônico correspondente; usar documentos antigos como histórico, não como requisito atual automático.
2. Confirmar no código os pontos centrais da mudança e testar a implementação, não apenas a UI ou um resumo documental.
3. Registrar estado como implementado, validado, parcial, bloqueado, experimental, não iniciado ou não determinado; não substituir esses termos por “concluído” genérico.
4. Fazer uma alteração pequena por vez; não reescrever `app.js` ou `renderer.js` para resolver um caso localizado.
5. Antes de otimizar, reproduzir o custo atual e medir baseline em fixture comparável; se a hipótese falhar, removê-la e registrar por que.
6. Separar primeira composição, render estático, pan/zoom e preview. Uma cache de resultado estático não prova interação rápida.
7. Não tratar Canvas síncrono como FPS, latência física ou GPU concluída.
8. Não reapresentar números absolutos sem browser, viewport, tamanho do mapa, fixture, aquecimento, amostras e escopo medido.
9. Não aumentar cota de cache, remover pinning ou mudar policy por resultado de métrica isolada; respeitar cache regional ≤48 MiB e imagem decodificada alvo 128 MiB best-effort.
10. Não alterar fórmula/seed/parâmetros visuais do noise nem tolerâncias RGB/alfa sem referência adequada e comparação.
11. Preservar versão v3, migração, IDs, asset refs, Undo/Redo, autosave, invalidação de cache e PNG. Mudança de schema exige defaults e round-trip de fixtures legadas.
12. Rasterizações têm de validar limites antes de commit e deixar projeto intacto em falha; operações de gesto devem ter granularidade de histórico intencional.
13. Ao alterar renderer, testar viewport e PNG: as duas composições compartilham funções, mas diferem em câmera, tile, bleed, escala e filtros.
14. Fazer smoke manual quando mudar gesto, ferramenta, cursor, preview, camada, conexão, cancelamento ou fluxo de abertura; anotar exatamente o que não foi testado.
15. Executar `tools/scripts/check-js.cmd` e `/tests.html` para incrementos de código. Em tarefa documental, validar links/nome de arquivos; não afirmar teste reexecutado se só existe registro anterior.
16. Testar Undo/Redo em alteração de documento; save/reopen em alteração persistente; PNG em alteração visual; comparação de pixels quando apropriado.
17. Usar mapa descartável e conferir que original, backup e projeto ativo não foram modificados em tarefas de validação.
18. Em datasets ausentes, registrar ausência e continuar em trabalho independente; não procurar indefinidamente uma fixture conhecida indisponível.
19. Não reabrir etapa bloqueada sem evidência nova, mas também não deixar bloqueio bloquear trabalho independente e seguro.
20. Não promover Pixi, WebGL, Workers ou OffscreenCanvas sem autorização/requisito, perfil e gates de equivalência.
21. Atualizar documentação especializada só quando houver evidência nova; este documento mestre consolida e aponta para elas, não as substitui.
22. Se histórico e código divergirem, o código atual define o que existe; relatório mais recente define o estado da validação, explicitando a divergência.
23. Antes de encerrar, registrar arquivos alterados, medições, testes, limitações, próximo passo e se código de produção foi modificado.

# APÊNDICE A — FONTES E LIMITES DA CONSOLIDAÇÃO

## A.1 Fontes consultadas

- [`README.md`](../README.md)
- [`ETAPA-5.6-AVALIACAO.md`](./ETAPA-5.6-AVALIACAO.md)
- [`ETAPA-6-AVALIACAO.md`](./ETAPA-6-AVALIACAO.md)
- [`ETAPA-7-PLANO.md`](./ETAPA-7-PLANO.md)
- [`ETAPA-7-PLANO-DE-VALIDACAO.md`](./ETAPA-7-PLANO-DE-VALIDACAO.md) — histórico
- [`ETAPA-7.4.0-AUDITORIA.md`](./ETAPA-7.4.0-AUDITORIA.md)
- [`RENDERER-PERFORMANCE.md`](./RENDERER-PERFORMANCE.md)
- [`RENDERER-NEXT-STEPS.md`](./RENDERER-NEXT-STEPS.md)
- [`RENDERER-AUDIT-2026-11.md`](./RENDERER-AUDIT-2026-11.md)
- [`TEXTURES-WALLS-NOISE.md`](./TEXTURES-WALLS-NOISE.md)
- [`ASSET-MEMORY-STABILITY.md`](./ASSET-MEMORY-STABILITY.md)
- [`WEBGL-STAGE-7.3.0.md`](./WEBGL-STAGE-7.3.0.md)
- [`WEBGL-RENDERING-ASSESSMENT.md`](./WEBGL-RENDERING-ASSESSMENT.md)
- Código e testes atuais em `wwwroot/src/`, `wwwroot/tests.html`, `wwwroot/tests/fixtures/`, `wwwroot/assets/noise/` e `tools/scripts/`.
- Checkpoints disponíveis até o 058; incluem decisões recentes de paths, ruído e junções.

## A.2 O que não pôde ser confirmado

- Não há metadados Git neste workspace; commit, branch e diff completo histórico não podem ser verificados.
- Não foi localizado projeto persistido com terreno vetorial ruidoso para revalidar a 7.4.0.3.
- Não há referência PNG antiga dos noise patterns; a aparência histórica não pode ser comparada.
- Não foi reproduzido o Out of Memory original.
- Memória total do processo/GPU e capacidade real máxima de exportação não foram medidas.
- Não foi reexecutada suíte/benchmark durante a criação deste documento; resultados recentes são os registros datados citados.
- O smoke operacional de caminho livre 7.4.0.4 foi concluído na retomada; permanecem pendentes os smokes de outras linhas das matrizes, em especial a matriz visual completa da 7.4.0.3.

## A.3 Arquivos de saída e mudança feita nesta tarefa

A consolidação inicial criou `docs/ATLAS-DOCUMENTACAO-MESTRE.md`; este apêndice descreve aquela rodada e não é inventário das atualizações documentais posteriores. As revisões posteriores mantiveram o escopo em documentação, sem alterar código de produção, testes ou configuração.

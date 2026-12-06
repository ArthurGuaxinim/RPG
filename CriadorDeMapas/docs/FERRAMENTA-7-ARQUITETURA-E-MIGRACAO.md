# Ferramenta 7 — proposta de arquitetura de andares e camadas semânticas

**Estado atual:** implementação incremental em andamento. O primeiro incremento funcional de modelo/migração v4 e integração inicial do escopo de andar foi implementado; a Ferramenta 7 não está concluída nem aprovada como um todo.  
**Base examinada:** modelo, renderer Canvas 2D, editor, histórico, armazenamento, exportação e prefabs existentes.  
**Decisão de gate:** decisões-base aprovadas permanecem. A auditoria pré-implementação da seção 12 é histórica; as correções executadas e as limitações atuais constam na seção 13. O usuário confirmou o escopo por camada para `backgroundFill`.

## 1. Estado confirmado antes da implementação da Ferramenta 7

- `model.js` define seis tipos lógicos de camada: background, drawing, text, assets, occlusion e lighting. Uma camada tem `id`, `type`, `order`, `visible`, `locked` e `opacity`; há suporte a várias camadas do mesmo tipo.
- `objects[]` e `terrainSurfaces[]` referenciam a camada por `layerId`. Uma superfície de terreno também pode usar `beforeObjectId` para manter a posição relativa a um objeto.
- `sortLayers()` e o renderer usam `layer.order` como sequência global de desenho. O editor também move/reordena camadas nessa sequência.
- A camada ativa é estado de interface (`activeLayerId`). As operações de documento são agrupadas em snapshots de `DocumentHistory`; salvar e autosave persistem o projeto.
- O renderer percorre as camadas em ordem global. A iluminação e os bloqueadores são atualmente reunidos a partir do projeto inteiro; portas/janelas são associadas às paredes por referências de objeto.
- O preenchimento `project.background` é desenhado ao visitar **cada** camada do tipo `background`. Como o editor permite duplicar/criar esse tipo, múltiplas camadas background são possíveis hoje.
- Prefabs armazenam objetos e referências aos tipos/camadas de origem, não andares; a inserção resolve camadas compatíveis no projeto de destino.
- O formato de projeto é v3 e o IndexedDB está na versão 3. O modelo atual aceita projetos v1/v2 e os normaliza para v3.
- `validateProject` exige IDs únicos por coleção, valida `layerId` de objetos/superfícies e valida conexões topológicas de parede/aberturas. `beforeObjectId` só é validado como string: o modelo não confirma que o objeto existe ou pertence à mesma camada.
- As relações de parede são `wallTopology.nodeIds`, `wallTopology.segmentIds` e `wallConnection: { wallId, segmentId, startT, endT }`. A validação atual não verifica se parede e abertura pertencem ao mesmo escopo de camada.
- O renderer atual invoca o passe agregado de iluminação ao visitar cada camada visível do tipo `lighting`; várias camadas desse tipo repetem o passe completo.
- Os handlers atuais de camada são insuficientes como base direta para duplicação/exclusão segura: `duplicateLayer()` copia objetos com IDs topológicos/conexões intactos e não copia superfícies; `removeLayer()` remove objetos/camada, mas não as superfícies raster. A validação posterior pode rejeitar o projeto excluído ou a duplicação com segmentos repetidos.

## 2. Modelo proposto

```js
project.floors = [
  { id: "uuid", name: "Andar 1", order: 0, visible: true }
];

layer.floorId = "uuid"; // camada pertencente a um andar
layer.floorId = null;   // camada compartilhada
layer.backgroundFill = true | false; // somente relevante para type === "background"
```

- Um andar é uma classificação semântica e uma unidade de navegação/edição; não é uma ordem de composição.
- `floor.order` ordena apenas a navegação e determina qual andar pode ser oferecido como referência inferior. Não participa de `sortLayers()` nem da renderização.
- `layer.order` permanece o único z-order global. Para uma renderização de andar, o renderer percorre a mesma sequência e inclui camadas do andar selecionado e compartilhadas. Não se cria `floor.layerOrder`.
- Objetos e superfícies continuam ligados somente a `layerId`; o andar efetivo é derivado da camada. Isso evita duas fontes independentes de associação. `floorId: null` significa compartilhado.
- Cada andar novo recebe ao menos uma camada de cada um dos seis tipos lógicos. Camadas adicionais continuam permitidas, respeitando o limite atual de 100 camadas; criar os seis tipos em um andar deve falhar antes da mutação se esse limite for excedido. Sem camadas extras, esse teto permite no máximo 16 andares. A camada background de um andar novo não redesenha automaticamente o preenchimento global.
- A validação v4 exige ao menos um andar, IDs de andar únicos, `floor.order` inteiro e único, nome não vazio com até 80 caracteres, `visible` booleano e exatamente um `layer.floorId` por camada: referência existente ou `null`. `backgroundFill` é booleano em toda camada e só pode ser verdadeiro em `background`. Cada andar deve manter ao menos uma camada própria de cada um dos seis tipos; camadas compartilhadas não satisfazem essa regra. Os IDs são únicos dentro de cada coleção, sem exigir igualdade de namespace entre tipos diferentes.
- Nomes de andares são únicos após trim e comparação sem distinção de caixa; isso evita escolha ambígua na UI sem impor restrição nova aos nomes de camadas.
- `floor.order` cresce de baixo para cima: menor ordem significa andar inferior. `activeFloorId` continua sendo estado de interface, fora do histórico. Ao abrir, selecionar o andar visível de maior ordem. Não permitir ocultar o último andar visível; ao ocultar/remover o ativo, selecionar o próximo visível acima e, se não houver, o visível de maior ordem abaixo.
- Ao trocar de andar, encerrar a interação transitória sem aplicar alterações parciais, limpar seleção/handles/marquee/overlays e resolver `activeLayerId` para uma camada editável daquele andar; se nenhuma servir, escolher a primeira camada compatível em `sortLayers()` que esteja visível e desbloqueada, ou deixar a ferramenta sem destino com aviso explícito. Camadas compartilhadas só se tornam destino após escolha explícita.
- A visibilidade efetiva de uma camada é `layer.visible && (layer.floorId === null || floor.visible)`. Camadas ocultas e conteúdo de outros andares não participam de desenho, seleção, hit-testing ou exportação do andar ativo.

## 3. Fundo global e compatibilidade visual

O preenchimento é hoje um efeito da visita a cada camada `background`, não uma entidade independente. `drawMapContentImpl` executa o preenchimento na ordem global, condicionado à visibilidade da camada, usando a opacidade da camada; em seguida compõe seus objetos e superfícies. Não há contexto de andar hoje.

O mapeamento v3→v4 pode preservar exatamente os pixels do único andar migrado ao marcar os eventos antigos. Isso, porém, não determina o significado desses eventos depois que existem vários andares:

1. A decisão já aprovada — preservar todos os eventos legados — permanece intacta para a migração de um projeto v3 para seu único andar.
2. `backgroundFill` não deve ser interpretado automaticamente como global em todas as projeções de andar: a proposta ainda não define se ocultar o andar de origem, mover sua camada ou excluir a camada deve afetar exportações de outros andares.
3. **Decisão confirmada pelo usuário:** manter cada evento associado à camada. Ele só é executado quando essa camada está no escopo renderizado (compartilhada ou do andar exportado), está visível e aparece naquela posição de `layer.order`; mover a camada move o evento, ocultar o andar o suprime e excluir a camada remove o evento após confirmação. Camadas novas recebem `backgroundFill: false`; o background inicial do projeto continua sendo evento único. Isso preserva o v3 migrado no único andar original, sem tornar o evento global para os andares futuros.
4. A alternativa de manter os eventos globalmente no documento, independentes de `floor.visible`/`floorId`, foi avaliada e não adotada. Essa alternativa faria ocultar/excluir uma camada de um andar alterar o fundo de todos os andares.

Em ambas as alternativas, `project.background` continua sendo a fonte do evento; não se adiciona uma segunda ordem. Testar pixels do v3 antes/depois com backgrounds duplicados, ordenados, ocultos e parcialmente opacos, incluindo terreno/superfícies associados.

## 4. Operações e comportamento do editor

### Andares

- **Criar:** adicionar andar com ID novo e seis camadas vazias compatíveis, inseridas ao fim da ordem global de camadas. Selecioná-lo como andar ativo.
- **Renomear:** alterar somente o nome; validar string não vazia, limite de 80 caracteres e unicidade após trim e comparação sem distinção de caixa.
- **Mover/reordenar:** alterar somente `floor.order`; camadas e desenho não mudam de ordem.
- **Duplicar:** oferecer prévia/contagem e duplicar as camadas, objetos e superfícies do andar; camadas compartilhadas não são copiadas. Inserir cada camada copiada imediatamente após sua camada de origem na ordem global e reindexar de modo estável. Assim, para uma sequência `A1, shared, A2`, a projeção original continua `A1, shared, A2` e a nova continua `A1-cópia, shared, A2-cópia`; não inserir todas as cópias no fim.
- Ao duplicar uma camada de andar com `backgroundFill: true`, duplicar também o evento para a nova camada/projeção. Camadas compartilhadas não são copiadas; portanto, seus eventos continuam compartilhados sem duplicação.
- Gerar IDs novos e remapear `layerId`, IDs de objeto, IDs de nó/segmento e conexões internas. `beforeObjectId` é remapeado quando aponta para objeto copiado; se apontar para conteúdo externo/compartilhado, exigir escolha explícita entre desvincular (surface passa ao fim da camada) ou cancelar a duplicação. Nunca deixar a âncora antiga apontando silenciosamente para o objeto original.
- Preservar `assetId`/`fillAssetId`, sem duplicar assets. Tiles PNG embutidos em paths/terreno aumentam bytes serializados; preparar candidato integral em clone e validar antes de trocar o projeto em memória. Incluir os tetos de arquivo portátil (320 MiB) além dos limites estruturais; a quota de IndexedDB não tem teto fixo definido pelo app e deve ser tratada pela falha transacional de save. Falha/cancelamento preserva projeto, seleção, histórico e autosave.
- **Excluir:** nunca apagar silenciosamente conteúdo. Confirmar a quantidade de camadas, objetos e superfícies e exigir escolha explícita entre mover para um andar de destino compatível ou excluir conteúdo. Bloquear exclusão do último andar. Fazer tudo em uma transação de projeto/snapshot.

### Camadas e conteúdo

- **Criar:** nova camada compatível dentro do andar ativo; camada compartilhada só é criada por uma ação explícita de escopo compartilhado.
- **Renomear, reordenar, ocultar, bloquear e alterar opacidade:** preservar o comportamento existente; reordenação altera somente `layer.order`.
- **Duplicar:** manter a semântica de copiar conteúdo, mas incluir superfícies raster e suas âncoras, além de objetos. Não duplicar payloads de assets.
- **Mover camada entre andares:** manter `layer.order`; conteúdo segue `layerId`. Paredes conectadas por nós e aberturas vinculadas só podem permanecer no mesmo escopo (`floorId` idêntico, incluindo `null`); se a operação cruzar escopos, oferecer mover todo o grupo relacionado, religar explicitamente ou romper os vínculos.
- Superfícies com `beforeObjectId` precisam permanecer na camada/escopo do objeto âncora; ao mover o objeto para fora, oferecer reancorar, mover a superfície ou deixá-la explicitamente no fim da camada. O validador atual não verifica existência/mesma camada dessa âncora.
- **Excluir:** mostrar objetos, superfícies, âncoras, relações topológicas e eventos `backgroundFill` afetados; oferecer destino compatível ou remoção/revinculação explícita. Não permitir excluir a última camada lógica daquele tipo/andar sem criar substituta. Assets referenciados não são apagados. A última camada de preenchimento global requer confirmação específica caso a alternativa global seja aprovada.

### Seleção, visibilidade e referência inferior

- A seleção normal considera somente o andar ativo e camadas compartilhadas visíveis/desbloqueadas. Objetos de outros andares não são alvos de hit-testing, marquee, edição ou movimento.
- Conteúdo compartilhado é desenhado em cada andar; só é editável quando uma camada compartilhada for explicitamente ativada. A interface deve identificar esse escopo para evitar edição acidental.
- Ocultar um andar remove seu conteúdo da edição e da exportação daquele andar. Se o andar ativo for ocultado, trocar para outro visível.
- A referência inferior usa o andar visível imediatamente inferior na ordenação baixo→alto, com opacidade fixa de 25%, desenhada abaixo do conteúdo ativo. Omitir conteúdo compartilhado, eventos `backgroundFill`, luzes, regiões e oclusores para não duplicar o mapa nem influenciar a composição ativa. É apenas uma guia visual: sem seleção, hit-testing, edição, persistência, alteração de caches/documento ou inclusão em PNG/pacote.

## 5. Renderização, iluminação e exportação

- O Canvas 2D continua sendo o renderer de referência. `renderMap` percorre `sortLayers(project)` e filtra pelo andar selecionado/escopo compartilhado; nenhuma ordenação adicional é criada.
- O renderer precisa receber `floorId` em `renderMap` e no fluxo de `renderFullMap`, filtrar objetos/superfícies/previews/overlays/seleção, bloqueadores, aberturas e assets necessários à exportação. `renderSceneCache`, cache do viewport, composição de ruído, segmentos de oclusão, polígonos/máscaras de luz e estimativa/carregamento da exportação não podem reutilizar conteúdo de outro andar; incluir o escopo em assinaturas/chaves ou derivar listas filtradas sem cache por andar.
- O renderer percorre hoje cada camada `lighting` visível e executa o passe agregado completo em cada uma. Para preservar v3, a regra proposta é manter um passe por camada `lighting` visível na ordem filtrada; cada passe usa apenas luzes/regiões e bloqueadores do andar ativo mais conteúdo compartilhado. Não colapsar duplicatas sem decisão explícita e teste de pixels.
- Bloqueadores, aberturas, luzes e regiões de luz devem ser calculados no escopo do andar: objetos do mesmo andar mais objetos compartilhados explicitamente participantes. Nenhum objeto de outro andar pode bloquear luz nem fechar uma abertura. Relações parede/porta/janela que cruzem andares são inválidas, salvo migração/movimentação explícita que as remapeie.
- Para impedir interação implícita entre andares, luzes/regiões/bloqueadores compartilhados afetam cada andar separadamente, usando apenas elementos compartilhados e daquele andar. Conexões topológicas de paredes e aberturas devem ter escopo idêntico; não inferir relação de visibilidade como relação topológica. Luz/oclusão compartilhada pode ser escolhida explicitamente; sua visibilidade de camada continua controlando participação.
- Exportação individual recebe `floorId` e inclui somente o andar e conteúdo compartilhado, com as mesmas dimensões, resolução, mosaico e recorte atuais. Luz e oclusão usam o mesmo filtro. Exportação por andar não inclui o ghost/reference floor.
- A exportação composta atual de projetos antigos equivale ao único andar migrado. Uma exportação “todos os andares” não deve ser adicionada nesta fase: compor efeitos de luz por andar e manter uma única ordem global exigiria semântica adicional. O PNG do andar selecionado é a proposta mínima.
- Prefabs permanecem neutros em relação a andares e sem alteração do formato próprio. Na inserção, limitar candidatos ao andar ativo; preferir a camada ativa se compatível, depois uma correspondência única de nome/tipo e depois o único destino compatível. Havendo múltiplas camadas possíveis, exigir mapeamento explícito por camada de origem; camadas compartilhadas só entram no mapeamento após escolha explícita. Não usar fallback silencioso para a primeira camada de outro andar.

## 6. Histórico, autosave e persistência

- `floors`, `layer.floorId`, `layer.backgroundFill`, visibilidade e ordem semântica são estado do documento e entram nos snapshots de `DocumentHistory`, autosave e serialização.
- Trocar andar ativo ou ativar/desativar ghost é estado de interface e não entra no histórico nem altera o mapa.
- Duplicação, movimentação, exclusão e remapeamento de referências são uma única operação de histórico. Validar o estado final antes de substituir o projeto em memória; falhas não podem deixar referências parciais.
- O IndexedDB não precisa mudar de versão se não houver novas object stores/índices. A versão do formato de projeto é independente da versão do banco.
- A validação atual aceita v1/v2/v3 numa chamada e atribui `formatVersion = FORMAT_VERSION` antes de `migrateTextLayers` e da validação final; não há funções versionadas v1→v2→v3 em sequência. O v4 precisa capturar a versão original, concluir a normalização existente até v3 e só então executar v3→v4; não basta trocar a constante para 4 e acrescentar um migrador depois da atribuição atual.
- Em `openProjectById`, o projeto carregado é passado com `clone: false` e `stored` e `openedProject` são o mesmo objeto. A comparação de versão feita depois da validação (`stored.formatVersion !== openedProject.formatVersion`) não detecta a promoção. Capturar `originalFormatVersion` antes de validar e usar essa variável para decidir autosave/persistência da migração; testar falha antes e depois do ponto de commit. A migração deve rodar em clone e só substituir/persistir após validação completa.
- Salvar/reabrir, exportar/importar `.atlas.json`, Undo/Redo e autosave devem preservar IDs/associações. `history.js` já inclui campos comuns do projeto nos snapshots/comparação, mas deve haver teste explícito de andar/camada e fallback do andar ativo após Undo/Redo de exclusão.

## 7. Migração e compatibilidade

### Recomendação

Adotar **formatVersion 4** para projetos com andares semânticos, com migração determinística v3→v4:

1. Criar um andar “Andar 1” (nome localizável, ID UUID, `order: 0`, `visible: true`).
2. Atribuir todas as camadas existentes a esse andar, preservando IDs, nomes, tipos, ordem, visibilidade, bloqueio e opacidade.
3. Marcar `backgroundFill: true` em todas as camadas background legadas para preservar o comportamento atual de preenchimento repetido no único andar migrado; demais camadas recebem `false`. A interação desses eventos com andares criados depois permanece pendente conforme a seção 3.
4. Não alterar `objects[]`, `terrainSurfaces[]`, `layerId`, `beforeObjectId`, assets, coordenadas ou geometria.
5. Revalidar os seis tipos, IDs únicos, referências de camada, limites e relações de topologia; salvar a migração só depois de validação integral.
6. Projetos v1/v2 devem completar sem perda a normalização existente até v3 e só depois a migração v3→v4. O código atual não tem uma cadeia de funções v1→v2→v3; essa sequência precisa ser explicitada/refatorada antes de adicionar o estágio v4. O banco IndexedDB permanece v3, salvo descoberta de necessidade estrutural.

Um campo aditivo mantendo v3 seria menor, mas versões antigas do ATLAS ignorariam a associação semântica e desenhariam juntos os conteúdos de todos os andares. Um bump para v4 faz essas versões rejeitarem o arquivo em vez de mostrar uma composição incorreta. A abertura de v1/v2/v3 pela versão nova continua suportada. Compatibilidade de v4 com versões antigas não é prometida.

## 8. Plano de testes e critérios de aprovação

Os testes devem ser classificados e executados separadamente; um helper sintético não substitui interação real quando o critério depende do editor.

1. **Unidade/modelo:** campos obrigatórios, IDs por coleção, referências de `floorId`, nomes/ordem, ao menos um andar visível e camadas lógicas por andar; normalização idempotente; `backgroundFill` inválido em tipo não-background; âncoras `beforeObjectId` existentes/no escopo correto; topologia entre escopos recusada.
2. **Migração/persistência:** fixtures v1, v2 e v3; fundo legado com camadas duplicadas, ordenadas, ocultas e opacas; confirmar pixels v3/v4, IDs e referências; no v4, testar evento por camada ao ocultar/mover/excluir a camada e exportar diferentes andares, incluindo camada compartilhada; IndexedDB e arquivo portátil; falha induzida em cada etapa sem persistência parcial; versão antiga rejeita v4 sem regravar; teste de versão original antes/depois para garantir autosave v4.
3. **Composição/ordem:** camadas específicas e compartilhadas intercaladas; duplicar andar e comparar projeções originais/duplicadas; Undo/Redo deve restaurar a ordem global exata; `floor.order` só muda navegação/ghost, nunca z-order.
4. **Seleção/editor:** troca e ocultação do andar ativo, todos ocultos, fallback de navegação, seleção residual, handles, marquee, previews, ferramenta compatível, camada compartilhada escolhida explicitamente; hit-test, movimento e edição nunca atingem outro andar.
5. **Integração topológica/terreno:** paredes conectadas e aberturas no mesmo escopo; recusar cruzamento ou exigir remapeamento/rompimento; duplicar remapeia nós, segmentos, `wallConnection` e `beforeObjectId`; âncora externa exige escolha; mover/excluir objeto/camada não deixa referência órfã.
6. **Prefabs:** andar com múltiplas camadas do mesmo tipo, camada ativa compatível, nomes repetidos, sem candidato único e camada compartilhada; exigir mapa explícito nos casos ambíguos; comparar com o fluxo de inserção atual e manter formato v1.
7. **Iluminação/cache:** múltiplas camadas `lighting` (incluindo uma compartilhada), contagem de passes preservada, mudanças de andar sem cache de blockers/visibilidade/máscara reutilizado, fontes/aberturas de outro andar sem efeito, ghost sem participação.
8. **Limites/atomicidade:** próximo e acima dos limites de 10.000 objetos, 100 camadas, 10.000 superfícies, 40.000 tiles/100 MiB de terreno, 40.000 tiles/100 MiB de path raster, 100 MiB de assets e 320 MiB do arquivo portátil. O candidato de duplicação é integralmente validado; limites locais do IndexedDB/quota devem ser tratados como falha de transação, sem commit parcial. Não aumentar tetos.
9. **Visual/exportação:** comparação pixelar do projeto legado e dos andares em 1×–4×, vários tamanhos de tile, bordas, shared content, terreno/path raster, luz, fundo, sem ghost; confirmar recorte/dimensões PNG e que dados/assets de outros andares não causam recusa ou carregamento desnecessário.
10. **Smoke operacional:** criar/desenhar/ocultar/mover/duplicar/excluir andares pela UI; Undo/Redo, salvar/reabrir, exportar PNG e verificar a imagem decodificada. Registrar separadamente limitações de download físico e navegador. Nenhum teste automatizado de pixels substitui este smoke.

**Aceite:** equivalência exata para projetos legados após migração; uma única ordem global de desenho; nenhuma referência quebrada; histórico/autosave/reabertura íntegros; exportação por andar isolada; seis tipos lógicos preservados; Canvas 2D sem 3D ou segundo backend.

## 9. Riscos e decisões aprovadas

| Decisão | Recomendação | Aprovação |
|---|---|---|
| Versão do projeto | Formato v4; manter leitura/migração de v1–v3 | Aprovado |
| Camadas compartilhadas de iluminação/oclusão | Operar isoladamente em cada andar, sem interação entre andares | Aprovado |
| Conteúdo na duplicação de andar | Duplicar objetos/superfícies e remapear relações, com preflight dos limites | Aprovado |
| Exclusão de andar/camada | Exigir escolha explícita entre mover conteúdo e excluir após listar vínculos | Incluído na proposta aprovada |
| Fundo legado na migração v3→v4 | Preservar todos os eventos atuais no único andar migrado | Aprovado; depois da migração, cada evento segue o escopo da camada |
| Visão de referência | Um andar inferior por vez, somente visual e sem exportação | Incluído na proposta aprovada |
| Exportação | PNG do andar selecionado + conteúdo compartilhado; sem exportação composta de todos nesta fase | Incluído na proposta aprovada |

**Riscos técnicos que permanecem para a implementação:** testar equivalência para múltiplas camadas background; validar limites/atomicidade ao duplicar conteúdo raster; implementar a sequência de migração v1/v2/v3→v4 sem saltar etapas; e incluir o filtro de andar em cache, seleção, hit-testing, luz/oclusão e exportação.

## 10. Pendências independentes do renderer

As validações executadas durante a retomada estão registradas separadamente em `ETAPA-7.4.0-AUDITORIA.md`. Em resumo:

- 7.4.0.4 teve smoke visível de gesto livre, Canvas 2D, Undo/Redo, salvar/reabrir e validação de PNG no origin isolado; o download físico não foi confirmado.
- O perfil atual de 80 pontos foi sintético e mediu `renderMap`, não FPS/latência física. Não justificou otimização preventiva.
- 7.4.0.3 continua sem tolerância aprovada e sem inspeção visual manual completa da matriz RGB.

Nenhuma dessas trilhas altera a proposta de dados da Ferramenta 7 nem autoriza sua implementação.

## 11. Registro da aprovação anterior

O usuário aprovou as recomendações centrais da proposta: formato v4, preservação dos eventos background legados, iluminação/oclusão compartilhadas isoladas por andar e duplicação de conteúdo com remapeamento e preflight. Também aprovou o encaminhamento para a próxima fase. Em seguida, pediu para **pausar a implementação**. Portanto, o gate arquitetural foi aprovado, mas nenhum código será alterado até nova retomada explícita.

Esse registro é histórico. A auditoria posterior da seção 12 conclui que a direção arquitetural continua aprovada, mas a proposta ainda não está liberada para implementação.

## 12. Auditoria pré-implementação

**Decisão daquela revisão: C — PRECISA DE CORREÇÕES.** As decisões centrais já aprovadas permanecem preservadas; os achados abaixo eram lacunas de especificação/integração, não motivo para trocar o formato v4, a ordem global única, o Canvas 2D ou o isolamento aprovado.

- **Bloqueia implementação até corrigir a proposta:** implementar e testar a regra aprovada de `backgroundFill` em andar oculto/movido/excluído; preservar a composição ao duplicar camadas intercaladas com compartilhadas; corrigir/contornar a duplicação/exclusão de camadas que hoje não preserva superfícies/topologia; definir fallback determinístico do andar e do estado transitório; especificar escopo de topologia/âncoras; fechar a sequência de migração e a detecção de autosave; passar contexto de andar pelos caches/seleção/exportação; resolver ambiguidade de destino de prefab.
- **Melhorias incorporadas nesta revisão:** validação v4 explícita; ordem de navegação; regras de ghost; preservação do número atual de passes de iluminação; inventário de limites e matriz de testes por tipo.
- **Decisão obtida durante a auditoria:** o usuário escolheu escopo por camada para `backgroundFill`; o teste de migração v3→v4 preserva os eventos no único andar original, e testes de integração devem cobrir ocultar/mover/excluir a camada e exportar outros andares.
- Nenhum código, IndexedDB ou projeto foi alterado nesta auditoria. A decisão de `backgroundFill` está registrada; a implementação só pode começar após cumprir e validar as demais condições acima.

## 13. Retomada e incremento funcional (08/11/2026)

- **Implementado:** validação transacional em clone e migração determinística/idempotente de v1/v2/v3 para formato portátil v4; IndexedDB permanece v3. Cada projeto recebe andar inicial e associação de camadas; `backgroundFill` fica associado à camada, com valor desligado em backgrounds novos.
- **Integridade estrutural:** duplicação/exclusão de camadas e andares prepara e valida um candidato antes da substituição; remapeia IDs, topologia e conexões; preserva referências/payloads de assets; copia superfícies raster sem copiar seus tiles; revalida âncoras e preflight dos limites de camada.
- **Composição:** `layer.order` continua sendo a única ordem global. Duplicar camada/andar insere cópias na sequência global preservando a posição relativa a camadas compartilhadas intercaladas. `floor.order` só organiza navegação. Ao abrir/renderizar sem seleção explícita, usa-se o andar visível de maior ordem; ao ocultar/remover o ativo, seleciona-se o vizinho visível acima ou o de maior ordem abaixo.
- **Integração inicial:** Canvas 2D, cache de cena/viewport, objetos, superfícies, iluminação/oclusão, seleção/hit-testing, ferramentas, prefabs e PNG recebem ou derivam o escopo do andar; camadas compartilhadas permanecem incluídas conforme o filtro aprovado. Prefabs ambíguos exigem mapeamento e não recorrem silenciosamente a outro andar.
- **Interface:** seletor e ações de criar, renomear, reordenar, duplicar, ocultar e excluir andares; o estado transitório de seleção/interação é descartado antes da troca. Persistência, histórico e exportação conservam o modelo.
- **Arquivos de código/testes:** `wwwroot/src/model.js`, `layer-operations.js`, `floor-operations.js`, `renderer.js`, `app.js`, `prefabs.js`, `layer-policy.js`, `wall-topology.js`, `tests.js`, `wwwroot/index.html` e `wwwroot/styles.css`.
- **Validação automatizada desta retomada:** `tools/scripts/check-js.cmd` passou. `/tests.html` passou **187/187**, sem falhas, na origem local isolada `http://localhost:5182/`; a matriz inclui migrações, atomicidade/Undo/Redo, ordem com camadas compartilhadas intercaladas, fallback de navegação, persistência de andares no IndexedDB, renderização/cache e PNG por andar. Não representa a matriz manual integral.
- **Smoke de UI isolado:** projeto sintético criado na origem 5182; criação e troca de andar, presença de seis camadas, Undo/Redo, autosave e reabertura via “Retomar edição” preservaram os dois andares e selecionaram o de maior ordem. O projeto foi removido do IndexedDB isolado (projetos/assets/prefabs/metadados zerados) e o servidor temporário foi encerrado.
- **Limitações:** o navegador integrado não suporta `window.prompt()`; por isso as ações agrupadas de duplicar/excluir e renomear não foram exercitadas manualmente, embora os preparadores e operações/histórico tenham testes automatizados. Não foi feita inspeção visual manual de todos os tipos de conteúdo/andares; não há validação completa de IndexedDB/autosave para cada operação da UI nem da matriz de comparação visual 1×–4×.
- **Estado:** incremento funcional com limitações documentadas. A arquitetura aprovada permanece; a Ferramenta 7 não deve ser declarada concluída. Próximo incremento: substituir os prompts de ações do andar por controles acessíveis testáveis, cobrir operações de UI/persistência e completar os casos pendentes de escopo de seleção, luz/oclusão e exportação visual antes de aprovar a ferramenta.

## 14. Continuidade — UI acessível, persistência e validação visual (09/11/2026)

- **Controles:** ações de criar, renomear, reordenar, duplicar, ocultar e excluir andares deixaram de usar prompts agrupados. Renomeação valida nome vazio e unicidade sem distinção de caixa; o campo limita 80 caracteres. Duplicação e exclusão mostram conteúdo/impacto antes da confirmação; exclusão oferece mover camadas a outro andar ou excluir seu conteúdo. Cancelamentos não alteram o projeto. Não se pode excluir o último andar nem ocultar o último visível. O foco, rótulos e mensagens de validação são acessíveis. Em viewport estreito, ações passaram a duas fileiras; ocultar o andar ativo seleciona um andar visível antes do próximo render.
- **Integridade:** `prepareFloorRemoval` transfere camadas sem apagar objetos, superfícies ou referências quando essa opção é escolhida. O teste cobre IDs, ordem global, conteúdo raster/topológico e assets, além de Undo/Redo. O formato portátil v4, IndexedDB v3 e as demais decisões da seção 13 permanecem inalterados.
- **UI exercitada no navegador integrado:** criação, renomeação (vazio/duplicado rejeitados), reordenação, ocultar/exibir, duplicação, exclusão por transferência e exclusão explícita de conteúdo; cancelamentos de renomeação/duplicação/exclusão; proteção do último andar visível; Undo/Redo. A troca de andar descartou um início transitório de rio sem transportar pontos para a nova camada. Autosave foi verificado para criação, renomeação e duplicação; fechar/reabrir recuperou o projeto e escolheu o andar visível de maior ordem. A automação ocorreu em uma origem/IndexedDB descartável; não foi interação humana manual e não há ainda um harness E2E de UI persistido no repositório.
- **Regressão corrigida no exportador:** a margem de bleed era calculada com paths e paredes de todos os andares. Como o tamanho dessa margem desloca a origem dos canvases temporários, conteúdo de outro andar podia mudar pixels do PNG selecionado. A estimativa agora aceita `floorId` e calcula o bleed apenas com camadas visíveis do andar e camadas compartilhadas; os cálculos de memória permanecem conservadores. Um teste reproduz a divergência com textura procedural e path largo em outro andar e exige pixels idênticos ao renderizar o andar isoladamente.
- **Validação:** `tools/scripts/check-js.cmd` passou; `/tests.html` concluiu **187/187**, sem falhas ou skips na execução final. Uma primeira execução teve uma fixture inválida (faltava `pathKind` no path sintético); a fixture foi corrigida e a suíte inteira repetida. O teste de isolamento do renderer/exportador em 1×–4× preservou dimensões de 640×480, 1280×960, 1920×1440 e 2560×1920 e teve diferença de **0 pixels** entre o projeto completo e o mesmo andar sem conteúdo de outros andares, para ambos os andares, com tile de 512 px.
- **Matriz visual/exportação efetivamente verificada:** fixture isolada com dois andares, camadas próprias e compartilhadas, backgrounds, vetor/texto/imagem, terreno e path raster, paredes/portas/janelas, luz e área de luz/bloqueador. Foram inspecionadas capturas do editor nos dois andares, hit-testing de conteúdo compartilhado e isolamento de conteúdo próprio. Ghost/reference floor não foi localizado no código e permanece sem verificação. A exportação nos dois andares foi gerada em 1×–4×; comparar tiles de 128 e 512 px produziu diferenças em 1× de 3.267 pixels (máx. Δ2) no andar Entrada e 0 no Mezanino; em 4×, 711.799 pixels (máx. Δ4) e 1.269 pixels (máx. Δ6), respectivamente. Não foi definida tolerância nem declarada equivalência visual entre tamanhos de tile; essa diferença permanece pendente de inspeção/correção.
- **Arquivos do incremento:** `wwwroot/src/app.js`, `floor-operations.js`, `renderer.js`, `tests.js`, `wwwroot/index.html`, `wwwroot/styles.css` e `tools/scripts/local-test-server.js`. Após a matriz, o fixture `F7 fixture isolada` foi removido; IndexedDB isolado confirmou zero projetos/assets/prefabs/metadados e o servidor da porta 5183 foi encerrado, com a porta sem listener.
- **Classificação:** **B — funcional com limitações documentadas.** A Ferramenta 7 segue em andamento. Permanecem pendentes: diferença de pixels entre tamanhos de tile em 4×, inspeção visual integral de editor/exportação, ghost/reference floor, automação E2E reutilizável de UI e verificação por operação de persistência/reabertura.

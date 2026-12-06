# Arquitetura da Etapa 7

## Estratégia

A Etapa 7 usa objetos independentes no Canvas 2D e entidades EF Core separadas. Não altera o PNG do mapa nem a resolução lógica da câmera. O renderer existente continua sendo responsável por grid, mapa, tokens e viewport.

## Entidades

- `MapLight`: fonte independente com posição, raio, intensidade, cor, opacidade, tipo, estado ligado/desligado e versão.
- `MapWall`: segmento composto por dois pontos, espessura, bloqueio de visão e bloqueio de luz.
- `MapFogArea`: área circular persistida como revelada ou oculta.
- `MapToken.VisionEnabled` e `VisionRange`: visão opcional associada ao token, sem vínculo com uma ficha ainda inexistente.
- `CampaignMap.FogEnabled`: estado global da camada de fog.

As entidades estão vinculadas por `CampaignId` e `MapId`. Exclusão do mapa remove seus elementos em cascata.

## Migração

`20261125140516_Stage7VisionLighting`:

- adiciona visão a `MapTokens`;
- adiciona `FogEnabled` a `CampaignMaps`;
- cria `MapLights`, `MapWalls` e `MapFogAreas`;
- cria índices por campanha/mapa/data;
- usa `Version` como concorrência otimista.

## APIs

Todos os grupos requerem autenticação.

- `GET /api/campaigns/{campaignId}/maps/{mapId}/vision-state`
- `POST|PUT|DELETE /api/campaigns/{campaignId}/maps/{mapId}/lights[/lightId]`
- `POST|PUT|DELETE /api/campaigns/{campaignId}/maps/{mapId}/walls[/wallId]`
- `POST|DELETE /api/campaigns/{campaignId}/maps/{mapId}/fog[/areaId]`

Somente o proprietário da campanha altera luzes, paredes e fog. Membros ativos podem obter o estado atual. Atualizações de visão em token continuam submetidas às regras existentes: o mestre altera todas as propriedades; jogadores controladores só alteram propriedades permitidas de movimentação.

As operações administrativas retornam `403` para jogador. Payload inválido retorna `400`; versão conflitante retorna `409`.

## Renderização

O Canvas 2D usa camadas separadas:

1. fundo do mapa;
2. grid;
3. luzes;
4. paredes;
5. fog;
6. tokens.

A luz usa gradiente radial independente da resolução. Paredes são segmentos lineares. Fog usa uma cobertura escura com recortes circulares das áreas reveladas.

A renderização não usa WebGL/PixiJS. Cálculos são locais e não modificam o PNG.

## Interação

Nova ferramenta de mesa:

- Luz: clique no mapa cria uma luz padrão.
- Paredes: arraste do início ao fim cria um segmento.
- Revelar fog: clique cria uma área revelada.
- Ocultar fog: cria uma área marcada como oculta.
- Seleção e mover canvas continuam nos estados existentes.

A interface só apresenta ferramentas administrativas ao proprietário. O backend permanece como autoridade.

## SignalR

Usa `/hubs/campaign` e o grupo `campaign:<campaignId>`:

- `mapLightCreated`
- `mapLightUpdated`
- `mapLightDeleted`
- `mapWallCreated`
- `mapWallUpdated`
- `mapWallDeleted`
- `mapFogUpdated`
- `mapFogDeleted`

Os eventos levam `campaignId`, `mapId`, entidade ou ID removido.

## Limitações

Esta versão não implementa:

- sombreamento com segmentos/raycasting por parede;
- máscara poligonal de visão;
- visão baseada automaticamente em tokens;
- revelação automática por movimentação;
- escurecimento global por luz ambiente;
- difusão física/iluminação volumétrica;
- edição visual de luz, parede e fog após criação;
- seleção múltipla ou mover paredes existentes;
- ACL separada de dados secretos do fog.

Informação secreta pode exigir filtros adicionais no `GET vision-state` antes de jogadores, pois a versão atual envia o estado administrativo completo aos membros ativos.

# Contrato de integração futura com plataforma RPG

## Status

Este documento prepara a integração futura; não implementa backend, conta, sessão multiplayer ou comunicação em tempo real. O ATLAS continua local-first, offline e responsável pela edição.

## Limites

O ATLAS cria, edita, salva e exporta mapas. A plataforma futura gerencia campanhas, sessões, jogadores, fichas, tokens ativos, combate, movimento e estado compartilhado.

Movimento na plataforma não escreve no projeto original. A mesa virtual recebe uma cópia ou snapshot de campanha e mantém seu estado próprio.

## Formatos existentes

- `.atlas.json`: projeto editável, compatível com `formatVersion: 4` atual e com migração dos formatos legados.
- `.atlas-map.zip`: pacote raster, com `manifest.json` e `map.png`, contrato `atlas.map-export` versão 1.
- PNG: composição rasterizada e validada.
- Manifesto: metadados de exportação, dimensões, escala, grade e coordenadas.

O formato editável não deve ser usado como API pública para a plataforma. O pacote raster é o contrato inicial de consumo visual, mas não preserva paredes, portas, andares, objetos ou iluminação separadamente.

## Contrato compartilhável proposto

Versão inicial adicional à exportação raster:

```json
{
  "contract": "atlas.rpg-map",
  "contractVersion": 1,
  "map": {
    "id": "UUID",
    "name": "string",
    "description": "string",
    "revision": "string",
    "width": 1400,
    "height": 1000,
    "coordinateSystem": {
      "unit": "map-pixel",
      "origin": "top-left",
      "xAxis": "right",
      "yAxis": "down"
    },
    "scale": { "pixelsPerUnit": 50, "unit": "map-unit" },
    "grid": { "shape": "square", "size": 50, "visible": true }
  },
  "floors": [],
  "layers": [],
  "terrains": [],
  "objects": [],
  "walls": [],
  "doors": [],
  "windows": [],
  "lighting": {},
  "assets": [],
  "renderedImage": {
    "path": "map.png",
    "mediaType": "image/png",
    "width": 1400,
    "height": 1000
  },
  "metadata": {}
}
```

### Regras do contrato

- `map.id` identifica o mapa publicado; o ID interno do projeto pode ser reutilizado somente após namespaces explícitos.
- `revision` identifica o snapshot recebido e deve ser monotônico ou suportar conflito por registro.
- IDs internos são opacos, únicos por snapshot e nunca presumem ordem de array.
- Coordenadas são do mapa em pixels, origem superior esquerda, eixo X à direita e eixo Y para baixo.
- Escala visual do grid deve usar campos explícitos; o papel físico não é inferido pelo PNG.
- Andares e camadas possuem IDs próprios e uma semântica separada de nomes e ordem visual.
- Assets usam referências por ID, nome e digest/opcional URL assinada; payloads não devem vazar em objetos editáveis.
- Tokens são instâncias referenciando assets. Estado ativo de jogador pertence à plataforma e não ao projeto ATLAS.
- Iluminação, paredes e oclusão são metadados estruturais opcionais; a imagem raster permanece uma prévia visual independente.
- Dados desconhecidos devem ser preservados ou ignorados explicitamente conforme `contractVersion`.

## Versionamento e compatibilidade

- Contratos são ampliados por nova `contractVersion`; campos removidos exigem migração versionada.
- Receptores rejeitam versões desconhecidas ou usam `supportedVersions` explícitas.
- O `.atlas.json` continua sendo o formato editável autoritativo.
- O ZIP raster continua compatível com a versão 1 atual.
- Migrações do pacote futuro devem ser idempotentes e registráveis.
- Nenhuma atualização estrutural pode alterar IDs ou projetar tokens ativos no arquivo original.

## Assets

O pacote MVP pode transportar uma seleção mínima de assets vinculados. Os recursos usados fora da imagem raster precisam validar MIME, dimensões, tamanho e digest.

Alternativamente, o servidor pode armazenar assets por chave de conteúdo e receber referências. Essa separação evita duplicação e permite reutilização por campanhas.

## Segurança futura

Mapas, assets e campanhas são dados privados por padrão. A integração futura deve usar HTTPS, OpenID Connect com Authorization Code + PKCE, tokens de curta duração, escopos mínimos, revogação e consentimento.

O backend valida contrato, CRC, dimensões, decomposição ZIP, tamanho expandido, tipos, IDs, autorização e limites. Credenciais não entram em projeto, pacote, URL, log ou metadado.

## API REST futura — MVP

Endpoints mínimos propostos:

- `POST /maps`: cria snapshot a partir de pacote.
- `GET /maps/{id}`: obtém metadados e estado publicado.
- `GET /maps/{id}/image`: obtém PNG renderizado.
- `POST /maps/{id}/revisions`: publica nova revisão.
- `GET /maps/{id}/revisions/{revision}`: obtém revisão.
- `DELETE /maps/{id}`: remove publicação conforme permissão.
- `POST /assets` e `GET /assets/{id}`: upload/download por conteúdo.

Todas as operações usam autorização, idempotência em upload e limites independentes.

## Sessões e tempo real

WebSocket ou SSE só entram depois do MVP REST estável. A sala recebe estado de tokens, movimento, combate e seleção compartilhada. Tokens ativos não voltam ao projeto ATLAS automaticamente.

Permissões distinguem dono, mestre, jogador e espectador. Presença e operações conflitantes são resolvidas pelo servidor por versão de sessão.

## Riscos

- Divergência visual entre PNG, metadados e renderizador da mesa.
- Crescimento excessivo de pacotes e assets.
- IDs remapeados incorretamente em andares, camadas e prefabs.
- Caminhos ZIP inseguros ou conteúdo inesperado.
- Vazamento de assets privados por URLs persistentes.
- Conflitos de revisão em sessão longa.
- Custo de rastreio multiplayer sem backend pronto.
- Memória de canvases, imagens e arquivos grandes no cliente.

## Proposta de etapas

1. 8.0 — Contrato de integração e implementação do modelo neutro.
2. 8.1 — Exportador de pacote estrutural sem mover o projeto editável.
3. 8.2 — Identidade e API REST autenticada.
4. 8.3 — Upload, revisão, importação e gerenciamento online.
5. 8.4 — Referências de assets e tokens.
6. 8.5 — Renderização na mesa virtual.
7. 8.6 — Sincronização multiplayer opcional.


## Núcleo geométrico compartilhado — CartographicCore

O CartographicCore é uma biblioteca matemática independente compartilhada entre ATLAS e COTV RPG. Ele não substitui o formato de intercâmbio de mapas nem o renderer.

### Responsabilidades

- Receber segmentos neutros `{ a: { x, y }, b: { x, y } }`.
- Calcular interseções de raios, distância até obstáculos, índice angular e polígono de visibilidade.
- Expor cache LRU opcional com limites explícitos.

A biblioteca não recebe tipos de objetos, IDs de campanha, permissões, usuários, tokens ou dados de persistência. Cada consumidor converte suas próprias paredes/obstáculos para o formato neutro.

### ATLAS

A fonte oficial está em `CartographicCore/src`. Como o ATLAS é servido localmente como aplicação estática, os módulos são espelhados em `CriadorDeMapas/wwwroot/vendor/cartographic-core`.

- Atualização: `npm run sync:atlas` na pasta `CartographicCore`.
- Verificação: `npm test` inclui teste de sincronização byte a byte.
- `wwwroot/src/geometry.js` funciona como adaptador para manter as assinaturas usadas pelo renderer atual.

A integração não substitui Canvas 2D, geometria de paredes, topologia, ferramentas, histórico, persistência ou formatos de projeto.

### COTV RPG

O frontend React resolve o alias `@cotvrpg/cartographic-core` para a fonte do pacote no monorepositório. O `CanvasMap` usa `visibilityPolygon` para revelar dinamicamente a névoa a partir de tokens com visão habilitada, recortando o alcance por paredes com `blocksVision`.

O Canvas continua desenhando a cena. O núcleo apenas calcula a geometria. Esta integração visual não é uma fronteira de segurança: a autorização de leitura de tokens, paredes, luzes e áreas de névoa continua sendo responsabilidade das políticas do backend/banco.

### Limites preservados

- O formato `.atlas.json` continua autoritativo para edição no ATLAS.
- O pacote `.atlas-map.zip` v1 continua sendo a exportação raster compatível.
- O contrato estrutural `atlas.rpg-map` continua sendo uma etapa própria, versionada.
- A mesa COTV mantém seu estado de campanha e não escreve de volta no projeto local do ATLAS.

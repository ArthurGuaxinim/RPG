# Arquitetura do núcleo cartográfico

## Localização

O núcleo foi criado fora dos projetos em `D:\CartographicCore`. Nenhum arquivo dos projetos ATLAS ou COTV RPG foi criado, removido ou alterado.

## Dependências

Os módulos são ES Modules JavaScript puros. Não importam React, ASP.NET, EF Core, SQLite, SignalR, DOM, Canvas, renderer, banco ou formato `.atlas-map.zip`.

## Módulos

- `src/geometry.js`: pontos, segmentos, interseções, raycasting e normalização.
- `src/angular-index.js`: índice opcional por intervalos angulares.
- `src/visibility.js`: polígono de visibilidade e epsilon angular.
- `src/cache.js`: cache LRU simples com limites de entradas e bytes estimados.
- `src/index.js`: API pública limitada.

## Contrato geométrico

Segmentos usam:

```js
{ a: { x, y }, b: { x, y } }
```

Não contém tipo de parede, campanha, jogador, token, asset ou visibilidade por usuário.

## API

- `normalizeSegments`
- `segmentIntersection`
- `nearestRayIntersection`
- `createAngularSegmentQuery`
- `visibilityPolygon`
- `createGeometryCache`

## Cache

O cache é desativável pelo caller. Ele evita crescimento ilimitado, usa LRU e descarta entradas grandes demais. Nenhum cache do ATLAS ou COTV foi migrado.

## Distribuição

O pacote é privado, nomeado `@cotvrpg/cartographic-core`, versão `0.1.0`. Nesta etapa não é publicado e não possui link instalado nos projetos.

Quando integrado futuramente, o mais seguro é um workspace/package local entre os dois repositórios ou uma cópia versionada e testada no mesmo workspace. Cada projeto deve declarar a versão consumida. Nenhuma integração foi feita agora.

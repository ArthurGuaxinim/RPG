# Cartographic Core

Núcleo geométrico puro compartilhado por ATLAS e COTV RPG. Ele contém apenas matemática de segmentos, raycasting, polígonos de visibilidade, índice angular e cache LRU limitado.

Não depende de React, ASP.NET, EF Core, SQLite, Supabase, SignalR, Canvas, DOM, renderer, banco de dados ou formatos de arquivo de qualquer aplicação.

## API pública

- `normalizeSegments(segments)`
- `segmentIntersection(origin, direction, a, b, tolerance?)`
- `nearestRayIntersection(origin, direction, segments, maxDistance?, tolerance?)`
- `createAngularSegmentQuery(segments, origin, binCount?)`
- `visibilityPolygon(origin, radius, segments, options?)`
- `createGeometryCache(options?)`

Segmentos usam o formato neutro:

```js
{ a: { x: number, y: number }, b: { x: number, y: number } }
```

As coordenadas são unidades do mapa. Identificadores, propriedades de bloqueio, campanhas, tokens e permissões permanecem nas aplicações consumidoras.

## Integração

- **ATLAS:** consome os módulos espelhados em `CriadorDeMapas/wwwroot/vendor/cartographic-core`. A fonte oficial continua em `CartographicCore/src`. Sincronize com `npm run sync:atlas`; o teste de distribuição detecta cópias divergentes.
- **COTV RPG:** o Vite resolve `@cotvrpg/cartographic-core` diretamente para `CartographicCore/src/index.js` no monorepositório. A tipagem TypeScript fica no frontend do COTV.

O núcleo não substitui o renderer Canvas 2D nem o contrato de exportação/importação `.atlas-map.zip` ou o futuro contrato estrutural `atlas.rpg-map`.

## Testes e benchmark

Na pasta `CartographicCore`:

```powershell
npm test
npm run sync:atlas
npm run benchmark
```

O benchmark é sintético e não representa FPS, latência de ponteiro ou desempenho universal de navegador/GPU.

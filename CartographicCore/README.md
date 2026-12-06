# Cartographic Core

Núcleo geométrico puro extraído dos algoritmos do ATLAS para posterior uso por ATLAS e COTV RPG.

Este diretório não depende de React, ASP.NET, EF Core, SQLite, SignalR, Canvas, DOM ou projetos externos.

## API

```js
normalizeSegments(segments)
segmentIntersection(origin, direction, a, b, tolerance?)
nearestRayIntersection(origin, direction, segments, maxDistance?)
createAngularSegmentQuery(segments, origin, binCount?)
visibilityPolygon(origin, radius, segments, options?)
createGeometryCache(options?)
```

## Formato neutro

```js
{
  a: { x: number, y: number },
  b: { x: number, y: number }
}
```

Coordenadas são números em unidades do mapa. Identificadores e propriedades de bloqueio não fazem parte do núcleo.

## Tolerâncias

Interseções usam `1e-10` por padrão. Visibilidade usa o epsilon angular existente no ATLAS:

`epsilon = min(0.005, max(0.0001, 0.35 / radius))`.

## Cache

LRU simples com limites de entradas e bytes estimados. Itens maiores que o limite não são armazenados. Geometria alterada exige nova chave ou invalidação explícita.

## Testes

```powershell
Set-Location D:\CartographicCore
node --test test/*.test.js
```

## Benchmark

```powershell
node benchmark\visibility-benchmark.js
```

O benchmark mede um cenário sintético. Não é uma medição universal de navegador, FPS ou uso de GPU.

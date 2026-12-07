# Arquitetura do CartographicCore

## Papel

O CartographicCore é a fonte única de matemática geométrica compartilhada por ATLAS e COTV RPG. É uma biblioteca pura de JavaScript ES Modules, sem dependências de aplicação.

## Limites de responsabilidade

O núcleo recebe pontos e segmentos neutros e retorna resultados matemáticos. Não conhece:
- tipos de objetos (parede, porta, janela, luz);
- campanha, usuário, token, personagem ou permissões;
- formato editável `.atlas.json` ou pacote `.atlas-map.zip`;
- persistência, transporte, sincronização multiplayer;
- Canvas, DOM, React, renderer ou API de backend.

Cada aplicação converte seus próprios objetos para segmentos e decide como renderizar ou autorizar o resultado.

## Módulos

- `src/geometry.js`: validação, normalização, distância, interseção e raycasting.
- `src/angular-index.js`: índice opcional de candidatos por intervalo angular.
- `src/visibility.js`: polígono de visibilidade com callback opcional para consulta acelerada.
- `src/cache.js`: cache LRU com limites de entradas e bytes estimados.
- `src/index.js`: API pública.

## Integração com ATLAS

O ATLAS é servido como arquivos estáticos e seu servidor local não expõe a pasta irmã `CartographicCore`. Por isso, os cinco módulos públicos são espelhados em `CriadorDeMapas/wwwroot/vendor/cartographic-core`. A fonte oficial permanece em `CartographicCore/src`.

- `npm run sync:atlas` atualiza o espelho.
- `npm test` verifica se o espelho corresponde byte a byte à fonte.
- `CriadorDeMapas/wwwroot/src/geometry.js` mantém as assinaturas legadas usadas pelo renderer e delega interseção, índice angular e visibilidade ao núcleo.

O adaptador mantém a assinatura antiga `visibilityPolygon(origin, radius, segments, samplesPerCircle, visitSegmentsForRay)`, enquanto o núcleo recebe um objeto de opções. Geometria de paredes, topologia, objetos e renderização continuam no ATLAS.

## Integração com COTV RPG

O Vite do frontend resolve o alias `@cotvrpg/cartographic-core` para `CartographicCore/src/index.js`. O módulo `CanvasMap.tsx` usa o núcleo para calcular polígonos de visão de tokens e recortar a névoa por paredes marcadas como bloqueadoras de visão.

O Canvas continua responsável por desenhar. O núcleo não decide quais tokens pertencem a um jogador nem substitui políticas de acesso do banco/API. Dados de paredes, tokens e áreas de névoa precisam continuar protegidos pelas regras de autorização do backend.

## Distribuição e versionamento

O pacote continua privado e versionado em `0.1.0`. ATLAS usa espelho estático por sua arquitetura local-first; COTV consome a fonte no build do monorepositório. Mudanças na API pública devem atualizar os adaptadores, as declarações TypeScript e os testes dos dois consumidores.

## Cache

O cache é opt-in, usa LRU e limites de entradas/bytes estimados. O chamador deve invalidar a entrada quando a geometria ou a origem mudar. A estimativa de bytes não representa a memória física total do processo.

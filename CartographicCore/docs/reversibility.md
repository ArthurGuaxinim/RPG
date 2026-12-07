# Reversibilidade da integração

A integração foi feita por adaptadores. O CartographicCore permanece isolado e cada aplicação pode voltar ao cálculo anterior sem alterar seus dados persistidos.

## Reverter somente o ATLAS

1. Restaurar `CriadorDeMapas/wwwroot/src/geometry.js` para a versão anterior à delegação ao núcleo.
2. Remover `CriadorDeMapas/wwwroot/vendor/cartographic-core`.
3. Remover `CartographicCore/scripts/sync-atlas.mjs` e o teste de sincronização, se o espelho deixar de ser usado.
4. Nenhum projeto `.atlas.json`, asset, registro IndexedDB ou exportação PNG precisa ser migrado.

## Reverter somente o COTV RPG

1. Restaurar `CanvasMap.tsx` para remover a chamada de visão dinâmica.
2. Remover `visionGeometry.ts`, `visionGeometry.test.ts` e `types/cartographic-core.d.ts`.
3. Remover o alias `@cotvrpg/cartographic-core` de `vite.config.ts`.
4. Nenhuma tabela, migration, registro Supabase ou formato de mapa precisa ser alterado por esta integração.

## Reverter o núcleo compartilhado

Reverter os adaptadores dos consumidores antes de remover o diretório `CartographicCore`. A integração não altera o formato editável do ATLAS, o pacote raster `.atlas-map.zip`, o estado persistido de campanhas nem a estrutura de banco do COTV.

## Limites

A reversibilidade técnica não substitui validação visual. Depois de reverter ou atualizar a API, executar os testes do núcleo, o build do COTV e a suíte de navegador do ATLAS.

# Harness E2E da Ferramenta 7

## Objetivo

Este harness valida pela interface real os fluxos principais da Ferramenta 7: criar, renomear, reordenar, ocultar, duplicar, excluir por transferência, Undo/Redo e reabertura.

Ele não substitui a inspeção visual humana em mapas reais.

## Tecnologia

- Node.js local 22.
- `playwright-core` no projeto.
- Microsoft Edge já instalado no ambiente.
- Servidor estático Node dedicado em `http://127.0.0.1:5186`.
- Contexto Playwright novo e isolado.
- IndexedDB isolado por contexto, separado do armazenamento principal.

Não foram baixados navegadores, Workers, WebGL ou dependências de backend.

## Execução

Na raiz do projeto:

```powershell
.\tools\node\npm.cmd run test:e2e:floor
```

O comando inicia o servidor dedicado, aguarda disponibilidade, abre Edge em contexto isolado, executa os cenários e encerra o servidor.

## Diagnóstico somente de leitura

O aplicativo expõe `window.AtlasE2EDiagnostics` com:

- snapshot do projeto ativo;
- IDs de andar/camada ativos;
- seleção ativa;
- estado de autosave;
- estado de histórico;
- estado de projeto;
- estado da tela inicial/editor;
- espera real pelo autosave;
- persistência manual de diagnóstico.

Os métodos não manipulam o projeto além do fluxo existente de persistência.

## Fixture

A fixture inicial é criada pela tela real:

- nome identificável;
- 640 × 480 px;
- um andar;
- seis camadas próprias;
- dois andares após a etapa de criação/renomeação;
- variações de visibilidade e composição por operações reais.

Os cenários não usam a origem principal nem projetos reais.

## Cobertura exercitada

Execução validada em 24/11/2026:

| Cenário | Resultado |
|---|---|
| Fixture inicial | PASS |
| Criar andar pela UI | PASS |
| Undo da criação/renomeação | PASS |
| Redo da criação/renomeação | PASS |
| Ocultar andar ativo com fallback | PASS |
| Duplicar andar pela UI | PASS |
| Undo da duplicação | PASS |
| Excluir com transferência pela UI | PASS |
| Undo da exclusão | PASS |
| Reabertura real do projeto | PASS |

Resultado: **10/10 aprovados**.

## Ainda não coberto pelo harness

- renomeação inválida/duplicada por matriz completa;
- cancelamento de renomeação/duplicação/exclusão;
- reordenação para cima/baixo por UI em múltiplos andares;
- exclusão removendo conteúdo;
- confirmação por reabertura após cada operação individual;
- assets, paredes, topologia, portas, janelas e raster no cenário E2E;
- exportação real pela UI em 1×/2×/4×;
- exportação e remoção de conteúdo em cenários extremos;
- inspeção visual humana em mapas reais.

Essas lacunas são testes pendentes, não equivalem a falha aprovada.

## Limpeza e evidências

O contexto de navegador é novo e fechado ao final. O servidor usa porta 5186 e finaliza no mesmo processo do runner.

Resultados persistentes ficam em:

- `tools/e2e-results/floor-e2e.json`
- `tools/e2e-results/floor-e2e.md`
- `tools/e2e-results/screenshots/`
- `tools/e2e-results/server.log`

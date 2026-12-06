# Testes da Etapa 7

## Ambiente

Build .NET/React executado no projeto atual. O teste funcional usa um banco SQLite temporário separado do banco real e uma campanha temporária.

## Aprovados

| Verificação | Resultado |
|---|---|
| Build backend | `dotnet build COTVRPG.Api\COTVRPG.Api.csproj --no-restore`: aprovado, 0 erros e 0 avisos. |
| Build frontend | `npm.cmd --prefix COTVRPG.Web run build`: aprovado. |
| Migration incremental | Gerada como `20261125140516_Stage7VisionLighting`, aplicada no startup do banco temporário. |
| Criação de luz pela interface | A luz padrão foi criada no canvas e persistida. |
| Criação de parede pela interface | O segmento foi criado por arraste e persistido. |
| Criação de área revelada | A área foi criada no canvas e persistida. |
| Toggle global de fog | Ativação pela interface persistiu no mapa. |
| `vision-state` | API recuperou fog, luz, parede e área revelada. |
| Persistência após reinício | Após reiniciar o backend isolado: fog ativo, 1 luz, 1 parede e 1 área fog. |
| Conflito de versão | Atualização de luz com `ExpectedVersion=-1` retornou 409. |
| Permissão: jogador exclui luz | Exclusão pelo jogador retornou 403. |
| Permissão: jogador cria parede | Criação pelo jogador retornou 403. |
| Permissão: jogador cria fog | Criação pelo jogador retornou 403. |

## Testes da interface pendentes

- Editar e remover luz pela interface.
- Editar e remover paredes pela interface.
- Selecionar paredes existentes.
- Ocultar áreas pela ferramenta `fog-hide`.
- Configurar visão e alcance no inspetor de token.
- Verificar recálculo visual ao mover uma fonte ou parede.
- Verificar se o fog é realmente ocultante para jogadores em sessão separada.
- Confirmar que dados secretos não são enviados a jogadores.
- Teste de dois navegadores simultâneos com eventos de luz, parede e fog.
- Reconexão e reentrada na campanha.
- Conflito simultâneo de dois mestres.
- Pan/zoom/grid/sidebar/tema com todas as ferramentas.
- Performance com muitas paredes e fontes.

## Limitações conhecidas

Esta entrega possui:

- iluminação radial decorativa/funcional, sem raycasting por paredes;
- paredes apenas como segmentos visíveis e dados persistidos;
- fog com cobertura global e recortes circulares revelados;
- visão de token persistida, mas sem cálculo automático de polígonos;
- ausência de edição visual posterior, seleção de parede e controle visual de luz;
- risco de vazamento visual administrativo até que o estado secreto seja filtrado por papel;
- ausência de testes multiplayer reais nesta execução.

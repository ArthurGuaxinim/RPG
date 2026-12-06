# Testes da Etapa 6

## Ambiente

Testes executados em banco SQLite temporário e servidor local separado, sem alterar `COTVRPG.Api/cotvrpg.db`.

## Aprovados

| Verificação | Resultado |
|---|---|
| Compilação backend | `dotnet build COTVRPG.Api\COTVRPG.Api.csproj --no-restore`: sucesso, sem erros ou avisos. |
| Compilação frontend | `npm.cmd --prefix COTVRPG.Web run build`: sucesso, sem erros TypeScript/Vite. |
| Migração Stage 6 | Migration gerada incrementalmente e aplicada ao banco temporário no startup. |
| Conta/campanha temporárias | Cadastro e criação da campanha foram exercitados no navegador. |
| Edição da campanha | Nome e visibilidade foram alterados pela interface e persistidos. |
| Agenda | Criação de evento, título, início, término e descrição foram exercitados no navegador e persistidos. |
| Tema claro | O tema mudou para claro sem recarregar, o body ficou claro e o `data-theme` foi aplicado. |
| Persistência do tema | Após reload, o tema claro foi restaurado das preferências. Alternância para escuro foi aplicada depois da persistência. |
| Ferramenta Mover canvas | Estado ativo exibido na mesa; arraste da câmera executado; troca para Selecionar encerrou o estado de pan. |
| Upload ATLAS pelo navegador | Pacote sintético válido criado com contrato `atlas.map-export` 1 foi selecionado na interface e criou mapa 1378×1378 na fixture observada. |
| Aviso de perda estrutural | Interface apresentou aviso sobre objetos, iluminação e dependências não importados. |
| Persistência de map | A API listou o mapa ATLAS criado e abriu-o no canvas com grid. |
| Launcher | Não foi validado novamente nesta etapa; o arquivo preservado não foi substituído. |

## Pendências manuais reais

- Testar um `.atlas-map.zip` produzido diretamente pelo ATLAS real, com dimensões PNG escaladas 2× ou 4×.
- Testar ZIP inválido, manifesto falso, duas entradas extras, CRC inválido, extensão falsa, dimensões extremas e arquivo acima do limite.
- Testar edição/remoção da agenda pela interface após reload.
- Testar tentativa de edição da campanha como jogador e usuário não membro.
- Testar redimensionamento e rotação visual dos tokens pelas novas alças.
- Testar movimento por arraste/snap, persistência e sincronização entre dois navegadores.
- Testar reconexão, conflito HTTP 409 e duplicação de eventos.
- Testar sidebar, painel direito e Mover canvas em lobby, overview e mesa após alternância de tema.
- Testar fullscreen/resolução menor e múltiplas alternâncias da sidebar/painel.
- Confirmar Ctrl+C no launcher real e ausência de abertura de segunda instância.

## Limitações conhecidas

O importador ATLAS é deliberadamente raster nesta etapa. Não valida CRC ZIP porque o backend não implementou a leitura e comparação de CRC manual; o formato oficial deve ser validado novamente com os testes do CRC quando necessário. O fluxo atual valida entradas, manifesto, contrato, dimensões, assinatura PNG e escala; não extrai objetos estruturais.

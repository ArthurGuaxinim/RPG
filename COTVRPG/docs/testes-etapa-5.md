# Testes da Etapa 5 — layout, launcher e tokens

## Ambiente e abordagem

Windows, .NET SDK 8.0.428, ASP.NET Core/EF Core 8, SQLite, React 19, TypeScript e Vite. Os testes de integração foram feitos em banco temporário, sem alterar contas, campanhas ou mensagens do banco de desenvolvimento.

## Resultado automatizado e de integração

| Verificação | Estado | Resultado |
|---|---|---|
| Compilação .NET | Aprovado | `dotnet build COTVRPG.Api\COTVRPG.Api.csproj --no-restore`: sem erros ou avisos. |
| TypeScript e build integrado do frontend | Aprovado | `npm.cmd --prefix COTVRPG.Web run build`: `tsc -b` e Vite concluídos. |
| Migração incremental aplicada em banco isolado | Aprovado | Migration de tokens aplicada sem tocar no banco de desenvolvimento. |
| Autorização mestre/jogador e validação no backend | Aprovado | Testados membro/não membro, mestre/jogador, token bloqueado/oculto, exclusão e controle não autorizado; negações retornaram 403. |
| Persistência e controle de versão/conflito | Aprovado | Criação/edição persistidas; versão obsoleta retornou 409. Após reiniciar o backend, a API recuperou o token editado e os demais tokens. |
| Eventos SignalR entre dois clientes | Aprovado | Presença, criação, atualização autorizada e exclusão observadas no outro cliente. O registro dos handlers React foi corrigido para não depender de uma mensagem de chat anterior. |
| Importação de imagem | Parcial | PNG válido e deduplicação testados; arquivo falso com extensão PNG rejeitado com 400. JPG/JPEG, WebP, limite de bytes e dimensões extremas ainda requerem teste. |
| Health check e instância única do launcher | Aprovado | `/api/health` respondeu 200, navegador abriu a URL local e a segunda execução não iniciou outro backend nem outra aba. |
| Encerramento por Ctrl+C do launcher | Pendente | O backend foi encerrado pelo processo durante o teste de persistência; o fluxo interativo de Ctrl+C ainda requer confirmação manual. |

## Layout e canvas

Testado no navegador com viewport 640×720 e 390×844:

- Sidebar expandida/minimizada: trilhas de 112/48 px, sem transbordamento; alternância e mudança de largura do canvas observadas.
- Painel direito aberto/fechado: em 640×720, o canvas passou de 528×456 para 528×672; em 390×844, de 342×543 para 342×796. O painel é empilhado abaixo da área de jogo em telas estreitas.
- Grid e canvas sem imagem verificados; zoom passou de 28% para 33%. Em 390 px, a barra de zoom permaneceu dentro do canvas e rolável horizontalmente.
- Layout verificado após redimensionamento; Fit também foi exercitado no teste anterior.
- A área de tokens na biblioteca foi testada e corrigida para manter os botões acessíveis quando a altura do painel é limitada.

## Tokens

- Criação pela biblioteca, edição de nome/tamanho/rotação, duplicação e exclusão executadas na interface.
- API confirmou persistência e versão incrementada; os dados permaneceram disponíveis após reinicialização do backend.
- Movimento via API e controle de versão foram testados. Movimento visual por arraste/snap, redimensionamento por gesto, seleção múltipla e bloqueio no canvas ainda requerem validação manual.

## Regressão e itens manuais restantes

Não foi executada uma suíte completa de regressão das Etapas 1–4. Antes de declarar a etapa estável para uso geral, validar:

- JPEG/WebP válidos, tamanho máximo, dimensões extremas e arquivo inválido pelo fluxo de upload da interface.
- Importar imagem do mapa e exercitar pan, zoom e grid após redimensionamentos variados.
- Arraste/snap, rotação e redimensionamento visual, bloquear/desbloquear e seleção/desseleção.
- Dois navegadores autenticados pela interface, incluindo reconexão e permissões após reconectar.
- Ctrl+C na janela aberta pelo launcher e inicialização sem runtime/dependências.

Os testes de build e os fluxos efetivamente exercitados não substituem essas verificações manuais pendentes.

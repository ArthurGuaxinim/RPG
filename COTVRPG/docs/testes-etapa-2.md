# Testes da Etapa 2

## Builds

- Solucao .NET: passou sem erros.
- React/TypeScript/Vite: passou.
- Publicacao dos arquivos do frontend no backend: passou.

## Testes HTTP reais

- Cadastro e login da Etapa 1 preservados: passou.
- Perfil autenticado apos login: passou.
- Criacao de campanha privada: passou.
- Persistencia da campanha no SQLite: passou.
- Lobby com campanhas do usuario: passou.
- Solicitação de amizade: passou.
- Aceitacao de amizade: passou.
- Lista de amigos: passou.
- Convite por nome de usuario: passou.
- Convite pendente recebido pelo usuario: passou.
- Aceitacao do convite: passou.
- Usuario aceito como membro: passou.
- Detalhe da campanha com papel player: passou.
- Remocao de participante pelo mestre: passou.
- Listagem de notificacoes persistentes: passou.
- Notificacao sem ciclos de serializacao: corrigida e validada.
- Acesso privado sem sessao: retorno 401.
- Identificador de campanha inexistente: retorno 404.
- Migracoes: banco novo aplicou Etapa 1 e Etapa 2 separadamente.

## Problemas encontrados e corrigidos

1. SQLite nao suportou `ORDER BY DateTimeOffset`.
   - Corrigido ordenando listas em memoria.
2. A primeira separacao de migracoes colocou entidades da Etapa 2 na migracao da Etapa 1.
   - Corrigido com migração inicial de usuarios/sessoes e migração incremental de campanhas/social.
3. O endpoint de notificacoes serializava entidades EF completas e criava ciclos.
   - Corrigido com DTO explicito sem navegacoes.

## Limitacoes

- Upload de capa está implementado como armazenamento local em `/covers`; nao há armazenamento externo.
- Transferencia de propriedade esta implementada via endpoint; confirmaçao de UI nao foi incluida.
- Presenca online continua nao implementada.
- Personagens continuam vazios por nao pertencerem a esta etapa.
- Convite por codigo esta implementado no backend; pagina dedicada de codigo nao foi incluida no lobby.

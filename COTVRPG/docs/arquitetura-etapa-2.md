# Arquitetura da Etapa 2

## Extensao do dominio

A Etapa 2 amplia o banco existente sem substituir autenticacao, sessoes ou perfil:

- `Campaign`: nome, descricao, sistema, capa, privacidade, proprietario e estado.
- `CampaignMember`: membro, papel, estado, favorito e ultimo acesso.
- `CampaignInvite`: convite registrado por usuario ou codigo, validade e estado.
- `Friendship`: solicitacao, amizade aceita e estados resolvidos.
- `PlatformNotification`: evento persistente para o usuario destinatario.

## Permissoes

- Somente o proprietario cria membros administrativos e alteracoes administrativas.
- Somente o proprietario pode editar, convidar, remover membros ou encerrar.
- Um membro pode sair voluntariamente.
- O proprietario nao pode sair sem transferir ou encerrar.
- O membro player nao altera papeis.
- Campanhas privadas exigem membership ativo.
- Convites privados sao ligados ao destinatario ou protegidos por codigo seguro.

## Convites

Convites possuem codigo criptograficamente aleatorio armazenado como hash SHA-256. Estados:

- `pending`
- `accepted`
- `declined`
- `revoked`
- `expired`

Aceitar cria ou confirma um `CampaignMember` com papel `player`. Convites pendentes nao podem ser aceitos duas vezes.

## Amizades

Solicitacoes sao relacionamentos direcionados persistentes. Estados incluem `pending`, `accepted`, `declined` e `cancelled`. O backend impede solicitações consigo mesmo e relações contraditórias.

## Atividades e favoritos

`LastAccessedAt` registra acesso recente persistido por membro. `Favorite` permite favoritacao local da campanha sem criar uma estrutura separada. Campanhas recentes sao derivadas desta estrutura.

## Multiplayer futuro

IDs, membros, papeis e convites sao persistentes e independentes do estado temporario. A Etapa 3 podera adicionar WebSocket sem alterar a identidade de campanha ou o banco de permissoes.

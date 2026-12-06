# Arquitetura da Etapa 3

## Tecnologia

A comunicacao em tempo real usa ASP.NET Core SignalR sobre a autenticacao por cookie existente.

Justificativa:

- Reutiliza cookies HttpOnly e sessoes persistentes.
- Integra-se ao ASP.NET Core sem infraestrutura externa.
- Suporta reconexao e fallback de transporte.
- Permite grupos isolados por campanha.
- Pode evoluir para backplane em multiplas instancias.

## Hub

Endpoint:

- `/hubs/campaign`

Metodos:

- `JoinCampaign(campaignId)`
- `LeaveCampaign(campaignId)`
- `SendChat(campaignId, content)`

Eventos:

- `presenceUpdated`
- `chatMessage`

O hub deriva o usuario do principal autenticado. O frontend nao informa identidade ou papel.

## Salas

O nome do grupo e `campaign:<campaignId sem hifen>`.

No `JoinCampaign`, o servidor verifica:

- Usuario autenticado.
- Campanha ativa.
- Membro ativo da campanha.

O frontend nao escolhe acesso arbitrario: mesmo com o ID enviado ao hub, o backend bloqueia nao membros.

## Presenca

A presenca temporaria usa um registro em memoria por processo:

- connectionId
- userId
- nome
- avatar
- papel
- campanha

Um usuario permanece online enquanto possuir ao menos uma conexao ativa. Conexoes em abas ou dispositivos sao contadas separadamente. Ao reiniciar o backend, a presenca temporaria deve ser reconstruida pelas reconexoes.

## Chat

Mensagens persistentes estao em `CampaignMessages`:

- id
- campanha
- autor
- conteudo
- tipo
- criacao
- edicao
- exclusao logica

O envio e limitado a 2000 caracteres e a oito mensagens por dez segundos por usuario/campanha. Historico e entregue pela API REST e mensagens novas pelo hub.

## APIs

- `GET /api/campaigns/{campaignId}/chat?take=50`
- `POST /api/campaigns/{campaignId}/chat`

## Limites

- Presenca nao persiste apos reinicio da instancia.
- Estado temporario nao foi distribuido entre multiplas instancias.
- Redis/PostgreSQL nao sao necessarios nesta etapa.

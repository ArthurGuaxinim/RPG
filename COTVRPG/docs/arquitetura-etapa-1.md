# Arquitetura da Etapa 1

## Decisoes

A Etapa 0 nao havia sido aprovada nem existia uma base tecnica no workspace. A implementacao utiliza uma API ASP.NET Core modular e um frontend React separado, alinhados a direcao preliminar do plano mestre.

- Banco relacional persistente: SQLite no desenvolvimento por simplicidade operacional.
- Identidade: cookies HttpOnly validados contra sessoes persistentes.
- Senhas: PasswordHasher do ASP.NET Core.
- Seguranca: validacao servidor, indices unicos, logout/revogacao, origin check e rate limiting.
- Frontend: React/TypeScript responsivo publicado como arquivos estaticos pela API.
- Multiplayer futuro: identidade persistente e entidades de sessao ja separadas; sem WebSocket nesta etapa.

## Modelo

- `User`: ID UUID, username, display name, e-mail, hash, avatar, estado e datas.
- `UserPreferences`: 1:1 com usuario.
- `Session`: 1:N com usuario; armazenada por hash; criacao, expiracao e revogacao.
- `PasswordResetToken`: 1:N com usuario; armazenada por hash; criacao, expiracao e uso.

Campanhas, participantes, personagens, fichas, cenas, mapas e outros dados futuros serao entidades separadas, evitando um campo JSON gigante.

## API

- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `POST /api/auth/forgot-password`
- `POST /api/auth/reset-password`
- `GET /api/profile`
- `PUT /api/profile`
- `PUT /api/profile/password`

## Integracao ATLAS

Nao existe dependencia do ATLAS. A arquitetura mantem identidade, contas e persistencia separadas da futura engine de mapa. O formato compartilhado pode ser introduzido posteriormente sem acoplamento direto.

# Arquitetura da Etapa 9 - fichas de personagens

## Modelo persistente

A Etapa 9 adiciona duas entidades independentes:

- `CharacterSheetTemplate`: nome, sistema, descrição, indicador integrado e seções em JSON.
- `CharacterSheet`: campanha, proprietário, template opcional, nome, descrição, retrato e dados da ficha em JSON.

Os dados usam JSON para permitir campos diferentes sem adicionar uma coluna por atributo. A estrutura não força atributos como força/destreza para todos os personagens.

Tipos previstos nos templates:

- `text`;
- `longtext`;
- `integer`;
- `decimal`;
- `boolean`;
- `list`;
- `attribute`;
- `resource`;
- `image`.

Os modelos iniciais são semeados no startup:

- Ficha personalizada;
- Fantasia básica.

## Migração

`20261125185036_Stage9CharacterSheets` cria `CharacterSheetTemplates` e `CharacterSheets`, índices e relações:

- personagem/campanha em cascata;
- proprietário em cascata;
- template removido por `SetNull`.

Não modifica tabelas existentes nem altera os dados das campanhas.

## Permissões

- membro ativo pode criar personagem próprio;
- proprietário pode visualizar e editar personagens próprios;
- mestre da campanha pode listar, visualizar, editar e excluir personagens da campanha;
- usuário fora da campanha não pode listar ou acessar personagens;
- usuário não membro recebe `403`.

A regra é aplicada no backend em todos os endpoints.

## APIs

- `GET /api/campaigns/{campaignId}/characters/templates`
- `GET /api/campaigns/{campaignId}/characters`
- `POST /api/campaigns/{campaignId}/characters`
- `GET /api/campaigns/{campaignId}/characters/{characterId}`
- `PUT /api/campaigns/{campaignId}/characters/{characterId}`
- `DELETE /api/campaigns/{campaignId}/characters/{characterId}`

Os dados são limitados a 500 campos e 200 KB. Strings excedem o limite individual de 20 mil caracteres.

## Interface

A ficha aparece em:

- overview da campanha;
- aba Personagens da mesa;
- modal de criação;
- modal de edição com seções do modelo.

O estado não usa localStorage como persistência principal. O frontend usa os endpoints REST e mantém apenas estado visual local.

## Futuras extensões

Estrutura preparada para:

- modificadores;
- perícias;
- recursos atual/máximo;
- inventário;
- magias;
- progressão;
- regras específicas de sistemas.

Nenhum motor de regras ou cálculo automático foi implementado nesta etapa.

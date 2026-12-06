# Arquitetura da Etapa 6

## Consolidação da interface

O tema usa `UserPreferences.Theme` já persistido pelo perfil. O frontend aplica `data-theme` no elemento raiz, atualiza o tema imediatamente após salvar e restaura o valor do perfil ao iniciar. A cobertura clara usa classes e variantes dos componentes existentes; não altera lógica de jogo.

`Mover canvas` é estado local da mesa (`'select'|'pan'`). Só é aplicado pelo Canvas enquanto `view === 'table'`; ao sair da mesa o estado volta para seleção. O canvas recebe `panToolActive` separadamente das ferramentas de token e prioriza o arraste da câmera. O ícone é SVG inline, sem emoji.

## Edição da campanha

O endpoint existente `PUT /api/campaigns/{id}` continua sendo usado. Ele exige `campaign.OwnerId == userId` e valida nome, descrição, sistema e visibilidade. A interface abre um modal no overview e atualiza o objeto da campanha após salvar.

## Agenda

`CampaignScheduleEvent` é vinculado à campanha por chave estrangeira em cascata. A tabela usa índice `(CampaignId, StartsAt)`.

Endpoints:

- `GET /api/campaigns/{id}/schedule`
- `POST /api/campaigns/{id}/schedule`
- `PUT /api/campaigns/{id}/schedule/{eventId}`
- `DELETE /api/campaigns/{id}/schedule/{eventId}`

Somente o proprietário cria, altera ou remove eventos. Participantes ativos podem listar a agenda. Datas são validadas: término, quando informado, deve ser posterior ao início.

## Integração ATLAS

O formato inicial é o contrato raster `.atlas-map.zip` documentado pelo projeto ATLAS. O receptor não depende do código interno do ATLAS.

Requisitos do pacote:

- ZIP clássico com exatamente `manifest.json` e `map.png`;
- contrato `atlas.map-export`;
- `contractVersion: 1`;
- metadados `map.width` e `map.height`;
- PNG válido compatível com `pixelsPerMapPixel`;
- limites existentes de imagem e tamanho da plataforma.

Endpoint:

- `POST /api/campaigns/{campaignId}/maps/import-atlas`

Somente o proprietário pode importar. O arquivo é validado pelo backend antes de criar `CampaignMap`. O PNG é armazenado em `wwwroot/maps` como cópia independente. `Width`, `Height`, `GridEnabled`, `GridSize`, unidade `map-pixel` e escala raster são derivados do manifesto. O `Name` é gerado a partir das dimensões.

A integração não importa objetos editáveis, paredes, portas, iluminação, texturas separadas, assets, andares ou metadados estruturais. Esses dados não são descartados silenciosamente: a resposta informa `warning` e a interface mostra uma mensagem clara.

O modelo não exige migração de `CampaignMap`/`MapCamera`: preserva a entidade existente e cria um mapa raster novo sem substituir mapas existentes.

## Migração

`20261125133054_Stage6ScheduleAndAtlas` cria somente `CampaignScheduleEvents` e seu índice. Não altera bancos ou dados existentes.

## Proximos passos

- Validação end-to-end de upload ATLAS autenticado em dois clientes.
- Importação de pacotes gerados pelo ATLAS real, não apenas fixture sintética.
- Migração opcional para um contrato estrutural futuro quando o ATLAS declarar importação de camadas/objetos.

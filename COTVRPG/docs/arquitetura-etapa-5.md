# Arquitetura da Etapa 5 — tokens e objetos no mapa

## Modelo persistente

- `CampaignTokenAsset`: imagem reutilizável de uma campanha, identificada por SHA-256; registra URL, formato, dimensões, tamanho e data. Índice único `(CampaignId, Sha256)` evita duplicar o mesmo arquivo na biblioteca.
- `MapToken`: instância independente vinculada a campanha, mapa e asset. Armazena nome, tipo extensível, coordenadas do mapa, tamanho uniforme, rotação, visibilidade, bloqueio, proprietário, controlador, versão e atualização.
- A migração incremental `20261125034107_Stage5MapTokens` cria as duas tabelas e índices sem alterar as tabelas existentes. A API já aplica migrações pendentes no startup.

Os tipos aceitam identificadores alfanuméricos/hífens, preparados para `player-character`, `npc`, `enemy`, `creature`, `object`, `interactive` e `decorative`. Propriedades de ficha, regras, luz e efeitos permanecem fora deste modelo.

## Arquivos e validação

Assets ficam em `COTVRPG.Api/wwwroot/tokens/<campaignId>/<sha256>.<ext>` e são servidos pelo mesmo host. A importação usa os validadores de assinatura e dimensões compartilhados com os mapas; aceita PNG, JPEG/JPG e WebP, limita o arquivo a 20 MB, cada lado a 8192 px e a imagem a 50 milhões de pixels. GIF não é suportado. Uma imagem idêntica no escopo da campanha retorna o asset já persistido.

Os arquivos ficam fora do banco para manter o SQLite leve. São assets estáticos, como as imagens dos mapas; o acesso ao conteúdo usa o host local, não uma rota autenticada de streaming.

## APIs

Autenticadas e restritas a membros ativos:

- `GET /api/campaigns/{campaignId}/token-assets` — biblioteca do mestre.
- `POST /api/campaigns/{campaignId}/token-assets` — upload multipart; somente mestre.
- `GET /api/campaigns/{campaignId}/maps/{mapId}/tokens` — mestre recebe todos; jogadores apenas tokens visíveis.
- `POST /api/campaigns/{campaignId}/maps/{mapId}/tokens` — cria instância; somente mestre.
- `PUT /api/campaigns/{campaignId}/maps/{mapId}/tokens/{tokenId}` — atualiza token sob as regras abaixo.
- `DELETE /api/campaigns/{campaignId}/maps/{mapId}/tokens/{tokenId}` — somente mestre.

Validações do backend: vínculo mapa/campanha/asset; participação ativa; nome 1–80; tipo 1–32; coordenadas entre −1.000.000 e 1.000.000; tamanho uniforme de 1–2000 unidades; rotação limitada; membros ativos para proprietário/controlador; máximo de 500 tokens por mapa.

## Permissões e concorrência

- Mestre identificado pela propriedade real da campanha pode criar, alterar propriedades administrativas, controlar visibilidade/bloqueio, atribuir participantes e excluir qualquer token.
- Jogador só altera coordenadas, tamanho e rotação de token visível cujo `ControllerUserId` corresponda à conta autenticada e que não esteja bloqueado. Atualizações administrativas são rejeitadas, mesmo que o cliente manipule o payload.
- `Version` é token de concorrência. A escrita exige `ExpectedVersion`, incrementa a versão e responde HTTP 409 se outra gravação venceu.
- O cliente atualiza o desenho durante o arraste e persiste/sincroniza no pointer-up, limitando chamadas a uma por gesto.

## Canvas e interação

O mapa de fundo, grid e tokens são camadas de desenho separadas no mesmo Canvas 2D. Tokens usam coordenadas do mapa, tamanho quadrado máximo e dimensões da imagem mantidas por proporção. O hit-test considera rotação; bloqueios são indicados no contorno. Com grid ativo, o centro do token usa snap aos offsets e à célula configurados.

A barra lateral expandida/minimizada tem tracks distintos no CSS Grid (112/48 px), sem largura de filho transbordar sobre a trilha do canvas. O painel direito pode ser fechado; em resoluções estreitas ele passa para uma faixa inferior responsiva, não sobre o mapa. Rail e grupos têm altura mínima zero e rolagem própria. A biblioteca de assets mantém sua lista rolável sem colapsar os controles em painéis baixos; a barra de zoom pode rolar horizontalmente em canvases estreitos. `ResizeObserver` observa o container real; a resolução física segue o tamanho CSS e `devicePixelRatio`. Ao redimensionar, o ponto central do mundo é mantido para preservar câmera, zoom e pan.

## SignalR

Usa o hub existente `/hubs/campaign` e seus grupos `campaign:<id>`; não há segundo canal nem métodos de escrita no hub. Os handlers dos eventos de token são registrados ao criar a conexão, independentemente do chat. Depois de gravar, a API emite:

- `mapTokenCreated`
- `mapTokenUpdated`
- `mapTokenDeleted`
- `mapTokenRemoved`

Tokens visíveis são publicados para o grupo. Atualizações de token oculto são enviadas somente ao mestre; remoção ao grupo contém somente o ID para limpar um token que deixou de ser visível.

## Limitações e próximos passos

- Seleção múltipla, GIF, miniaturas, propriedade de token herdada automaticamente e streams autenticados de imagem não foram implementados.
- Jogadores podem controlar somente tokens explicitamente atribuídos; o mestre ainda precisa fazer essa atribuição na biblioteca.
- O upload tem limites por arquivo/dimensão e o mapa limita 500 instâncias. Não há limite de frequência separado por usuário; o cliente só envia a gravação no fim de cada arraste.
- Imagens residuais podem permanecer no disco quando assets/campanhas são removidos; não foi incluída limpeza de arquivos para não apagar assets compartilhados/reutilizáveis.
- As imagens ficam sob `wwwroot` e portanto usam o modelo de acesso estático atual; visibilidade de token protege os dados e eventos da instância, não é uma ACL de mídia.
- Os testes em `testes-etapa-5.md` registram o que foi exercitado e o que permanece manual; ainda faltam arraste/snap visual em mapa com imagem, casos de upload de JPEG/WebP/limites extremos e encerramento interativo do launcher por Ctrl+C.

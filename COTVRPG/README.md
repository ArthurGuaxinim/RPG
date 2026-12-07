# COTV RPG

Fundacao da plataforma RPG online com contas persistentes e lobby de campanhas.

## Stack

- ASP.NET Core 8
- Entity Framework Core 8
- SQLite
- React 19
- TypeScript 5
- Vite 8

## Executar

```powershell
dotnet build D:\COTVRPG\COTVRPG.sln
Set-Location D:\COTVRPG\COTVRPG.Web
npm.cmd ci
npm.cmd run build
dotnet run --project D:\COTVRPG\COTVRPG.Api\COTVRPG.Api.csproj --urls http://localhost:5226
```

Abra http://localhost:5226.

O build do Vite publica o frontend em `COTVRPG.Api\wwwroot` e preserva os arquivos de mapas existentes. O backend hospeda a interface e a API no mesmo endereco.

Para desenvolvimento separado do frontend:

```powershell
cd D:\COTVRPG\COTVRPG.Web
npm install
npm run dev
```

O Vite encaminha `/api` para http://localhost:5226.

## Banco e persistencia

A conexao padrao e `Data Source=cotvrpg.db`. O arquivo fica no diretorio de trabalho da API. O EF Core cria o modelo na primeira inicializacao. Para producao, configure `ConnectionStrings__Default` com um banco gerenciado ou PostgreSQL apos a migracao da infraestrutura.

Entidades iniciais:

- `Users`: identidade, senha com hash, estado e avatar.
- `UserPreferences`: tema, idioma e notificacoes.
- `Sessions`: cookie vinculado a sessao persistente, expiracao e revogacao.
- `PasswordResetTokens`: token com hash, expiracao e uso unico.

O banco inclui indices unicos para e-mail e nome de usuario e chaves estrangeiras em cascata.

## Autenticacao

- Senhas usam `PasswordHasher` do ASP.NET Core.
- Sessao usa cookie HttpOnly com autenticacao baseada em cookie.
- O cookie usa `SameSite=Strict`, expira em 30 dias e possui renovacao deslizante.
- O banco registra o hash da sessao, nao o token bruto.
- Logout revoga a sessao persistente e encerra o cookie.
- Troca de senha revoga outras sessoes.
- Redefinicao revoga todas as sessoes.
- Rate limiting limita requisicoes de autenticacao a 10 por minuto por processo.
- Requisicoes mutaveis com Origin externo sao bloqueadas.

## Recuperacao de senha

O fluxo nao revela se o e-mail existe.

- Em ambiente de desenvolvimento, a resposta inclui `developmentToken`.
- Em producao, configure um provedor de e-mail real e remova o retorno do token.
- Tokens expiram em uma hora e sao invalidados apos o uso.
- Tokens sao armazenados somente por hash SHA-256.

Variaveis necessarias para a integracao futura:

- `ConnectionStrings__Default`
- `ASPNETCORE_ENVIRONMENT`
- `ASPNETCORE_URLS`
- `PASSWORD_RESET_FROM_ADDRESS`
- `PASSWORD_RESET_SMTP_HOST`
- `PASSWORD_RESET_SMTP_PORT`

## Estrutura

```text
COTVRPG.Api/
  Auth/
  Data/
  Domain/
  wwwroot/
COTVRPG.Web/
  src/
Plano_Mestre_Plataforma_RPG.pdf
```

## APIs da Etapa 2

- `GET /api/campaigns`
- `POST /api/campaigns`
- `GET /api/campaigns/discover`
- `GET|PUT|DELETE /api/campaigns/{id}`
- `POST /api/campaigns/{id}/cover`
- `POST /api/campaigns/{id}/favorite`
- `POST /api/campaigns/{id}/transfer/{userId}`
- `GET|PUT|DELETE /api/campaigns/{id}/members/{memberId}`
- `POST|GET /api/campaigns/{id}/invites`
- `GET|POST|DELETE /api/invites`
- `GET /api/friends`
- `GET /api/friends/search`
- `GET|POST /api/friends/requests`
- `POST /api/friends/requests/{id}/respond`
- `DELETE /api/friends/{friendId}`
- `GET /api/notifications`
- `POST /api/notifications/{id}/read`
- `POST /api/notifications/read-all`

## Multiplayer da Etapa 3

- Hub SignalR: `/hubs/campaign`
- Metodos: `JoinCampaign`, `LeaveCampaign`, `SendChat`
- Eventos: `presenceUpdated`, `chatMessage`
- Historico: `GET /api/campaigns/{campaignId}/chat`
- Envio REST: `POST /api/campaigns/{campaignId}/chat`

A presenca esta limitada ao processo atual da API. A API impede duas instancias locais usando o mesmo caminho SQLite, mas nao coordena processos em maquinas diferentes. Implantacao multi-maquina continua desativada; Redis/backplane nao foi introduzido.

## Canvas da Etapa 4

- Renderizacao: Canvas 2D nativo.
- Controles: pan por arraste, zoom por scroll/botoes, Fit e Centro.
- Grid quadrado configuravel por mapa.
- Coordenadas persistidas no modelo logico do mapa.
- Camera persistida por usuario e mapa.
- Importacao: PNG, JPG/JPEG e WebP até 20 MB.
- APIs de mapas: `/api/campaigns/{campaignId}/maps`
- APIs de camera: `/api/campaigns/{campaignId}/maps/{mapId}/camera`

## Interface da mesa

- Clique em uma campanha: abre o overview administrativo.
- `Entrar na mesa` ou `Iniciar sessão`: abre a mesa jogável.
- A mesa possui barra de ferramentas recolhível à esquerda.
- O painel direito pode ser ocultado para ampliar o canvas e alterna chat, jogadores, personagens, recursos, turnos e configurações.
- Em telas estreitas, o painel muda para uma faixa inferior; em celulares, ele pode ser ocultado para liberar espaço ao canvas.
- Ferramentas ainda não implementadas são desabilitadas ou marcadas como futuras.

## Inicializador do Windows

Execute [Iniciar COTV RPG.bat](./Iniciar%20COTV%20RPG.bat) por duplo clique. O `.bat` e o launcher principal e executa diretamente `dotnet`, `npm.cmd`, `curl.exe` e comandos do Windows; **nao inicia nem depende do PowerShell ou do arquivo `.ps1`**.

O launcher:

- verifica .NET 8 SDK/runtime, Node.js/npm, dependencias ja instaladas do frontend, `curl.exe` e os arquivos do projeto;
- recusa iniciar se a porta 5226 ja estiver ocupada, sem reutilizar nem encerrar o processo existente;
- compila frontend e backend sem restaurar ou instalar pacotes automaticamente;
- inicia a API com a pasta `COTVRPG.Api` como diretório de trabalho e aguarda `GET /api/health` em `http://localhost:5226`;
- abre o navegador somente depois que a API e o banco respondem ao health check;
- grava a saida do backend em `%TEMP%\COTVRPG\backend-launcher.log` e mostra o erro se a inicializacao falhar.

A API tambem mantem uma trava de instancia por caminho normalizado do SQLite, impedindo dois processos locais de usarem o mesmo banco, inclusive se tentarem usar portas diferentes. O backend fica numa janela minimizada **COTV RPG API**; feche essa janela para encerrar o servidor.

O arquivo `Iniciar COTV RPG.ps1` permanece apenas como alternativa manual e nao e chamado pelo `.bat`. Ele nao possui assinatura digital; com a politica PowerShell local `Restricted`, sua execucao continua proibida. Nao use `ExecutionPolicy Bypass` nem reduza a politica. Se houver necessidade administrativa de executar o `.ps1`, o administrador deve aprovar uma politica de execucao apropriada e, se exigido, uma assinatura confiavel.

O launcher `.bat` nao contorna WDAC/Code Integrity. Se a politica bloquear `COTVRPG.Api.dll`, sera necessaria autorizacao administrativa especifica ou uma compilacao assinada por um certificado aceito pela politica. Nao crie exclusoes amplas nem desative protecoes.

Inicializacao manual em caso de falha:

```powershell
Set-Location D:\COTVRPG
dotnet build .\COTVRPG.sln
Set-Location .\COTVRPG.Web
npm.cmd ci
npm.cmd run build
Set-Location ..\COTVRPG.Api
dotnet run --no-build --no-launch-profile --urls http://localhost:5226
```

O banco SQLite padrao fica em `COTVRPG.Api\cotvrpg.db` (incluindo os arquivos `-wal` e `-shm` durante a execucao). Mapas importados ficam em `COTVRPG.Api\wwwroot\maps`; imagens reutilizaveis de tokens ficam em `COTVRPG.Api\wwwroot\tokens\<id-da-campanha>`. Esses arquivos nao devem ser removidos durante uma limpeza de build ou com a API em execucao.

## Etapa 5 — tokens

- Imagens de token PNG, JPEG e WebP são armazenadas uma vez por campanha e reutilizadas pela biblioteca.
- Tokens independentes do mapa de fundo persistem posição, tamanho, rotação, tipo, visibilidade, bloqueio, proprietário, controlador e versão.
- O mestre gerencia qualquer token; jogadores só podem mover tokens visíveis atribuídos a eles como controladores e não bloqueados. O backend impõe essas regras.
- Movimentos usam coordenadas do mapa e snap ao grid existente; o estado visual local acompanha o arraste e a gravação/sincronização ocorre ao soltar.
- Alterações são persistidas por API e publicadas no hub SignalR da campanha. Versões incompatíveis retornam conflito em vez de sobrescrever silenciosamente.
- GIF e seleção múltipla ainda não são suportados. A biblioteca é privada ao mestre; arquivos estáticos usam a mesma hospedagem local dos mapas.
- Mais detalhes: [arquitetura-etapa-5.md](./docs/arquitetura-etapa-5.md) e [testes-etapa-5.md](./docs/testes-etapa-5.md).

## Etapa 6 — consolidação e integração ATLAS

- Tema claro/escuro persistido nas preferências do usuário e aplicado sem recarregar a aplicação.
- Ferramenta “Mover canvas” isolada à mesa jogável, com ícone SVG e estado reiniciado ao sair da mesa.
- Edição de campanhas disponível ao mestre; agenda persistente permite criar, editar e remover sessões.
- Importação de mapas `.atlas-map.zip` do ATLAS. O pacote deve conter apenas `manifest.json` e `map.png`, usar o contrato `atlas.map-export` versão 1 e ter dimensões compatíveis.
- A importação cria uma cópia raster do mapa no `CampaignMap`, preservando dimensões, PNG, grid e escala raster disponível no manifesto.
- Elementos editáveis, iluminação, camadas separadas e objetos estruturais do ATLAS não são importados nesta versão; o usuário recebe esse aviso.
- O gerenciador de mapas oferece a importação ATLAS também quando não existe mapa criado.
- Mais detalhes: [arquitetura-etapa-6.md](./docs/arquitetura-etapa-6.md) e [testes-etapa-6.md](./docs/testes-etapa-6.md).

## Etapa 9 — fichas de personagens

- Personagens pertencem a campanhas e usuários proprietários.
- Modelos disponíveis: Ficha personalizada e Fantasia básica.
- Fichas são persistidas em SQLite/EF Core por JSON estruturado.
- Campos suportados incluem texto, inteiro, decimal, booleano, lista, atributo, recurso e texto longo.
- O mestre pode visualizar personagens da campanha; proprietários podem criar e editar suas próprias fichas.
- A interface está integrada ao overview da campanha e à aba Personagens da mesa.
- Não há motor de regras, rolagens ou alteração automática de recursos nesta etapa.
- Mais detalhes: [arquitetura-etapa-9.md](./docs/arquitetura-etapa-9.md) e [testes-etapa-9.md](./docs/testes-etapa-9.md).

## Etapa 7 — iluminação, visão e fog

- Luzes, paredes e áreas de Fog of War são objetos persistentes independentes da imagem do mapa.
- O mestre cria luzes por clique, paredes por arraste e áreas reveladas/ocultas no canvas.
- Tokens podem configurar `VisionEnabled` e `VisionRange`; o cálculo completo de polígonos de visão será desenvolvido em incremento posterior.
- Paredes diferenciam bloqueio de visão e bloqueio de luz.
- Fog global usa uma camada independente sobre o mapa e recortes circulares das áreas reveladas.
- Permissões administrativas são validadas no backend; jogadores recebem `403`.
- Todos os elementos usam o hub SignalR da campanha.
- Esta versão não realiza raycasting, edição visual posterior nem ACL secreta completa do fog.
- Mais detalhes: [arquitetura-etapa-7.md](./docs/arquitetura-etapa-7.md) e [testes-etapa-7.md](./docs/testes-etapa-7.md).

## Backup e recuperacao

Pare a API, copie o arquivo `cotvrpg.db` e os arquivos `-shm`/`-wal` para uma pasta versionada, e restaure os tres arquivos mantendo o mesmo diretório. Em SQLite com WAL, prefira a ferramenta de backup do SQLite ou copie com a API parada.

## Limitacoes conhecidas

- E-mail real ainda nao esta configurado; o ambiente de desenvolvimento entrega o token na resposta.
- SQLite e adequado para desenvolvimento e baixa escala. PostgreSQL e o caminho recomendado para implantacao multiprocessada.
- A origem mutavel aceita localhost como excecao de desenvolvimento.
- O rate limiting atual e em memoria e reinicia quando o processo reinicia.
#   R P G  
 

## CartographicCore compartilhado

O frontend resolve `@cotvrpg/cartographic-core` no build do monorepositório para `CartographicCore/src/index.js`. O núcleo é responsável por cálculos puros de interseção e visibilidade; o Canvas do COTV continua responsável pela renderização e a aplicação continua responsável por permissões e estado.

O `CanvasMap` usa o polígono de visibilidade para recortar a névoa de guerra a partir de tokens com visão habilitada, respeitando segmentos de paredes marcados como bloqueadores de visão. Isso é um efeito visual no cliente, não um controle de autorização: as políticas de acesso a tokens, paredes, luzes e áreas de névoa devem continuar aplicadas no backend/banco.

# Arquitetura da Etapa 4

## Renderizacao

O canvas usa Canvas 2D nativo do navegador.

Justificativa:

- Adequado ao pan, zoom, grid e mapas raster.
- Nao adiciona engine ou runtime extra.
- Permite separar camera, viewport e modelo do mapa.
- Renderiza a area visivel sem criar uma superficie gigante.
- Pode evoluir para camadas independentes.

## Modelo de mapa

`CampaignMap` contem:

- campanha
- nome e descricao
- largura e altura logicas
- referencia da imagem
- unidade e escala
- fundo
- configuracao completa do grid

O tamanho de monitor nao define o tamanho do mapa.

## Viewport e camera

`camera.ts` implementa:

- coordenadas de tela para mapa
- zoom ancorado sob o cursor
- fit
- centralizacao
- limites de 10% a 800%

`MapCamera` persiste separadamente por mapa e usuario:

- cameraX
- cameraY
- zoom

Portanto, pan e zoom nao alteram o mapa nem a visualizacao de outros usuarios.

## Grid

O grid usa uma camada separada de desenho:

- ativacao
- tamanho
- cor
- opacidade
- espessura
- offsets X/Y

Linhas sao calculadas apenas dentro da faixa visivel da viewport.

## Importacao

Arquivos permitidos:

- PNG
- JPG/JPEG
- WebP

Limites:

- 20 MB
- 20000 por 20000 pixels

A importacao valida assinatura/magic bytes e dimensoes. O arquivo e armazenado em `wwwroot/maps`; metadados ficam no SQLite.

## Permissoes

Somente o mestre pode:

- criar mapas
- alterar configuracoes
- importar imagens
- excluir mapas

Participantes ativos podem:

- listar
- abrir
- visualizar
- salvar sua camera individual

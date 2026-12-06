# Testes da Etapa 4

## Builds

- Backend: passou sem erros.
- Frontend Canvas/TypeScript/Vite: passou.

## Banco

Aplicada a migracao `20261124191755_Stage4CanvasMaps`:

- `CampaignMaps`
- `MapCameras`
- indices e chaves estrangeiras.

## Testes HTTP

- Criacao de mapa vazio: passou.
- Dimensoes persistidas: passou.
- Mais de um mapa suportado pela entidade e lista: passou.
- Atualizacao de nome e grid: passou.
- Camera individual salva: passou.
- Camera recuperada com zoom 1.25: passou.
- PNG valido importado: passou.
- Arquivo falso `.png` rejeitado como formato invalido: passou.
- URL e dimensoes da imagem persistidas: passou.

## Testes visuais do navegador

Os controles implementados cobrem:

- zoom por botoes
- zoom pelo scroll sobre o ponto do cursor
- pan por arraste
- centralizar
- fit
- grid configuravel
- coordenadas logicas no rodape
- gerenciador de mapas

## Limitacoes

- Touch nao possui manipulador dedicado, mas o Canvas recebe ponteiros mouse/touch basicos.
- O upload nao gera miniatura separada.
- JPG e WebP possuem validacao de assinatura/dimensoes basica.
- A camada de objetos nao foi implementada.

# Arquitetura da reorganizacao da interface

## Separacao de areas

A aplicacao agora distingue:

- `campaign`: overview administrativo da campanha.
- `table`: sessao visual jogavel.

Abrir um card no lobby abre o overview. `Entrar na mesa` ou `Iniciar sessao` abre a mesa.

## Mesa virtual

Estrutura:

- barra vertical compacta
- canvas central
- painel direito com abas

Abas:

- chat
- jogadores
- personagens, reservada
- recursos, reservada
- ordem de turno, reservada
- configuracoes

Ferramentas nao implementadas permanecem desabilitadas ou identificadas como futuras.

## Barras

A barra esquerda pode ser recolhida e expandida sem recriar o canvas.

## Importacao de mapas

Fluxo completo:

1. mestre seleciona o arquivo.
2. frontend envia multipart/form-data.
3. backend valida assinatura, tamanho e dimensoes.
4. imagem e gravada em `wwwroot/maps`.
5. URL relativa e dimensoes sao persistidas no mapa.
6. frontend recebe o mapa atualizado.
7. `CanvasMap` carrega a imagem e reaplica viewport.

O problema visual encontrado foi que o canvas mantinha camera inicial no espaco mesmo sem uma camera persistida. O mapa podia existir no backend e no banco sem ser ajustado a viewport. Agora, quando nao existe camera salva, o frontend aplica Fit automaticamente e persiste o resultado.

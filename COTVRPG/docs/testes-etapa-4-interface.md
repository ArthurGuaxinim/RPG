# Testes da reorganizacao da interface

## Builds

- Backend: passou.
- Frontend React/TypeScript/Vite: passou.

## Fluxo de interface

- Card da campanha abre overview.
- Overview possui botao para entrar na mesa.
- Mesa nao mistura administracao no canvas central.
- Rail esquerda possui recolhimento.
- Painel direito possui abas.
- Chat permanece conectado ao SignalR.
- Presenca permanece no painel de jogadores.

## Importacao

- Upload PNG real: 200.
- URL persistida com `/maps/...`.
- Arquivo retornou estaticamente: 200.
- Dimensoes detectadas do PNG: persistidas.
- Camera recuperada após atualizacao: passou.

## Regressao

- APIs privadas sem cookie: 401.
- Criacao de mapa: passou.
- Criacao de campanha: passou.
- Cadastro/login: passou.
- Persistencia da camera: passou.

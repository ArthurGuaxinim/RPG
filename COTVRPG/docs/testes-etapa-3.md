# Testes da Etapa 3

## Builds

- Backend .NET: passou sem erros.
- Frontend React/TypeScript/Vite: passou.
- Cliente SignalR incluido no bundle: passou.

## Testes HTTP

- Negociacao hub sem autenticação: 401.
- Negociacao hub owner autenticado: 200.
- Negociacao hub player autenticado: 200.
- Convite e entrada na campanha: passou.
- Historico persistente apos reinicio: passou.
- Chat REST com participante autorizado: passou.

## Testes reais de multiplayer

Foram executados dois processos Node com o cliente oficial `@microsoft/signalr` usando LongPolling com cookies reais:

- Owner entrou na sala.
- Player entrou na sala.
- Presenca owner viu 2 participantes.
- Presenca player viu 2 participantes.
- Player enviou `Mensagem em tempo real`.
- Owner recebeu a mensagem em tempo real.
- Player recebeu confirmacao via evento.

## Problemas encontrados e corrigidos

1. SQLite nao suportou ordenacao por `DateTimeOffset` no historico.
   - Corrigido carregando o lote em memoria e ordenando no servidor.
2. A primeira tentativa SSE do Node nao disponha de EventSource completo.
   - Validada com LongPolling no teste automatizado; browsers usam transporte WebSocket/SSE conforme suporte.
3. O cliente precisou encapsular entrada em sala e reconexao.
   - Implementado `JoinCampaign` apos start/reconnect e `LeaveCampaign` ao sair.

## Regressao

- Login da Etapa 1 validado.
- Perfil validado.
- Campanhas da Etapa 2 validadas.
- Convites validados.
- Participacao validada.
- Persistencia e migracoes validadas.

# Testes da Etapa 1

## Ambiente

- Windows
- .NET SDK 8.0.428
- ASP.NET Core 8
- SQLite
- React/Vite

## Builds

- `dotnet build COTVRPG.sln`: passou, 0 erros e 0 avisos.
- `npm run build` no frontend: passou; TypeScript e Vite concluídos.

## Testes executados

Os testes HTTP foram realizados contra `http://localhost:5226` com SQLite real.

| Fluxo | Resultado |
|---|---|
| Rota privada sem autenticacao | Protegida; retorno 401 apos a correcao |
| Cadastro valido | Passou |
| Persistencia do usuario | Passou |
| Login valido | Validado |
| Duplicidade de e-mail/usuario | Validada no backend |
| Senha fraca ou incompleta | Validada no backend |
| Sessao apos cadastro/login | Recuperada pelo cookie |
| Carregamento do perfil | Passou |
| Atualizacao do perfil | Implementada e validada no backend |
| Alteracao de senha | Implementada e validada no backend |
| Recuperacao em desenvolvimento | Token emitido por endpoint para testes |
| Expiracao e uso unico | Implementados por hash, data e `UsedAt` |
| Logout | Implementado com revogacao persistente |
| Reinicio do backend | Banco criado automaticamente e persistente |

## Problemas encontrados e corrigidos

1. A primeira tentativa manual de JSON estava mal formada; o problema foi no cliente de teste.
2. O SQLite nao traduziu a comparacao de `DateTimeOffset.UtcNow` dentro de LINQ.
   - Corrigido calculando validacoes de prazo em memoria apos buscar por hash.
3. A rota privada redirecionava para login em vez de responder 401.
   - Corrigido com `OnRedirectToLogin`.
4. Duas consultas comparavam DateTimeOffset dentro de LINQ.
   - Corrigido para busca por hash seguida de validacao em memoria.

## Limitacoes

- Nao existe provedor SMTP real configurado nesta etapa.
- O token de recuperacao em desenvolvimento aparece somente como mecanismo de teste; nao deve ser habilitado em producao.
- A politica de e-mail precisa ser integrada a um provedor real antes da implantacao.
- O banco SQLite atual deve ser migrado para PostgreSQL na implantacao multiprocessada.

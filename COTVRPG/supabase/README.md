# COTVRPG no Supabase

Backend do simulador **COTVRPG** migrado do ASP.NET Core/SQLite/SignalR para o
Supabase. Esta pasta contém o schema, a segurança (RLS), os triggers, o Realtime
e o Storage. As **Edge Functions** (lógica autoritativa de rolagens) virão em
`supabase/functions/` nas próximas fases.

Projeto Supabase: ref **`lavdpejflnxrvepefphx`** → `https://lavdpejflnxrvepefphx.supabase.co`

## Migrations (ordem de aplicação)

| Arquivo | O que faz |
|---|---|
| `20261206120000_schema.sql` | Todas as tabelas, chaves e índices |
| `20261206120100_rls.sql` | Funções auxiliares + políticas RLS (baseline) |
| `20261206120200_triggers_realtime.sql` | Profile no cadastro, `updated_at`, publicação Realtime |
| `20261206120300_storage.sql` | Buckets `campaign-maps` e `campaign-tokens` + políticas |

## Como aplicar

**Opção A — Supabase CLI (recomendado):**
```bash
# dentro de COTVRPG/
supabase link --project-ref lavdpejflnxrvepefphx
supabase db push
```

**Opção B — SQL Editor do dashboard:** cole o conteúdo de cada arquivo **na ordem
da tabela acima** e execute um por vez.

> Dica: teste local com `supabase start` + `supabase db reset` antes de mandar pro
> projeto na nuvem.

## Principais diferenças em relação ao backend .NET

- **Usuários**: `User` virou a tabela `profiles` (PK = `auth.users.id`). E-mail e
  senha agora são do **Supabase Auth**. As tabelas `Session` e
  `PasswordResetToken` **não existem mais** — sessão/JWT e reset de senha são
  nativos do Auth.
- **Cadastro**: o front chama `supabase.auth.signUp({ email, password, options:
  { data: { username, display_name } } })`. O trigger `handle_new_user` cria o
  `profile` e as `user_preferences` automaticamente.
- **Realtime**: substitui o SignalR Hub. O front assina mudanças nas tabelas
  publicadas (chat, tokens, luzes, paredes, fog, mapas, membros).
- **Rolagens**: continuam **server-authoritative**, agora via Edge Function
  (próxima fase). Clientes **não** inserem rolagens direto — só chat comum.
- **Storage**: `private-assets/maps` e `private-assets/tokens` viram os buckets
  privados `campaign-maps` e `campaign-tokens`. Caminho dos arquivos:
  `"<campaign_id>/<arquivo>"` (as políticas usam a 1ª pasta pra checar acesso).

## Papéis

- **Mestre/GM** = `campaigns.owner_id` **ou** membro com `role = 'owner'`.
- **Jogador** = membro com `role = 'player'`.

As políticas RLS são um **baseline**; serão refinadas por endpoint conforme cada
grupo for portado (auth → CRUD → realtime → storage → rolagens).

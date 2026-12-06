# Edge Functions do COTVRPG

Lógica **server-authoritative** portada do backend .NET para Deno/TypeScript.

## `post-roll`

Processa **rolagens** (o caminho de rolagem do antigo `POST /api/campaigns/{id}/chat`).
Chat comum (sem `rollDetails`) **não** passa aqui — é inserido direto na tabela
`campaign_messages` pelo frontend, protegido por RLS.

Por que uma Edge Function e não o cliente: o servidor **gera os dados** (RNG
criptográfico), **ignora** `rolls`/`total` enviados pelo cliente e só aceita
modificadores **verificados contra a ficha salva** — é isso que impede trapaça.

### Requisição
`POST /functions/v1/post-roll` com `Authorization: Bearer <jwt do usuário>`:
```json
{
  "campaignId": "uuid-da-campanha",
  "rollDetails": {
    "name": "Furtividade",
    "rollType": "Perícia",
    "diceExpression": "1d20",
    "mode": "normal",
    "attribute": "dexterity",
    "modifiers": [{ "label": "Atributo dexterity", "value": 2 }],
    "characterSheetId": "uuid-da-ficha",
    "rolls": [], "alternateRolls": [], "total": 0
  }
}
```
`rolls`/`total` podem vir vazios/falsos — são descartados pelo servidor.

### Resposta
```json
{
  "id": "...", "campaignId": "...", "authorId": "...",
  "authorName": "...", "authorUsername": "...", "avatarUrl": null,
  "content": "Furtividade: 14 + 2 = 16",
  "rollDetails": { ... rolagem gerada pelo servidor ... },
  "messageType": "roll",
  "serverManagedHp": null,
  "createdAt": "..."
}
```
A mensagem inserida aparece para os outros jogadores via **Realtime**
(`campaign_messages`); mudanças de PV (death save / hit dice) via
`character_sheets` + o campo `serverManagedHp` da resposta.

### Tipos de rolagem com autoridade sobre a ficha
- **"Teste Contra a Morte"** e **"Dados de Vida"** exigem `characterSheetId` e
  atualizam o `data_json` da ficha de forma atômica (concorrência otimista via
  `commit_roll_message`).

### Módulos (`_shared/`)
| Arquivo | Equivalente .NET |
|---|---|
| `rollEngine.ts` | `CampaignRollDetails.TryGenerateServerRoll` + `IsExpressionAllowed` |
| `rollModifierAuthority.ts` | `RollModifierAuthority.TryResolve` |
| `deathSaveAuthority.ts` | `DeathSaveAuthority.TryApplyServerRoll` |
| `hitDiceAuthority.ts` | `HitDiceAuthority.TryApplyServerRoll` |
| `rng.ts` | `RandomNumberGenerator.GetInt32` (sem viés) |
| `sheetJson.ts` | helpers de leitura/escrita do `JsonNode`/`JsonElement` |

## Deploy
```bash
supabase functions deploy post-roll --project-ref lavdpejflnxrvepefphx
```
`SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` são injetadas
automaticamente pelo runtime do Supabase.

## Validação local
A lógica pura foi validada reproduzindo os cenários do `RollSecurityTests`
(38 asserções, inclusive "ignora rolls/total do cliente"). Para rodar a função
inteira localmente: `supabase functions serve post-roll`.

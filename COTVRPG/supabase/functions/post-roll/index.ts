// Edge Function: post-roll
// Porta o caminho de ROLAGEM do endpoint POST /api/campaigns/{id}/chat (.NET).
// Rolagens são server-authoritative: o cliente manda a intenção, o servidor
// gera os dados, verifica os modificadores pela ficha e grava atomicamente.
// (Chat comum, sem rollDetails, é inserido direto pelo frontend via RLS.)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { apiError, corsHeaders, jsonResponse } from "../_shared/cors.ts";
import type { ChatSendRequest } from "../_shared/types.ts";
import { tryGenerateServerRoll } from "../_shared/rollEngine.ts";
import { tryResolveModifiers } from "../_shared/rollModifierAuthority.ts";
import { tryApplyDeathSave } from "../_shared/deathSaveAuthority.ts";
import { tryApplyHitDice } from "../_shared/hitDiceAuthority.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

interface Body extends ChatSendRequest {
  campaignId?: string;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return apiError("method_not_allowed", "Use POST.", 405);
  }

  // --- autenticação ---
  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) return apiError("unauthorized", "Faltou o token de acesso.", 401);

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });
  const { data: userData, error: userError } = await admin.auth.getUser(token);
  if (userError || !userData.user) {
    return apiError("unauthorized", "Sessão inválida.", 401);
  }
  const userId = userData.user.id;

  // --- corpo ---
  let body: Body;
  try {
    body = await req.json();
  } catch {
    return apiError("invalid_body", "Corpo JSON inválido.");
  }
  const campaignId = body.campaignId;
  if (!campaignId) return apiError("invalid_body", "campaignId é obrigatório.");
  if (!body.rollDetails) {
    return apiError(
      "missing_roll",
      "Esta função só processa rolagens. Chat comum vai direto pela tabela.",
    );
  }

  // --- associação ativa à campanha ativa ---
  const { data: membership } = await admin
    .from("campaign_members")
    .select("user_id")
    .eq("campaign_id", campaignId)
    .eq("user_id", userId)
    .eq("status", "active")
    .maybeSingle();
  const { data: campaign } = await admin
    .from("campaigns")
    .select("owner_id, status")
    .eq("id", campaignId)
    .maybeSingle();
  if (!campaign || campaign.status !== "active" || (!membership && campaign.owner_id !== userId)) {
    return apiError("forbidden", "Você não participa desta campanha.", 403);
  }

  // --- prepara a rolagem ---
  const rollRequest = {
    ...body.rollDetails,
    name: (body.rollDetails.name ?? "").trim(),
    rollType: (body.rollDetails.rollType ?? "").trim(),
  };
  const isDeathSave = rollRequest.rollType === "Teste Contra a Morte";
  const isHitDice = rollRequest.rollType === "Dados de Vida";
  if ((isDeathSave || isHitDice) && !rollRequest.characterSheetId) {
    return apiError(
      isDeathSave ? "death_save_requires_character" : "hit_dice_requires_character",
      "A rolagem precisa identificar a ficha do personagem.",
    );
  }

  // --- modificadores confiáveis (derivados da ficha) ---
  let trustedModifiers: { label: string; value: number }[] = [];
  let rollCharacter: { id: string; data_json: unknown; owner_user_id: string } | null = null;
  if (rollRequest.characterSheetId) {
    const { data: sheet } = await admin
      .from("character_sheets")
      .select("id, data_json, owner_user_id")
      .eq("id", rollRequest.characterSheetId)
      .eq("campaign_id", campaignId)
      .maybeSingle();
    if (!sheet) {
      return apiError("invalid_roll_character", "A ficha da rolagem não pertence a esta campanha.");
    }
    if (sheet.owner_user_id !== userId && campaign.owner_id !== userId) {
      return apiError("forbidden", "Você não controla esta ficha.", 403);
    }
    rollCharacter = sheet as typeof rollCharacter;
    const resolved = tryResolveModifiers(rollRequest, sheet.data_json);
    if (!resolved.ok) {
      return apiError("unverified_roll_modifiers", "Os modificadores não correspondem à ficha salva.");
    }
    trustedModifiers = resolved.modifiers;
  } else if (!Array.isArray(rollRequest.modifiers) || rollRequest.modifiers.length !== 0) {
    return apiError(
      "unverified_roll_modifiers",
      "A rolagem precisa usar modificadores verificados pela ficha salva.",
    );
  }

  // --- gera a rolagem no servidor ---
  const generated = tryGenerateServerRoll(rollRequest, trustedModifiers);
  if (!generated.ok || !generated.roll) {
    return apiError("invalid_roll_details", "Os detalhes da rolagem são inválidos.");
  }
  const roll = generated.roll;

  const now = new Date().toISOString();
  // data_json da ficha pode vir como objeto (jsonb) — normaliza para string.
  const sheetJsonString = rollCharacter
    ? (typeof rollCharacter.data_json === "string"
      ? rollCharacter.data_json
      : JSON.stringify(rollCharacter.data_json))
    : null;

  let expectedDataJson: string | null = null;
  let newDataJson: string | null = null;
  let managedSheetId: string | null = null;
  let serverManagedHp: Record<string, unknown> | null = null;
  let contentTail = ""; // frase final (consequência do death save / resumo do hit dice)

  if (isDeathSave) {
    if (!rollCharacter || typeof roll.naturalRoll !== "number") {
      return apiError("invalid_death_save", "O personagem não pode realizar outro teste contra a morte neste momento.");
    }
    const app = tryApplyDeathSave(sheetJsonString!, roll.naturalRoll);
    if (!app) {
      return apiError("invalid_death_save", "O personagem não pode realizar outro teste contra a morte neste momento.");
    }
    managedSheetId = rollCharacter.id;
    expectedDataJson = sheetJsonString;
    newDataJson = app.dataJson;
    contentTail = `. ${app.consequence}`;
    serverManagedHp = {
      characterSheetId: rollCharacter.id,
      updatedAt: now,
      currentHp: app.currentHp,
      hitDice: null,
      deathSuccesses: app.successes,
      deathFailures: app.failures,
      deathState: app.state,
      recoveredHp: null,
    };
  } else if (isHitDice) {
    const conMod = roll.modifiers.reduce((sum, m) => sum + m.value, 0);
    if (!rollCharacter || roll.rolls.length !== 1) {
      return apiError("invalid_hit_dice", "Não há dado de vida disponível para esta rolagem.");
    }
    const app = tryApplyHitDice(sheetJsonString!, roll.rolls[0], conMod);
    if (!app) {
      return apiError("invalid_hit_dice", "Não há dado de vida disponível para esta rolagem.");
    }
    managedSheetId = rollCharacter.id;
    expectedDataJson = sheetJsonString;
    newDataJson = app.dataJson;
    contentTail = `. Recupera ${app.recoveredHp} PV; Dados de Vida disponíveis: ${app.remaining}.`;
    serverManagedHp = {
      characterSheetId: rollCharacter.id,
      updatedAt: now,
      currentHp: app.currentHp,
      hitDice: app.remaining,
      deathSuccesses: null,
      deathFailures: null,
      deathState: null,
      recoveredHp: app.recoveredHp,
    };
  }

  // --- conteúdo textual (mesmo formato do .NET; "−" = U+2212) ---
  const modifierText = roll.modifiers.length === 0
    ? ""
    : " " + roll.modifiers
      .map((m) => `${m.value < 0 ? "−" : "+"} ${Math.abs(m.value)}`)
      .join(" ");
  const content = `${roll.name}: ${roll.rolls.join(", ")}${modifierText} = ${roll.total}${contentTail}`;

  return await commitAndRespond();

  // ------------------------------------------------------------------
  async function commitAndRespond(): Promise<Response> {
    // Rate limit: no máx. 8 mensagens em 10s por usuário/campanha.
    const windowStart = new Date(Date.now() - 10_000).toISOString();
    const { count } = await admin
      .from("campaign_messages")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", campaignId)
      .eq("author_id", userId)
      .gte("created_at", windowStart);
    if ((count ?? 0) >= 8) {
      return apiError("chat_rate_limit", "Você está enviando mensagens rápido demais.", 429);
    }

    if (content.length < 1 || content.length > 2000) {
      return apiError("invalid_message", "A mensagem deve ter entre 1 e 2000 caracteres.");
    }

    const { data: msg, error: rpcError } = await admin.rpc("commit_roll_message", {
      p_campaign_id: campaignId,
      p_author_id: userId,
      p_content: content,
      p_message_type: "roll",
      p_roll_details: roll,
      p_character_sheet_id: managedSheetId,
      p_expected_data_json: expectedDataJson ? JSON.parse(expectedDataJson) : null,
      p_new_data_json: newDataJson ? JSON.parse(newDataJson) : null,
    });
    if (rpcError) {
      if (rpcError.message?.includes("character_state_changed")) {
        return apiError("character_state_changed", "A ficha mudou durante a rolagem. Confira os dados e tente novamente.", 409);
      }
      if (rpcError.message?.includes("forbidden")) {
        return apiError("forbidden", "Você não participa desta campanha.", 403);
      }
      return apiError("commit_failed", "Não foi possível gravar a rolagem.", 500);
    }

    const { data: author } = await admin
      .from("profiles")
      .select("display_name, username, avatar_url")
      .eq("id", userId)
      .maybeSingle();

    return jsonResponse({
      id: msg.id,
      campaignId,
      authorId: userId,
      authorName: author?.display_name ?? "",
      authorUsername: author?.username ?? "",
      avatarUrl: author?.avatar_url ?? null,
      content,
      rollDetails: roll,
      messageType: "roll",
      serverManagedHp,
      createdAt: msg.created_at,
    });
  }
});

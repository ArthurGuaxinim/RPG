// Edge Function: post-initiative
// Porta POST /api/campaigns/{id}/characters/initiative/{characterId}/roll (.NET).
// Rola 1d20 + modificador de Iniciativa (derivado da ficha, server-authoritative)
// e grava em data_json.initiativeTracker. Os outros jogadores veem via Realtime.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { apiError, corsHeaders, jsonResponse } from "../_shared/cors.ts";
import { tryGenerateServerRoll } from "../_shared/rollEngine.ts";
import { tryResolveModifiers } from "../_shared/rollModifierAuthority.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return apiError("method_not_allowed", "Use POST.", 405);

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return apiError("unauthorized", "Faltou o token de acesso.", 401);

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const { data: userData, error: userError } = await admin.auth.getUser(token);
  if (userError || !userData.user) return apiError("unauthorized", "Sessão inválida.", 401);
  const userId = userData.user.id;

  let body: { campaignId?: string; characterId?: string };
  try { body = await req.json(); } catch { return apiError("invalid_body", "Corpo JSON inválido."); }
  const { campaignId, characterId } = body;
  if (!campaignId || !characterId) return apiError("invalid_body", "campaignId e characterId são obrigatórios.");

  // associação ativa + papel
  const { data: membership } = await admin.from("campaign_members")
    .select("user_id").eq("campaign_id", campaignId).eq("user_id", userId).eq("status", "active").maybeSingle();
  const { data: campaign } = await admin.from("campaigns")
    .select("owner_id, status").eq("id", campaignId).maybeSingle();
  const isOwner = campaign?.owner_id === userId;
  if (!campaign || campaign.status !== "active" || (!membership && !isOwner)) {
    return apiError("forbidden", "Você não participa desta campanha.", 403);
  }

  const { data: character } = await admin.from("character_sheets")
    .select("id, name, portrait_url, data_json, owner_user_id")
    .eq("id", characterId).eq("campaign_id", campaignId).maybeSingle();
  if (!character) return apiError("character_not_found", "Personagem não encontrado.", 404);
  if (!isOwner && character.owner_user_id !== userId) {
    return apiError("forbidden", "Você não controla esta ficha.", 403);
  }

  // rolagem server-authoritative de Iniciativa
  const rollRequest = {
    name: character.name, rollType: "Iniciativa", diceExpression: "1d20",
    rolls: [], alternateRolls: [], modifiers: [], total: 0, mode: "normal",
    characterSheetId: character.id,
  };
  const resolved = tryResolveModifiers(rollRequest as any, character.data_json);
  if (!resolved.ok) return apiError("invalid_initiative_roll", "Não foi possível calcular a iniciativa desta ficha.");
  const generated = tryGenerateServerRoll(rollRequest as any, resolved.modifiers);
  if (!generated.ok || !generated.roll) {
    return apiError("invalid_initiative_roll", "Não foi possível calcular a iniciativa desta ficha.");
  }
  const roll = generated.roll;

  const now = new Date().toISOString();
  const tracker = {
    result: roll.total, rolledAt: now,
    rolls: roll.rolls,
    modifiers: roll.modifiers.map((m) => ({ label: m.label, value: m.value })),
  };
  const data = (character.data_json && typeof character.data_json === "object")
    ? { ...character.data_json as Record<string, unknown> } : {};
  data.initiativeTracker = tracker;

  const { error: updateError } = await admin.from("character_sheets")
    .update({ data_json: data, updated_at: now }).eq("id", character.id).eq("campaign_id", campaignId);
  if (updateError) return apiError("commit_failed", "Não foi possível salvar a iniciativa.", 500);

  return jsonResponse({
    characterId: character.id, name: character.name, portraitUrl: character.portrait_url ?? null,
    result: roll.total, rolledAt: now, rolls: roll.rolls,
    modifiers: tracker.modifiers,
  });
});

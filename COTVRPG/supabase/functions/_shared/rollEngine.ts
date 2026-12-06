// Porte de CampaignRollDetails.TryGenerateServerRoll / IsExpressionAllowed.
// Gera a rolagem NO SERVIDOR, ignorando os valores (rolls/total) mandados pelo
// cliente. Só confia nos `trustedModifiers` derivados da ficha.
import type { RollDetails, RollModifier } from "./types.ts";
import { rollDie } from "./rng.ts";

const VALID_MODES = ["normal", "advantage", "disadvantage"];

function isExpressionAllowed(
  rollType: string,
  count: number,
  sides: number,
  mode: string,
): boolean {
  switch (rollType) {
    case "Atributo":
    case "Perícia":
    case "Salvaguarda":
    case "Iniciativa":
    case "Ataque":
      return count === 1 && sides === 20;
    case "Teste Contra a Morte":
      return count === 1 && sides === 20 && mode === "normal";
    case "Dados de Vida":
      return mode === "normal" && count === 1 &&
        [4, 6, 8, 10, 12].includes(sides);
    default:
      return true;
  }
}

export interface GenerateResult {
  ok: boolean;
  roll?: RollDetails;
}

// `request` são os detalhes vindos do cliente; `trustedModifiers` são os
// modificadores verificados pela ficha (ver rollModifierAuthority.ts).
export function tryGenerateServerRoll(
  request: RollDetails,
  trustedModifiers: RollModifier[],
): GenerateResult {
  const name = request.name ?? "";
  const rollType = request.rollType ?? "";
  const mode = request.mode ?? "";

  if (
    !name.trim() || name.length > 160 ||
    !rollType.trim() || rollType.length > 40 ||
    !mode.trim() || !VALID_MODES.includes(mode) ||
    !Array.isArray(request.modifiers) || request.modifiers.length > 8 ||
    !Array.isArray(trustedModifiers) || trustedModifiers.length > 8 ||
    trustedModifiers.some((m) =>
      !m || !m.label?.trim() || m.label.length > 80 ||
      m.value < -1000 || m.value > 1000
    )
  ) {
    return { ok: false };
  }

  const match = /^(\d{1,3})d(\d{1,6})$/i.exec(request.diceExpression ?? "");
  if (!match) return { ok: false };
  const count = parseInt(match[1], 10);
  const sides = parseInt(match[2], 10);
  if (count < 1 || count > 100 || sides < 2 || sides > 100_000) {
    return { ok: false };
  }

  if (!isExpressionAllowed(rollType, count, sides, mode)) return { ok: false };

  const useD20Mode = sides === 20 && mode !== "normal";
  if (useD20Mode && count > 2) return { ok: false };

  const rolledCount = useD20Mode ? 2 : count;
  const rolled: number[] = [];
  for (let i = 0; i < rolledCount; i++) rolled.push(rollDie(sides));

  let selectedRolls: number[];
  let discardedRolls: number[];
  if (useD20Mode) {
    const target = mode === "advantage"
      ? Math.max(...rolled)
      : Math.min(...rolled);
    const selectedIndex = rolled.indexOf(target);
    selectedRolls = [rolled[selectedIndex]];
    discardedRolls = rolled.filter((_, i) => i !== selectedIndex);
  } else {
    selectedRolls = rolled;
    discardedRolls = [];
  }

  const modifiers = trustedModifiers.map((m) => ({ ...m }));
  const modifierTotal = modifiers.reduce((sum, m) => sum + m.value, 0);
  const total = selectedRolls.reduce((sum, v) => sum + v, 0) + modifierTotal;
  const naturalRoll = sides === 20 && selectedRolls.length === 1
    ? selectedRolls[0]
    : null;
  const expression = `${rolledCount}d${sides}`;
  const modifierSuffix = modifierTotal === 0
    ? ""
    : modifierTotal > 0
    ? `+${modifierTotal}`
    : `${modifierTotal}`;

  // A ordem posicional espelha o construtor do record C#:
  // AlternateRolls e DiscardedRolls recebem ambos `discardedRolls`.
  const roll: RollDetails = {
    name: name.trim(),
    rollType: rollType.trim(),
    diceExpression: expression,
    rolls: selectedRolls,
    alternateRolls: discardedRolls,
    modifiers,
    total,
    mode: useD20Mode ? mode : "normal",
    discardedRolls,
    formula: `${expression}${modifierSuffix}`,
    naturalRoll,
    natural1: naturalRoll === 1,
    natural20: naturalRoll === 20,
    attribute: request.attribute ?? null,
    proficiencyBonus: request.proficiencyBonus ?? null,
    characterSheetId: request.characterSheetId ?? null,
  };
  return { ok: true, roll };
}

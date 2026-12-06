// Porte de RollModifierAuthority.TryResolve (+ helpers).
// Deriva os modificadores CONFIÁVEIS a partir do data_json da ficha e verifica
// que os modificadores enviados pelo cliente batem exatamente (MatchModifiers).
import type { RollDetails, RollModifier } from "./types.ts";
import { clamp, isObject } from "./sheetJson.ts";

const ATTRIBUTE_KEYS = [
  "strength",
  "dexterity",
  "constitution",
  "intelligence",
  "wisdom",
  "charisma",
];

// ----- acesso tipado ao JSON (espelha os helpers JsonElement do .NET) -----

function objProp(v: unknown, name: string): Record<string, unknown> | null {
  if (isObject(v) && isObject(v[name])) return v[name] as Record<string, unknown>;
  return null;
}

function arrayProp(v: unknown, name: string): unknown[] | null {
  if (isObject(v) && Array.isArray(v[name])) return v[name] as unknown[];
  return null;
}

function getString(v: unknown, name: string): string | null {
  if (isObject(v) && typeof v[name] === "string") return v[name] as string;
  return null;
}

function getBoolean(v: unknown, name: string): boolean {
  return isObject(v) && v[name] === true;
}

// GetNumber(value, name, int? fallback): inteiro, string numérica, ou fallback.
function getNumber(
  v: unknown,
  name: string,
  fallback: number | null,
): number | null {
  if (!isObject(v) || !(name in v)) return fallback;
  const p = v[name];
  if (typeof p === "number") return Number.isInteger(p) ? p : fallback;
  if (typeof p === "string") {
    const t = p.trim();
    if (/^[+-]?\d+$/.test(t)) return parseInt(t, 10);
  }
  return fallback;
}

// GetNumber(value, objectName, propertyName, int? fallback): aninhado.
function getNumberNested(
  v: unknown,
  objectName: string,
  propertyName: string,
  fallback: number | null,
): number | null {
  const nested = objProp(v, objectName);
  return nested ? getNumber(nested, propertyName, fallback) : fallback;
}

function getOverride(data: unknown, key: string): number | null {
  const overrides = objProp(data, "overrides");
  const value = objProp(overrides, key);
  return value ? getNumber(value, "value", null) : null;
}

function hasLegacyOverride(data: unknown, key: string): boolean {
  if (!isObject(data) || !(key in data)) return false;
  const value = data[key];
  if (typeof value === "string") return value.trim().length > 0;
  if (typeof value === "number") return Number.isInteger(value) && value !== 0;
  return false;
}

function tryGetAttributeModifier(
  data: unknown,
  key: string,
): number | null {
  const attributes = objProp(data, "attributes");
  const attribute = objProp(attributes, key);
  if (!attribute) return null;
  const baseValue = getNumber(attribute, "value", 10) ?? 10;
  const permanent = getNumber(attribute, "permanentBonus", 0) ?? 0;
  const temporary = getNumber(attribute, "temporaryBonus", 0) ?? 0;
  const effective = getOverride(data, `attribute.${key}`) ??
    baseValue + permanent + temporary;
  return Math.floor((clamp(effective, 1, 30) - 10) / 2);
}

function getProficiency(data: unknown): number {
  const header = objProp(data, "header");
  const level = header ? (getNumber(header, "level", 1) ?? 1) : 1;
  const computed = 2 + Math.floor((clamp(level, 1, 20) - 1) / 4);
  let overrideValue = getOverride(data, "proficiencyBonus");
  if (overrideValue === null && hasLegacyOverride(data, "proficiencyBonus")) {
    overrideValue = getNumber(data, "proficiencyBonus", null);
  }
  return overrideValue === null ? computed : overrideValue;
}

function tryAttributeKey(value: string | null | undefined): string {
  const lowered = (value ?? "").trim().toLowerCase();
  if (ATTRIBUTE_KEYS.includes(lowered)) return lowered;
  switch (lowered) {
    case "força":
      return "strength";
    case "destreza":
      return "dexterity";
    case "constituição":
      return "constitution";
    case "inteligência":
      return "intelligence";
    case "sabedoria":
      return "wisdom";
    case "carisma":
      return "charisma";
    default:
      return "";
  }
}

function defaultSkillAttribute(name: string): string {
  switch (name) {
    case "Acrobacia":
    case "Furtividade":
    case "Prestidigitação":
      return "dexterity";
    case "Arcanismo":
    case "História":
    case "Investigação":
    case "Natureza":
    case "Religião":
      return "intelligence";
    case "Atletismo":
      return "strength";
    case "Atuação":
    case "Enganação":
    case "Intimidação":
    case "Persuasão":
      return "charisma";
    case "Intuição":
    case "Lidar com animais":
    case "Medicina":
    case "Percepção":
    case "Sobrevivência":
      return "wisdom";
    default:
      return "";
  }
}

function singleIfNonZero(label: string, value: number): RollModifier[] {
  return value === 0 ? [] : [{ label, value }];
}

function appendIfNonZero(
  source: RollModifier[],
  label: string,
  value: number,
): RollModifier[] {
  return value === 0 ? source : [...source, { label, value }];
}

function matchModifiers(
  supplied: RollModifier[],
  trusted: RollModifier[],
): boolean {
  if (supplied.length !== trusted.length) return false;
  const sort = (a: RollModifier, b: RollModifier) =>
    a.label < b.label ? -1 : a.label > b.label ? 1 : a.value - b.value;
  const s = [...supplied].sort(sort);
  const t = [...trusted].sort(sort);
  return s.every((m, i) => m.label === t[i].label && m.value === t[i].value);
}

function eqCI(a: string | null, b: string): boolean {
  return a !== null && a.toLowerCase() === b.toLowerCase();
}

function removePrefix(value: string, prefix: string): string {
  if (!prefix || !value.toLowerCase().startsWith(prefix.toLowerCase())) {
    return value;
  }
  return value.slice(prefix.length).trim();
}

// ----- fórmulas (dano / magia / recurso) -----

function tryResolveFormula(
  request: RollDetails,
  formula: string | null,
): { ok: boolean; modifiers: RollModifier[] } {
  if (!formula || !formula.trim()) {
    return { ok: request.modifiers.length === 0, modifiers: [] };
  }
  const match = /^(\d*)d(\d+)(?:\s*([+-])\s*(\d+))?$/i.exec(formula.trim());
  if (!match) return { ok: false, modifiers: [] };
  const countText = match[1];
  const count = countText.length > 0 ? parseInt(countText, 10) : 1;
  const sides = parseInt(match[2], 10);
  if (!Number.isFinite(count) || !Number.isFinite(sides)) {
    return { ok: false, modifiers: [] };
  }

  const expectedExpression = `${count}d${sides}`;
  const advantageExpression =
    count === 1 && sides === 20 &&
      (request.mode === "advantage" || request.mode === "disadvantage")
      ? "2d20"
      : expectedExpression;
  if (
    (request.diceExpression ?? "").toLowerCase() !==
      advantageExpression.toLowerCase()
  ) {
    return { ok: false, modifiers: [] };
  }

  let modifiers: RollModifier[] = [];
  if (match[4] !== undefined) {
    let bonus = parseInt(match[4], 10);
    if (match[3] === "-") bonus = -bonus;
    modifiers = singleIfNonZero("Modificador da fórmula", bonus);
  }
  return { ok: matchModifiers(request.modifiers, modifiers), modifiers };
}

function tryFindAttack(data: unknown, name: string): Record<string, unknown> | null {
  const prefix = name.toLowerCase().startsWith("dano:") ? "Dano: " : "Ataque: ";
  const attackName = removePrefix(name, prefix);
  const attacks = arrayProp(data, "attacks");
  if (!attackName.trim() || !attacks) return null;
  const matches = attacks
    .filter((item) => eqCI(getString(item, "name"), attackName))
    .slice(0, 2);
  return matches.length === 1 ? (matches[0] as Record<string, unknown>) : null;
}

function tryResolveHitDice(data: unknown, expression: string): boolean {
  const hp = objProp(data, "hp");
  if (!hp) return false;
  const match = /^(\d{1,2})d(\d{1,2})$/i.exec(expression);
  if (!match) return false;
  const count = parseInt(match[1], 10);
  const sides = parseInt(match[2], 10);
  const hitDiceType = getString(hp, "hitDiceType") ?? "d8";
  const hdMatch = /^d(4|6|8|10|12)$/i.exec(hitDiceType);
  const available = getNumber(hp, "hitDice", 0) ?? 0;
  return !!hdMatch &&
    sides === parseInt(hdMatch[1], 10) &&
    count === 1 &&
    clamp(available, 0, 20) >= 1;
}

function tryFindNamedFormula(
  data: unknown,
  collectionName: string,
  requestName: string,
  formulaProperty: string,
  request: RollDetails,
): { ok: boolean; modifiers: RollModifier[] } {
  const name = removePrefix(
    requestName,
    collectionName === "resources" ? "Recurso: " : "",
  );
  const items = arrayProp(data, collectionName);
  if (!name.trim() || !items) return { ok: false, modifiers: [] };
  for (const item of items) {
    if (eqCI(getString(item, "name"), name)) {
      return tryResolveFormula(request, getString(item, formulaProperty));
    }
  }
  return { ok: false, modifiers: [] };
}

function tryFindSpellFormula(
  data: unknown,
  request: RollDetails,
): { ok: boolean; modifiers: RollModifier[] } {
  const spells = objProp(data, "spells");
  if (!spells) return { ok: false, modifiers: [] };
  const spellName = removePrefix(request.name, "Magia: ");
  const formulas: (string | null)[] = [];

  const cantrips = arrayProp(spells, "cantrips");
  if (cantrips) {
    for (const spell of cantrips) {
      if (eqCI(getString(spell, "name"), spellName)) {
        formulas.push(getString(spell, "roll"));
      }
    }
  }
  const levels = arrayProp(spells, "levels");
  if (levels) {
    for (const level of levels) {
      const levelSpells = arrayProp(level, "spells");
      if (!levelSpells) continue;
      for (const spell of levelSpells) {
        if (eqCI(getString(spell, "name"), spellName)) {
          formulas.push(getString(spell, "damageDice") ?? getString(spell, "roll"));
        }
      }
    }
  }
  for (const formula of formulas) {
    const result = tryResolveFormula(request, formula);
    if (result.ok) return result;
  }
  return { ok: false, modifiers: [] };
}

// ----- ponto de entrada -----

export interface ResolveResult {
  ok: boolean;
  modifiers: RollModifier[];
}

export function tryResolveModifiers(
  request: RollDetails,
  sheetData: unknown,
): ResolveResult {
  if (!Array.isArray(request.modifiers) || !isObject(sheetData)) {
    return { ok: false, modifiers: [] };
  }

  const matched = (modifiers: RollModifier[]): ResolveResult => ({
    ok: matchModifiers(request.modifiers, modifiers),
    modifiers,
  });

  switch (request.rollType) {
    case "Atributo": {
      const key = tryAttributeKey(request.attribute);
      if (!key) return { ok: false, modifiers: [] };
      const mod = tryGetAttributeModifier(sheetData, key);
      if (mod === null) return { ok: false, modifiers: [] };
      return matched(singleIfNonZero(`Modificador de ${request.name}`, mod));
    }

    case "Salvaguarda": {
      const key = tryAttributeKey(request.attribute);
      if (!key) return { ok: false, modifiers: [] };
      const mod = tryGetAttributeModifier(sheetData, key);
      if (mod === null) return { ok: false, modifiers: [] };
      let modifiers: RollModifier[] = [{ label: `Atributo ${key}`, value: mod }];
      const savingThrows = objProp(sheetData, "savingThrows");
      const savingThrow = objProp(savingThrows, key);
      if (savingThrow) {
        if (getBoolean(savingThrow, "proficient")) {
          modifiers = appendIfNonZero(
            modifiers,
            "Proficiência",
            getProficiency(sheetData),
          );
        }
        modifiers = appendIfNonZero(
          modifiers,
          "Bônus adicional",
          getNumber(savingThrow, "bonus", 0) ?? 0,
        );
      }
      return matched(modifiers);
    }

    case "Perícia": {
      const skills = objProp(sheetData, "skills");
      const skill = objProp(skills, request.name);
      if (!skill) return { ok: false, modifiers: [] };
      let skillAttribute = getString(skill, "attribute");
      if (!skillAttribute || !skillAttribute.trim()) {
        skillAttribute = defaultSkillAttribute(request.name);
      }
      const key = tryAttributeKey(skillAttribute);
      if (!key) return { ok: false, modifiers: [] };
      const mod = tryGetAttributeModifier(sheetData, key);
      if (mod === null) return { ok: false, modifiers: [] };
      let modifiers: RollModifier[] = [{ label: `Atributo ${key}`, value: mod }];
      const expertise = getBoolean(skill, "expertise");
      if (expertise || getBoolean(skill, "proficient")) {
        const prof = getProficiency(sheetData);
        modifiers = appendIfNonZero(
          modifiers,
          expertise ? "Expertise" : "Proficiência",
          prof * (expertise ? 2 : 1),
        );
      }
      const skillOverride = getNumberNested(skill, "override", "value", null);
      modifiers = appendIfNonZero(
        modifiers,
        "Bônus adicional",
        skillOverride ?? (getNumber(skill, "bonus", 0) ?? 0),
      );
      return matched(modifiers);
    }

    case "Iniciativa": {
      const dexMod = tryGetAttributeModifier(sheetData, "dexterity");
      if (dexMod === null) return { ok: false, modifiers: [] };
      const override = getOverride(sheetData, "initiative");
      const initiative = override ??
        (hasLegacyOverride(sheetData, "initiative")
          ? (getNumber(sheetData, "initiative", dexMod) ?? dexMod)
          : dexMod);
      return matched(singleIfNonZero("Bônus de iniciativa", initiative));
    }

    case "Dados de Vida": {
      if (!tryResolveHitDice(sheetData, request.diceExpression)) {
        return { ok: false, modifiers: [] };
      }
      const conMod = tryGetAttributeModifier(sheetData, "constitution");
      if (conMod === null) return { ok: false, modifiers: [] };
      return matched(singleIfNonZero("Modificador de Constituição", conMod));
    }

    case "Teste Contra a Morte":
      return { ok: request.modifiers.length === 0, modifiers: [] };

    case "Ataque": {
      const attack = tryFindAttack(sheetData, request.name);
      if (!attack) return { ok: false, modifiers: [] };
      const attackBonus = getNumber(attack, "attackBonus", 0) ?? 0;
      return matched(singleIfNonZero("Bônus de ataque", attackBonus));
    }

    case "Dano": {
      const attack = tryFindAttack(sheetData, request.name);
      if (!attack) return { ok: false, modifiers: [] };
      return tryResolveFormula(request, getString(attack, "damage"));
    }

    case "Recurso":
      return tryFindNamedFormula(sheetData, "resources", request.name, "roll", request);

    case "Magia":
      return tryFindSpellFormula(sheetData, request);

    default:
      return { ok: request.modifiers.length === 0, modifiers: [] };
  }
}

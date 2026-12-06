import { calculateAttributeModifier, calculateProficiencyBonus, asModifier, resolveOverride } from './dndRules'
import type { AttributeKey, DerivedValue, Modifier, OverrideValue } from './types'

export type CharacterCalculationData = {
  header?: { level?: string | number }
  proficiencyBonus?: string | number
  jackOfAllTrades?: boolean
  overrides?: Record<string, OverrideValue | null>
  attributes?: Record<string, { value?: string | number; permanentBonus?: number; temporaryBonus?: number; override?: boolean }>
  skills?: Record<string, { proficient?: boolean; expertise?: boolean; attribute?: AttributeKey; bonus?: string | number; override?: OverrideValue | null }>
  savingThrows?: Record<string, { proficient?: boolean; bonus?: string | number; override?: OverrideValue | null }>
}

export function getCharacterLevel(data: CharacterCalculationData): number {
  const level = Number(data.header?.level)
  return Number.isFinite(level) && level > 0 ? Math.min(20, Math.floor(level)) : 1
}

export function calculateEffectiveAttribute(data: CharacterCalculationData, key: AttributeKey): DerivedValue {
  const attribute = data.attributes?.[key] || {}
  const baseValue = Number(attribute.value)
  const safeBase = Number.isFinite(baseValue) ? Math.max(1, Math.min(30, Math.floor(baseValue))) : 10
  const permanent = Number(attribute.permanentBonus || 0)
  const temporary = Number(attribute.temporaryBonus || 0)
  const modifiers: Modifier[] = []
  if (permanent) modifiers.push(asModifier('Aumento permanente', permanent, 'permanent'))
  if (temporary) modifiers.push(asModifier('Bônus temporário', temporary, 'temporary'))
  const computedValue = Math.max(1, Math.min(30, safeBase + permanent + temporary))
  const override = data.overrides?.[`attribute.${key}`] || null
  const resolved = resolveOverride(computedValue, override)
  return {
    baseValue: safeBase,
    computedValue,
    override: resolved.override,
    effectiveValue: resolved.effectiveValue,
    modifiers,
    breakdown: [`Valor base ${safeBase}`, ...modifiers.map(modifier => `${modifier.label} ${modifier.value >= 0 ? '+' : ''}${modifier.value}`)],
  }
}

export function calculateProficiency(data: CharacterCalculationData): DerivedValue {
  const level = getCharacterLevel(data)
  const computed = calculateProficiencyBonus(level)
  const legacyOverride = Number(data.proficiencyBonus)
  const override = data.overrides?.proficiencyBonus ||
    (String(data.proficiencyBonus || '').trim() !== '' && Number.isFinite(legacyOverride) ? { value: legacyOverride, source: 'manual' as const } : null)
  const resolved = resolveOverride(computed, override)
  return {
    baseValue: computed,
    computedValue: computed,
    override: resolved.override,
    effectiveValue: resolved.effectiveValue,
    modifiers: [asModifier('Bônus de proficiência', resolved.effectiveValue, `level ${level}`)],
    breakdown: [`Nível ${level}`, `PB padrão +${computed}`],
  }
}

// "Pau para toda obra" (Jack of all trades): metade do bônus de proficiência
// (arredondado para baixo) em testes de habilidade SEM proficiência.
export function jackOfAllTradesBonus(data: CharacterCalculationData): number {
  if (!data.jackOfAllTrades) return 0
  return Math.floor(calculateProficiency(data).effectiveValue / 2)
}

export function calculateSkill(
  data: CharacterCalculationData,
  name: string,
  defaultAttribute: AttributeKey,
): DerivedValue {
  const skill = data.skills?.[name] || {}
  const attributeKey = skill.attribute || defaultAttribute
  const attribute = calculateEffectiveAttribute(data, attributeKey)
  const attributeModifier = calculateAttributeModifier(attribute.effectiveValue)
  const proficiency = calculateProficiency(data).effectiveValue
  const state: 'none' | 'proficient' | 'expertise' =
    skill.expertise ? 'expertise' : skill.proficient ? 'proficient' : 'none'
  const proficiencyMultiplier = state === 'expertise' ? 2 : state === 'proficient' ? 1 : 0
  const jackBonus = state === 'none' ? jackOfAllTradesBonus(data) : 0
  const proficiencyContribution = proficiency * proficiencyMultiplier + jackBonus
  const legacyBonus = Number(skill.bonus || 0)
  const additionalBonus = Number.isFinite(legacyBonus) ? legacyBonus : 0
  const effectiveAdditional = skill.override ? Number(skill.override.value) : additionalBonus
  const modifiers: Modifier[] = [
    asModifier(`Atributo ${attributeKey}`, attributeModifier, 'attribute'),
  ]
  if (proficiencyMultiplier) {
    modifiers.push(asModifier(state === 'expertise' ? 'Expertise' : 'Proficiência', proficiency * proficiencyMultiplier, 'proficiency'))
  }
  if (jackBonus) {
    modifiers.push(asModifier('Pau para toda obra', jackBonus, 'proficiency'))
  }
  if (effectiveAdditional) {
    modifiers.push(asModifier('Bônus adicional', effectiveAdditional, 'custom'))
  }
  const computed = attributeModifier + proficiencyContribution
  const override = skill.override || null
  const effective = override ? override.value : computed + (skill.override ? 0 : effectiveAdditional)
  return {
    baseValue: computed,
    computedValue: computed,
    override,
    effectiveValue: effective,
    modifiers,
    breakdown: [
      `${attributeKey} ${attributeModifier >= 0 ? '+' : ''}${attributeModifier}`,
      state === 'expertise' ? `Expertise 2 × PB (+${proficiency * proficiencyMultiplier})` :
        state === 'proficient' ? `Proficiência (+${proficiency * proficiencyMultiplier})` : 'Sem proficiência',
      ...(jackBonus ? [`Pau para toda obra (+${jackBonus})`] : []),
      ...(effectiveAdditional ? [`Bônus adicional ${effectiveAdditional >= 0 ? '+' : ''}${effectiveAdditional}`] : []),
    ],
  }
}

export function calculateSavingThrow(
  data: CharacterCalculationData,
  key: AttributeKey,
): DerivedValue {
  const save = data.savingThrows?.[key] || {}
  const attributeModifier = calculateAttributeModifier(calculateEffectiveAttribute(data, key).effectiveValue)
  const proficiency = calculateProficiency(data).effectiveValue
  const proficiencyContribution = save.proficient ? proficiency : 0
  const legacyBonus = Number(save.bonus || 0)
  const additionalBonus = Number.isFinite(legacyBonus) ? legacyBonus : 0
  const modifiers: Modifier[] = [asModifier(`Atributo ${key}`, attributeModifier, 'attribute')]
  if (proficiencyContribution) modifiers.push(asModifier('Proficiência', proficiencyContribution, 'proficiency'))
  if (additionalBonus) modifiers.push(asModifier('Bônus adicional', additionalBonus, 'custom'))
  const computed = attributeModifier + proficiencyContribution
  const override = save.override || null
  const effective = override ? override.value : computed + additionalBonus
  return {
    baseValue: computed,
    computedValue: computed,
    override,
    effectiveValue: effective,
    modifiers,
    breakdown: [
      `${key} ${attributeModifier >= 0 ? '+' : ''}${attributeModifier}`,
      save.proficient ? `Proficiência (+${proficiencyContribution})` : 'Sem proficiência',
      ...(additionalBonus ? [`Bônus adicional ${additionalBonus >= 0 ? '+' : ''}${additionalBonus}`] : []),
    ],
  }
}

export function calculateInitiative(data: CharacterCalculationData & { initiative?: string | number }): DerivedValue {
  const dexterityModifier = calculateAttributeModifier(calculateEffectiveAttribute(data, 'dexterity').effectiveValue)
  const jackBonus = jackOfAllTradesBonus(data)
  const legacyInitiative = Number(data.initiative)
  const override = data.overrides?.initiative ||
    (String(data.initiative || '').trim() !== '' && Number.isFinite(legacyInitiative)
      ? { value: legacyInitiative, source: 'manual' as const }
      : null)
  const computed = dexterityModifier + jackBonus
  const modifiers: Modifier[] = [asModifier('Modificador de Destreza', dexterityModifier, 'dexterity')]
  if (jackBonus) modifiers.push(asModifier('Pau para toda obra', jackBonus, 'proficiency'))
  return {
    baseValue: dexterityModifier,
    computedValue: computed,
    override,
    effectiveValue: override ? override.value : computed,
    modifiers,
    breakdown: [
      `Destreza ${dexterityModifier >= 0 ? '+' : ''}${dexterityModifier}`,
      ...(jackBonus ? [`Pau para toda obra (+${jackBonus})`] : []),
    ],
  }
}

// Percepção passiva = 10 + bônus de Percepção (inclui proficiência/expertise/
// pau para toda obra). Aceita override manual via overrides.passivePerception
// ou o campo legado `passivePerception`.
export function calculatePassivePerception(
  data: CharacterCalculationData & { passivePerception?: string | number },
): DerivedValue {
  const perception = calculateSkill(data, 'Percepção', 'wisdom')
  const computed = 10 + perception.effectiveValue
  const legacy = Number(data.passivePerception)
  const override = data.overrides?.passivePerception ||
    (String(data.passivePerception ?? '').trim() !== '' && Number.isFinite(legacy)
      ? { value: legacy, source: 'manual' as const }
      : null)
  return {
    baseValue: computed,
    computedValue: computed,
    override,
    effectiveValue: override ? override.value : computed,
    modifiers: [asModifier('Base', 10, 'base'), ...perception.modifiers],
    breakdown: [`Base 10`, `Percepção ${perception.effectiveValue >= 0 ? '+' : ''}${perception.effectiveValue}`],
  }
}

import { calculateAttributeModifier, calculateProficiencyBonus, asModifier, resolveOverride } from './dndRules'
import type { AttributeKey, DerivedValue, Modifier, OverrideValue } from './types'

export type CharacterCalculationData = {
  header?: { level?: string | number }
  proficiencyBonus?: string | number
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
  const proficiencyContribution = proficiency * proficiencyMultiplier
  const legacyBonus = Number(skill.bonus || 0)
  const additionalBonus = Number.isFinite(legacyBonus) ? legacyBonus : 0
  const effectiveAdditional = skill.override ? Number(skill.override.value) : additionalBonus
  const modifiers: Modifier[] = [
    asModifier(`Atributo ${attributeKey}`, attributeModifier, 'attribute'),
  ]
  if (proficiencyContribution) {
    modifiers.push(asModifier(state === 'expertise' ? 'Expertise' : 'Proficiência', proficiencyContribution, 'proficiency'))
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
      state === 'expertise' ? `Expertise 2 × PB (+${proficiencyContribution})` :
        state === 'proficient' ? `Proficiência (+${proficiencyContribution})` : 'Sem proficiência',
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
  const legacyInitiative = Number(data.initiative)
  const override = data.overrides?.initiative ||
    (String(data.initiative || '').trim() !== '' && Number.isFinite(legacyInitiative)
      ? { value: legacyInitiative, source: 'manual' as const }
      : null)
  const computed = dexterityModifier
  return {
    baseValue: dexterityModifier,
    computedValue: computed,
    override,
    effectiveValue: override ? override.value : computed,
    modifiers: [asModifier('Modificador de Destreza', dexterityModifier, 'dexterity')],
    breakdown: [`Destreza ${dexterityModifier >= 0 ? '+' : ''}${dexterityModifier}`],
  }
}

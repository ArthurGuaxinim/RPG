import type { AttributeKey, Modifier, OverrideValue } from './types'

export const ATTRIBUTE_KEYS: AttributeKey[] =
  ['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma']

export const ATTRIBUTE_LABELS: Record<AttributeKey, string> = {
  strength: 'Força',
  dexterity: 'Destreza',
  constitution: 'Constituição',
  intelligence: 'Inteligência',
  wisdom: 'Sabedoria',
  charisma: 'Carisma',
}

export function calculateAttributeModifier(score: number): number {
  if (!Number.isFinite(score)) return 0
  const safeScore = Math.max(1, Math.min(30, Math.floor(score)))
  return Math.floor((safeScore - 10) / 2)
}

export function calculateProficiencyBonus(level: number): number {
  if (!Number.isFinite(level)) return 2
  const safeLevel = Math.max(1, Math.min(20, Math.floor(level)))
  return 2 + Math.floor((safeLevel - 1) / 4)
}

export function asModifier(label: string, value: number, source: string): Modifier {
  return { label, value, source, classification: 'BASE_2014' }
}

export function resolveOverride(
  computedValue: number,
  override: OverrideValue | null,
): { effectiveValue: number; override: OverrideValue | null } {
  return {
    effectiveValue: override ? override.value : computedValue,
    override,
  }
}

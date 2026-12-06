export type AttributeKey = 'strength' | 'dexterity' | 'constitution' | 'intelligence' | 'wisdom' | 'charisma'

export type RuleClassification = 'BASE_2014' | 'OPTIONAL_2014' | 'CUSTOM'

export type Modifier = {
  label: string
  value: number
  source?: string
  classification?: RuleClassification
}

export type OverrideValue = {
  value: number
  reason?: string
  source?: 'manual' | 'gm' | 'item' | 'campaign' | 'custom'
}

export type DerivedValue = {
  baseValue: number
  computedValue: number
  override: OverrideValue | null
  effectiveValue: number
  modifiers: Modifier[]
  breakdown: string[]
}

export type DiceRollMode = 'normal' | 'advantage' | 'disadvantage'

export type DiceRollRequest = {
  count: number
  sides: number
  modifiers?: Modifier[]
  mode?: DiceRollMode
  fixedBonus?: number
  advantageSources?: number
  disadvantageSources?: number
}

export type DiceRollResult = {
  expression: string
  formula: string
  rolls: number[]
  selectedRolls: number[]
  discardedRolls: number[]
  naturalRoll: number | null
  natural1: boolean
  natural20: boolean
  modifiers: Modifier[]
  modifierTotal: number
  total: number
  mode: DiceRollMode
}

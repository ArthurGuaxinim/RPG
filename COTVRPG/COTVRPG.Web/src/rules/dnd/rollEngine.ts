import type { DiceRollRequest, DiceRollResult, Modifier } from './types'

export type RandomSource = () => number

function rollDie(sides: number, random: RandomSource): number {
  if (!Number.isInteger(sides) || sides < 2 || sides > 100000) {
    throw new Error(`Número de faces inválido: ${sides}`)
  }
  return 1 + Math.floor(random() * sides)
}

export function resolveDiceMode(mode: 'normal' | 'advantage' | 'disadvantage', count: number): 'normal' | 'advantage' | 'disadvantage' {
  if (count !== 1) return 'normal'
  return mode
}

export function rollDice(request: DiceRollRequest, random: RandomSource = Math.random): DiceRollResult {
  if (!Number.isInteger(request.count) || request.count < 1 || request.count > 100) {
    throw new Error(`Quantidade de dados inválida: ${request.count}`)
  }

  const advantageCount = Math.max(0, request.advantageSources || (request.mode === 'advantage' ? 1 : 0))
  const disadvantageCount = Math.max(0, request.disadvantageSources || (request.mode === 'disadvantage' ? 1 : 0))
  const mode: 'normal' | 'advantage' | 'disadvantage' =
    request.count !== 1 ? 'normal' :
    advantageCount > 0 && disadvantageCount > 0 ? 'normal' :
    advantageCount > 0 ? 'advantage' :
    disadvantageCount > 0 ? 'disadvantage' :
    'normal'
  const mustRollAdvantage = mode !== 'normal' && request.sides === 20 && request.count === 1
  const count = mustRollAdvantage ? 2 : request.count
  const rolls = Array.from({ length: count }, () => rollDie(request.sides, random))

  let selectedRolls = [...rolls]
  let discardedRolls: number[] = []
  if (mustRollAdvantage) {
    const selectedIndex = mode === 'advantage'
      ? rolls.indexOf(Math.max(...rolls))
      : rolls.indexOf(Math.min(...rolls))
    selectedRolls = [rolls[selectedIndex]]
    discardedRolls = rolls.filter((_, index) => index !== selectedIndex)
  }

  const modifiers: Modifier[] = [
    ...(request.modifiers || []).filter(modifier => Number.isFinite(modifier.value)),
  ]
  const fixedBonus = Number.isFinite(request.fixedBonus) ? Number(request.fixedBonus) : 0
  if (fixedBonus !== 0) {
    modifiers.push({ label: 'Bônus fixo', value: fixedBonus, source: 'custom', classification: 'CUSTOM' })
  }

  const modifierTotal = modifiers.reduce((sum, modifier) => sum + modifier.value, 0)
  const diceTotal = selectedRolls.reduce((sum, value) => sum + value, 0)
  const naturalRoll = request.count === 1 && request.sides === 20 ? selectedRolls[0] : null
  const expression = `${mustRollAdvantage ? 2 : request.count}d${request.sides}`
  const formula = `${expression}${modifierTotal >= 0 ? '+' : ''}${modifierTotal || ''}`

  return {
    expression,
    formula: formula.endsWith('+') ? expression : formula,
    rolls,
    selectedRolls,
    discardedRolls,
    naturalRoll,
    natural1: naturalRoll === 1,
    natural20: naturalRoll === 20,
    modifiers,
    modifierTotal,
    total: diceTotal + modifierTotal,
    mode,
  }
}

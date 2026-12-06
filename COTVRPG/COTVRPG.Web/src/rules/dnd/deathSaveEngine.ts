import { rollDice } from './rollEngine'
import type { DiceRollResult } from './types'

export type DeathSaveState = {
  successes: number
  failures: number
  state: 'active' | 'stabilized' | 'dead'
  recoveredHp?: number
}

export function applyDeathSaveResult(
  state: DeathSaveState,
  natural: number,
): { next: DeathSaveState; consequence: string } {
  if (!Number.isInteger(natural) || natural < 1 || natural > 20) {
    throw new RangeError('O resultado do teste contra a morte deve estar entre 1 e 20.')
  }

  if (natural === 20) {
    return {
      next: { successes: 0, failures: 0, state: 'active', recoveredHp: 1 },
      consequence: 'Natural 20: recupera 1 PV e limpa os marcadores.',
    }
  }
  if (natural === 1) {
    const failures = Math.min(3, state.failures + 2)
    return {
      next: failures >= 3
        ? { successes: state.successes, failures: 3, state: 'dead' }
        : { successes: state.successes, failures, state: 'active' },
      consequence: failures >= 3 ? 'Natural 1: duas falhas — personagem morreu.' : 'Natural 1: contabiliza duas falhas.',
    }
  }
  if (natural >= 10) {
    const successes = Math.min(3, state.successes + 1)
    return {
      next: successes >= 3
        ? { successes: 3, failures: state.failures, state: 'stabilized' }
        : { successes, failures: state.failures, state: 'active' },
      consequence: successes >= 3 ? 'Personagem estabilizado após três sucessos.' : 'Sucesso no Teste Contra a Morte.',
    }
  }
  const failures = Math.min(3, state.failures + 1)
  return {
    next: failures >= 3
      ? { successes: state.successes, failures: 3, state: 'dead' }
      : { successes: state.successes, failures, state: 'active' },
    consequence: failures >= 3 ? 'Personagem morreu após três falhas.' : 'Falha no Teste Contra a Morte.',
  }
}

export function applyDeathSave(
  state: DeathSaveState,
  random: () => number = Math.random,
): { result: DiceRollResult; next: DeathSaveState; consequence: string } {
  const result = rollDice({ count: 1, sides: 20, mode: 'normal' }, random)
  return {
    result,
    ...applyDeathSaveResult(state, result.naturalRoll || 0),
  }
}

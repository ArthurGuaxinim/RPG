import { describe, expect, it } from 'vitest'
import {
  calculateAttributeModifier,
  calculateProficiencyBonus,
} from './dndRules'
import { rollDice } from './rollEngine'
import {
  calculateEffectiveAttribute,
  calculateInitiative,
  calculateSavingThrow,
  calculateSkill,
  type CharacterCalculationData,
} from './characterCalculations'
import { applyDeathSave, applyDeathSaveResult } from './deathSaveEngine'
import {
  adjustResourceCount,
  normalizeLongRestDice,
  recoverResources,
  rollHitDice,
  updateResourceCount,
} from './restEngine'

const baseData = (): CharacterCalculationData => ({
  header: { level: 5 },
  proficiencyBonus: '',
  overrides: {},
  attributes: {
    strength: { value: 16 },
    dexterity: { value: 14 },
    constitution: { value: 13 },
    intelligence: { value: 10 },
    wisdom: { value: 8 },
    charisma: { value: 12 },
  },
  skills: {},
  savingThrows: {},
})

describe('D&D 5e 2014 base calculations', () => {
  it('calculates attribute modifier boundary values', () => {
    expect(calculateAttributeModifier(1)).toBe(-5)
    expect(calculateAttributeModifier(9)).toBe(-1)
    expect(calculateAttributeModifier(10)).toBe(0)
    expect(calculateAttributeModifier(11)).toBe(0)
    expect(calculateAttributeModifier(20)).toBe(5)
    expect(calculateAttributeModifier(30)).toBe(10)
  })

  it('calculates proficiency bonus at level boundaries', () => {
    expect(calculateProficiencyBonus(1)).toBe(2)
    expect(calculateProficiencyBonus(4)).toBe(2)
    expect(calculateProficiencyBonus(5)).toBe(3)
    expect(calculateProficiencyBonus(8)).toBe(3)
    expect(calculateProficiencyBonus(9)).toBe(4)
    expect(calculateProficiencyBonus(12)).toBe(4)
    expect(calculateProficiencyBonus(13)).toBe(5)
    expect(calculateProficiencyBonus(16)).toBe(5)
    expect(calculateProficiencyBonus(17)).toBe(6)
    expect(calculateProficiencyBonus(20)).toBe(6)
  })

  it('separates permanent and temporary attribute changes', () => {
    const data = baseData()
    data.attributes!.strength = { value: 14, permanentBonus: 2, temporaryBonus: 1 }
    const calculated = calculateEffectiveAttribute(data, 'strength')
    expect(calculated.baseValue).toBe(14)
    expect(calculated.computedValue).toBe(17)
    expect(calculated.effectiveValue).toBe(17)
  })

  it('calculates skills without, with proficiency, and with expertise', () => {
    const data = baseData()
    data.skills = { Atletismo: { proficient: false, attribute: 'strength' } }
    expect(calculateSkill(data, 'Atletismo', 'strength').effectiveValue).toBe(3)
    data.skills.Atletismo.proficient = true
    expect(calculateSkill(data, 'Atletismo', 'strength').effectiveValue).toBe(6)
    data.skills.Atletismo.expertise = true
    expect(calculateSkill(data, 'Atletismo', 'strength').effectiveValue).toBe(9)
  })

  it('applies custom skill modifiers once', () => {
    const data = baseData()
    data.skills = { Furtividade: { proficient: true, attribute: 'dexterity', bonus: 2 } }
    expect(calculateSkill(data, 'Furtividade', 'dexterity').effectiveValue).toBe(7)
  })

  it('calculates proficient and non-proficient saving throws', () => {
    const data = baseData()
    data.savingThrows = {
      constitution: { proficient: false, bonus: 1 },
      strength: { proficient: true, bonus: 0 },
    }
    expect(calculateSavingThrow(data, 'constitution').effectiveValue).toBe(2)
    expect(calculateSavingThrow(data, 'strength').effectiveValue).toBe(6)
  })

  it('preserves overrides while recalculating base values', () => {
    const data = baseData()
    data.overrides = { 'attribute.strength': { value: 20, source: 'manual' } }
    expect(calculateEffectiveAttribute(data, 'strength').computedValue).toBe(16)
    expect(calculateEffectiveAttribute(data, 'strength').effectiveValue).toBe(20)
  })

  it('rolls initiative from dexterity and reapplies manual overrides', () => {
    const data = baseData()
    expect(calculateInitiative(data).effectiveValue).toBe(2)
    data.overrides = { initiative: { value: 5, source: 'manual' } }
    expect(calculateInitiative(data).effectiveValue).toBe(5)
  })

  it('cancels advantage and disadvantage simultaneously', () => {
    const result = rollDice({
      count: 1,
      sides: 20,
      advantageSources: 1,
      disadvantageSources: 1,
    }, () => 0)
    expect(result.mode).toBe('normal')
    expect(result.rolls).toEqual([1])
  })

  it('handles advantage, disadvantage, natural 1 and natural 20 deterministically', () => {
    let values = [5, 15]
    let index = 0
    const advantage = rollDice({ count: 1, sides: 20, mode: 'advantage' }, () => (values[index++] - 1) / 20)
    expect(advantage.selectedRolls).toEqual([15])
    expect(advantage.discardedRolls).toEqual([5])

    values = [15, 5]
    index = 0
    const disadvantage = rollDice({ count: 1, sides: 20, mode: 'disadvantage' }, () => (values[index++] - 1) / 20)
    expect(disadvantage.selectedRolls).toEqual([5])

    expect(rollDice({ count: 1, sides: 20 }, () => 0).natural1).toBe(true)
    expect(rollDice({ count: 1, sides: 20 }, () => 0.9999).natural20).toBe(true)
  })

  it('updates calculated skill values after attribute and level changes', () => {
    const data = baseData()
    data.skills = { Atletismo: { proficient: true, attribute: 'strength' } }
    expect(calculateSkill(data, 'Atletismo', 'strength').effectiveValue).toBe(6)
    data.attributes!.strength = { value: 20 }
    data.header = { level: 9 }
    expect(calculateSkill(data, 'Atletismo', 'strength').effectiveValue).toBe(9)
  })

  it('applies death save natural 1, natural 20 and stabilization', () => {
    const naturalOne = applyDeathSave({ successes: 0, failures: 0, state: 'active' }, () => 0)
    expect(naturalOne.result.natural1).toBe(true)
    expect(naturalOne.next.failures).toBe(2)

    const naturalTwenty = applyDeathSave({ successes: 2, failures: 2, state: 'active' }, () => 0.9999)
    expect(naturalTwenty.result.natural20).toBe(true)
    expect(naturalTwenty.next.recoveredHp).toBe(1)
    expect(naturalTwenty.next.successes).toBe(0)
    expect(naturalTwenty.next.failures).toBe(0)

    const stabilized = applyDeathSave({ successes: 2, failures: 0, state: 'active' }, () => 0.5)
    expect(stabilized.next.state).toBe('stabilized')
  })

  it('counts three death-save failures as death', () => {
    const result = applyDeathSave({ successes: 0, failures: 2, state: 'active' }, () => 0.2)
    expect(result.next.failures).toBe(3)
    expect(result.next.state).toBe('dead')
  })

  it('applies death-save consequences from the supplied authoritative result', () => {
    const result = applyDeathSaveResult({ successes: 2, failures: 0, state: 'active' }, 15)
    expect(result.next.successes).toBe(3)
    expect(result.next.state).toBe('stabilized')
  })

  it('rolls hit dice with Constitution and respects available dice', () => {
    const result = rollHitDice({ total: 6, available: 3, conModifier: 2, dieSides: 8 }, 5, () => 0.5)
    expect(result.count).toBe(3)
    expect(result.rolls).toEqual([5, 5, 5])
    expect(result.recovered).toBe(21)
    expect(result.remaining).toBe(0)
  })

  it('recovers at most half of spent hit dice on long rest', () => {
    expect(normalizeLongRestDice(8, 3)).toBe(4)
    expect(normalizeLongRestDice(8, 7)).toBe(1)
    expect(normalizeLongRestDice(1, 0)).toBe(1)
  })

  it('recovers only resources explicitly configured for a rest', () => {
    const resources = [
      { id: 'short', name: 'Curto', current: 0, total: 3, recovery: 'short' as const },
      { id: 'long', name: 'Longo', current: 0, total: 2, recovery: 'long' as const },
      { id: 'none', name: 'Manual', current: 1, total: 4, recovery: 'none' as const },
    ]
    const short = recoverResources(resources, 'short')
    expect(short[0].current).toBe('3')
    expect(short[1].current).toBe(0)
    expect(short[2].current).toBe(1)
    const long = recoverResources(resources, 'long')
    expect(long[0].current).toBe(0)
    expect(long[1].current).toBe('2')
    expect(long[2].current).toBe(1)
  })

  it('validates resource counts and keeps current values within the configured total', () => {
    const resource = { id: 'resource', current: '5', total: '6' }
    expect(updateResourceCount(resource, 'total', '3')).toEqual({
      id: 'resource',
      current: '3',
      total: '3',
    })
    expect(updateResourceCount(resource, 'current', '-1')).toBe(resource)
    expect(updateResourceCount(resource, 'total', '2.5')).toBe(resource)
    expect(adjustResourceCount(resource, 'current', 1).current).toBe('6')
    expect(adjustResourceCount(resource, 'total', -1)).toEqual({
      id: 'resource',
      current: '5',
      total: '5',
    })
  })

  it('does not recover unconfigured resources and normalizes over-limit values', () => {
    const resources = [
      { current: '8', total: '4', recovery: 'none' as const },
      { current: '1', total: '3', recovery: 'short' as const },
    ]

    expect(recoverResources(resources, 'short')).toEqual([
      { current: '4', total: '4', recovery: 'none' },
      { current: '3', total: '3', recovery: 'short' },
    ])
  })
})

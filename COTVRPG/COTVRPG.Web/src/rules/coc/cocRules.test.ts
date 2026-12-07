import { describe, expect, it } from 'vitest'
import {
  damageBonusAndBuild,
  evaluateCheck,
  maxHitPoints,
  maxMagicPoints,
  maxSanity,
  moveRate,
  percentileExpression,
  resolvePercentile,
  resolveSkillBase,
} from './cocRules'

describe('derivados do CoC 7e', () => {
  it('PV = (CON+TAM)/10 arredondado para baixo', () => {
    expect(maxHitPoints({ con: 60, siz: 70 })).toBe(13)
    expect(maxHitPoints({ con: 50, siz: 55 })).toBe(10)
  })
  it('PM = POD/5', () => {
    expect(maxMagicPoints({ pow: 65 })).toBe(13)
  })
  it('Sanidade máxima = 99 - Mito de Cthulhu', () => {
    expect(maxSanity(0)).toBe(99)
    expect(maxSanity(15)).toBe(84)
  })
  it('deslocamento compara FOR/DES com TAM e reduz por idade', () => {
    expect(moveRate({ str: 40, dex: 40, siz: 60 })).toBe(7)
    expect(moveRate({ str: 70, dex: 70, siz: 60 })).toBe(9)
    expect(moveRate({ str: 70, dex: 40, siz: 60 })).toBe(8)
    expect(moveRate({ str: 70, dex: 70, siz: 60 }, 55)).toBe(7) // 9 - 2
  })
  it('bônus de dano e build pela soma FOR+TAM', () => {
    expect(damageBonusAndBuild(100)).toEqual({ db: '0', build: 0 })
    expect(damageBonusAndBuild(140)).toEqual({ db: '+1d4', build: 1 })
    expect(damageBonusAndBuild(250)).toEqual({ db: '+2d6', build: 3 })
    expect(damageBonusAndBuild(300)).toEqual({ db: '+3d6', build: 4 })
  })
  it('base de perícia dependente de característica', () => {
    expect(resolveSkillBase('DEX/2', { dex: 61 })).toBe(30)
    expect(resolveSkillBase('EDU', { edu: 70 })).toBe(70)
    expect(resolveSkillBase(25, {})).toBe(25)
  })
})

describe('níveis de sucesso (rolar igual ou abaixo)', () => {
  it('crítico, extremo, difícil, regular, falha', () => {
    expect(evaluateCheck(1, 50)).toBe('critical')
    expect(evaluateCheck(10, 50)).toBe('extreme') // <= 10 (um quinto)
    expect(evaluateCheck(25, 50)).toBe('hard') // <= 25 (metade)
    expect(evaluateCheck(45, 50)).toBe('regular')
    expect(evaluateCheck(60, 50)).toBe('fail')
  })
  it('falha crítica depende de a chance ser < 50', () => {
    expect(evaluateCheck(97, 40)).toBe('fumble') // 96-100 quando chance < 50
    expect(evaluateCheck(97, 60)).toBe('fail') // só 100 quando chance >= 50
    expect(evaluateCheck(100, 60)).toBe('fumble')
  })
})

describe('dados bônus/penalidade (dado de dezenas extra)', () => {
  it('a expressão pedida ao servidor difere por modo', () => {
    expect(percentileExpression('normal')).toBe('1d100')
    expect(percentileExpression('bonus')).toBe('3d10')
    expect(percentileExpression('penalty')).toBe('3d10')
  })
  it('a unidade é compartilhada e escolhe-se a melhor/pior dezena', () => {
    // unidade=6, dezenas=0 e 9 -> opções 06 e 96
    expect(resolvePercentile([6, 10, 9], 'bonus').value).toBe(6)
    expect(resolvePercentile([6, 10, 9], 'penalty').value).toBe(96)
  })
  it('dezena 0 + unidade 0 vale 100 (regra do 7e)', () => {
    // unidade=0 (d10=10), dezenas=10(→0) e 3 -> opções 100 e 30
    expect(resolvePercentile([10, 10, 3], 'bonus').value).toBe(30)
    expect(resolvePercentile([10, 10, 3], 'penalty').value).toBe(100)
  })
  it('normal usa o d100 diretamente', () => {
    expect(resolvePercentile([73], 'normal').value).toBe(73)
  })
})

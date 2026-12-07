// Regras de Call of Cthulhu 7ª Edição (modelo da ficha do Roll20 / Chaosium).
// Puro TypeScript, sem dependências de React — espelha o papel de rules/dnd.
//
// Diferente de D&D, CoC usa testes percentuais (d100, rolar IGUAL OU ABAIXO do
// valor da perícia/característica). Cada valor tem metade ("difícil") e um
// quinto ("extremo"). Aqui ficam os cálculos derivados, a lista padrão de
// perícias e a avaliação do nível de sucesso.

export type CocCharacteristicKey =
  | 'str' | 'con' | 'siz' | 'dex' | 'app' | 'int' | 'pow' | 'edu' | 'luck'

export const COC_CHARACTERISTICS: [CocCharacteristicKey, string, string][] = [
  ['str', 'Força', 'FOR'],
  ['con', 'Constituição', 'CON'],
  ['siz', 'Tamanho', 'TAM'],
  ['dex', 'Destreza', 'DES'],
  ['app', 'Aparência', 'APA'],
  ['int', 'Inteligência', 'INT'],
  ['pow', 'Poder', 'POD'],
  ['edu', 'Educação', 'EDU'],
]

// Marcadores de base para perícias cujo valor inicial depende de característica.
export type CocSkillBase = number | 'DEX/2' | 'EDU'

// Lista padrão de perícias do CoC 7e, com a porcentagem base.
export const COC_SKILLS: { name: string; base: CocSkillBase; combat?: boolean }[] = [
  { name: 'Antropologia', base: 1 },
  { name: 'Arqueologia', base: 1 },
  { name: 'Arremessar', base: 20 },
  { name: 'Arte/Ofício', base: 5 },
  { name: 'Avaliação', base: 5 },
  { name: 'Cavalgar', base: 5 },
  { name: 'Charme', base: 15 },
  { name: 'Chaveiro', base: 1 },
  { name: 'Ciência', base: 1 },
  { name: 'Conhecimento de Área (Natureza)', base: 10 },
  { name: 'Consertos Elétricos', base: 10 },
  { name: 'Consertos Mecânicos', base: 10 },
  { name: 'Contabilidade', base: 5 },
  { name: 'Direito', base: 5 },
  { name: 'Dirigir Automóvel', base: 20 },
  { name: 'Disfarce', base: 5 },
  { name: 'Encontrar', base: 25 },
  { name: 'Escalar', base: 20 },
  { name: 'Escutar', base: 20 },
  { name: 'Esquiva', base: 'DEX/2', combat: true },
  { name: 'Furtividade', base: 20 },
  { name: 'História', base: 5 },
  { name: 'Idioma (Outro)', base: 1 },
  { name: 'Idioma (Próprio)', base: 'EDU' },
  { name: 'Intimidação', base: 15 },
  { name: 'Lábia', base: 5 },
  { name: 'Lutar (Briga)', base: 25, combat: true },
  { name: 'Armas de Fogo (Pistola)', base: 20, combat: true },
  { name: 'Armas de Fogo (Rifle/Espingarda)', base: 25, combat: true },
  { name: 'Medicina', base: 1 },
  { name: 'Mito de Cthulhu', base: 0 },
  { name: 'Mundo Natural', base: 10 },
  { name: 'Natação', base: 20 },
  { name: 'Navegação', base: 10 },
  { name: 'Nível de Crédito', base: 0 },
  { name: 'Ocultismo', base: 5 },
  { name: 'Operar Maquinário Pesado', base: 1 },
  { name: 'Persuadir', base: 10 },
  { name: 'Pilotar', base: 1 },
  { name: 'Primeiros Socorros', base: 30 },
  { name: 'Prestidigitação', base: 10 },
  { name: 'Psicanálise', base: 1 },
  { name: 'Psicologia', base: 10 },
  { name: 'Rastrear', base: 10 },
  { name: 'Saltar', base: 20 },
  { name: 'Sobrevivência', base: 10 },
  { name: 'Usar Bibliotecas', base: 20 },
]

export type CocCharacteristics = Record<CocCharacteristicKey, number>

export function toInt(value: unknown, fallback = 0): number {
  const n = Number(value)
  return Number.isFinite(n) ? Math.floor(n) : fallback
}

export function half(value: number): number {
  return Math.floor(toInt(value) / 2)
}

export function fifth(value: number): number {
  return Math.floor(toInt(value) / 5)
}

// Resolve o valor base de uma perícia considerando os marcadores dependentes
// de característica (Esquiva = DES/2; Idioma (Próprio) = EDU).
export function resolveSkillBase(base: CocSkillBase, characteristics: Partial<CocCharacteristics>): number {
  if (base === 'DEX/2') return half(toInt(characteristics.dex, 0))
  if (base === 'EDU') return toInt(characteristics.edu, 0)
  return base
}

// Pontos de Vida = (CON + TAM) / 10, arredondado para baixo.
export function maxHitPoints(c: Partial<CocCharacteristics>): number {
  return Math.floor((toInt(c.con) + toInt(c.siz)) / 10)
}

// Pontos de Magia = POD / 5.
export function maxMagicPoints(c: Partial<CocCharacteristics>): number {
  return Math.floor(toInt(c.pow) / 5)
}

// Sanidade inicial = POD. Sanidade máxima = 99 − Mito de Cthulhu.
export function startingSanity(c: Partial<CocCharacteristics>): number {
  return toInt(c.pow)
}
export function maxSanity(cthulhuMythos: number): number {
  return Math.max(0, 99 - toInt(cthulhuMythos))
}

// Deslocamento (MOV) 7e, com redução por faixa etária.
export function moveRate(c: Partial<CocCharacteristics>, age?: number): number {
  const str = toInt(c.str)
  const dex = toInt(c.dex)
  const siz = toInt(c.siz)
  let mov: number
  if (str < siz && dex < siz) mov = 7
  else if (str >= siz && dex >= siz) mov = 9
  else mov = 8
  const years = toInt(age, 0)
  if (years >= 80) mov -= 5
  else if (years >= 70) mov -= 4
  else if (years >= 60) mov -= 3
  else if (years >= 50) mov -= 2
  else if (years >= 40) mov -= 1
  return Math.max(1, mov)
}

export type DamageBonusResult = { db: string; build: number }

// Bônus de Dano (BD) e Constituição Física (Build) pela soma FOR + TAM.
export function damageBonusAndBuild(strPlusSiz: number): DamageBonusResult {
  const total = toInt(strPlusSiz)
  if (total <= 64) return { db: '−2', build: -2 }
  if (total <= 84) return { db: '−1', build: -1 }
  if (total <= 124) return { db: '0', build: 0 }
  if (total <= 164) return { db: '+1d4', build: 1 }
  if (total <= 204) return { db: '+1d6', build: 2 }
  // A partir daqui soma-se 1d6/+1 a cada 80 pontos.
  const steps = Math.floor((total - 205) / 80) // 0 em 205–284, 1 em 285–364, ...
  return { db: `+${2 + steps}d6`, build: 3 + steps }
}

export type CocSuccessLevel =
  | 'critical' | 'extreme' | 'hard' | 'regular' | 'fail' | 'fumble'

export const COC_SUCCESS_LABELS: Record<CocSuccessLevel, string> = {
  critical: 'Sucesso Crítico',
  extreme: 'Sucesso Extremo',
  hard: 'Sucesso Difícil',
  regular: 'Sucesso Regular',
  fail: 'Falha',
  fumble: 'Falha Crítica',
}

// Avalia uma rolagem de d100 contra um alvo (quanto menor, melhor).
export function evaluateCheck(roll: number, target: number): CocSuccessLevel {
  const value = Math.max(0, toInt(roll))
  const chance = Math.max(0, toInt(target))
  if (value === 1) return 'critical'
  const fumbleFloor = chance < 50 ? 96 : 100
  if (value >= fumbleFloor) return 'fumble'
  if (value > chance) return 'fail'
  if (value <= fifth(chance)) return 'extreme'
  if (value <= half(chance)) return 'hard'
  return 'regular'
}

export type RollMode = 'normal' | 'bonus' | 'penalty'

// Combina um dado de dezenas (0,10,...,90) com o dado de unidades (0..9).
// Regra do CoC 7e: dezena 0 + unidade 0 = 100 (não zero).
export function combineTensUnits(tens: number, units: number): number {
  const t = ((toInt(tens) % 10) + 10) % 10
  const u = ((toInt(units) % 10) + 10) % 10
  if (t === 0 && u === 0) return 100
  return t * 10 + u
}

// Expressão de dados a pedir ao servidor para cada modo.
// Normal: 1d100. Bônus/penalidade: o dado de unidades (1d10) + DOIS dados de
// dezenas (mais 1d10), tudo numa chamada "3d10" — o dado de unidades é rolado
// UMA vez e compartilhado por ambas as dezenas.
export function percentileExpression(mode: RollMode): string {
  return mode === 'normal' ? '1d100' : '3d10'
}

// Interpreta os dados brutos vindos do servidor conforme o modo.
// `raw` para normal = [d100]; para bônus/penalidade = [unidadeD10, dezenaA, dezenaB].
export function resolvePercentile(
  raw: number[],
  mode: RollMode,
): { value: number; units: number; options: number[] } {
  if (mode === 'normal') {
    const v = Math.max(1, Math.min(100, toInt(raw[0], 1)))
    return { value: v, units: v % 10, options: [v] }
  }
  const units = ((toInt(raw[0], 1) % 10) + 10) % 10
  const tensDice = raw.slice(1).map(r => toInt(r))
  // Garante ao menos duas dezenas (fallback defensivo).
  while (tensDice.length < 2) tensDice.push(tensDice[tensDice.length - 1] ?? 0)
  const options = tensDice.map(t => combineTensUnits(t, units))
  const value = mode === 'bonus' ? Math.min(...options) : Math.max(...options)
  return { value, units, options }
}

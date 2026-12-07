import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, PointerEvent as ReactPointerEvent } from 'react'
import type { CharacterRollDetails, CharacterSheetData } from './CharacterSheetModal'
import {
  COC_CHARACTERISTICS,
  COC_SKILLS,
  COC_SUCCESS_LABELS,
  damageBonusAndBuild,
  evaluateCheck,
  fifth,
  half,
  maxHitPoints,
  maxMagicPoints,
  maxSanity,
  moveRate,
  percentileExpression,
  resolvePercentile,
  resolveSkillBase,
  startingSanity,
  toInt,
} from './rules/coc/cocRules'
import type { CocCharacteristicKey, RollMode } from './rules/coc/cocRules'

type Props = {
  character: {
    id: string
    name: string
    description: string
    portraitUrl?: string
    ownerUserId: string
    data: CharacterSheetData
    updatedAt?: string
  }
  busy: boolean
  canDelete: boolean
  onClose: () => void
  onDelete: () => void
  onSave: (payload: { name: string; description: string; portraitUrl: string | null; data: CharacterSheetData }) => Promise<{ ok: boolean; conflict?: boolean; message?: string; updatedAt?: string }>
  onRoll: (message: string, details?: CharacterRollDetails, messageType?: 'card') => Promise<CharacterRollDetails | void>
  floating?: boolean
  campaignId?: string
}

const CHAR_BASE = Object.fromEntries(COC_CHARACTERISTICS.map(([key]) => [key, 50])) as Record<CocCharacteristicKey, number>

export function createCocDefaultData(): CharacterSheetData {
  const skills: Record<string, any> = {}
  for (const skill of COC_SKILLS) skills[skill.name] = { value: '', improved: false }
  return {
    system: 'coc',
    investigator: { player: '', occupation: '', age: '', sex: '', residence: '', birthplace: '', era: '' },
    characteristics: { ...CHAR_BASE },
    luck: '',
    status: { hpCurrent: '', mpCurrent: '', sanCurrent: '', movOverride: '', majorWound: false, dying: false, unconscious: false, tempInsane: false, indefInsane: false },
    skills,
    customSkills: [],
    weapons: [],
    spells: [],
    backstory: { description: '', ideology: '', significantPeople: '', meaningfulLocations: '', treasuredPossessions: '', traits: '', injuries: '', phobias: '', arcaneTomes: '', encounters: '' },
    gear: [],
    cash: { spendingLevel: '', cash: '', assets: '' },
    notes: '',
  }
}

function mergeCocDefaults(data: CharacterSheetData = {}): CharacterSheetData {
  const defaults = createCocDefaultData()
  const skills: Record<string, any> = { ...defaults.skills }
  if (data.skills && typeof data.skills === 'object') {
    for (const [key, value] of Object.entries(data.skills)) {
      skills[key] = { value: '', improved: false, ...(typeof value === 'object' ? value : { value }) }
    }
  }
  return {
    ...defaults,
    ...data,
    system: 'coc',
    investigator: { ...defaults.investigator, ...data.investigator },
    characteristics: { ...defaults.characteristics, ...data.characteristics },
    status: { ...defaults.status, ...data.status },
    cash: { ...defaults.cash, ...data.cash },
    backstory: { ...defaults.backstory, ...data.backstory },
    skills,
    customSkills: Array.isArray(data.customSkills) ? data.customSkills : [],
    weapons: Array.isArray(data.weapons) ? data.weapons : [],
    spells: Array.isArray(data.spells) ? data.spells : [],
    gear: Array.isArray(data.gear) ? data.gear : [],
  }
}

// Divide uma expressão de dano em termos com sinal (ex.: "1d10+1d4-1").
function damageTokens(expression: string): { sign: number; dice?: { count: number; sides: number }; flat?: number }[] {
  const tokens: { sign: number; dice?: { count: number; sides: number }; flat?: number }[] = []
  const matches = String(expression || '').matchAll(/([+-]?)\s*(\d*)d(\d+)|([+-]?)\s*(\d+)/gi)
  for (const m of matches) {
    if (m[3]) {
      tokens.push({ sign: m[1] === '-' ? -1 : 1, dice: { count: Number(m[2] || 1), sides: Number(m[3]) } })
    } else if (m[5]) {
      tokens.push({ sign: m[4] === '-' ? -1 : 1, flat: Number(m[5]) })
    }
  }
  return tokens
}

export function CallOfCthulhuSheetModal({ character, busy, canDelete, onClose, onDelete, onSave, onRoll, floating = false, campaignId }: Props) {
  const [tab, setTab] = useState<'skills' | 'combat' | 'spells' | 'possessions' | 'backstory'>('skills')
  const [draft, setDraft] = useState(() => mergeCocDefaults(character.data))
  const [name, setName] = useState(character.name)
  const [description, setDescription] = useState(character.description || '')
  const [portraitUrl, setPortraitUrl] = useState(character.portraitUrl || '')
  const [rollFeedback, setRollFeedback] = useState('')
  const [rollMode, setRollMode] = useState<RollMode>('normal')
  const [difficulty, setDifficulty] = useState<'regular' | 'hard' | 'extreme'>('regular')
  const [verbose, setVerbose] = useState(true)
  const [editMode, setEditMode] = useState(true)
  const [weaponEditor, setWeaponEditor] = useState<{ index: number | null; weapon: CharacterSheetData } | null>(null)
  const [spellEditor, setSpellEditor] = useState<{ index: number | null; spell: CharacterSheetData } | null>(null)
  const [combatSkillName, setCombatSkillName] = useState('')
  const [combatSkillCat, setCombatSkillCat] = useState<'fighting' | 'firearms'>('firearms')
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved')
  const [saveError, setSaveError] = useState('')
  const sheetRef = useRef<HTMLFormElement | null>(null)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const retrySaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveInFlightRef = useRef(false)
  const pendingSaveRef = useRef(false)
  const skipInitialDraftSyncRef = useRef(true)
  const remoteUpdatedAtRef = useRef(character.updatedAt || '')
  const dragRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const resizeRef = useRef<any>(null)
  const [sheetPosition, setSheetPosition] = useState<{ left: number; top: number } | null>(null)
  const [sheetSize, setSheetSize] = useState<{ width: number; height: number } | null>(null)

  useEffect(() => {
    if (floating) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previousOverflow }
  }, [floating])

  const setPath = (path: string, value: any) => {
    setDraft(current => {
      const next = structuredClone(current)
      const parts = path.split('.')
      let cursor: any = next
      for (let i = 0; i < parts.length - 1; i++) cursor = cursor[parts[i]] ??= {}
      cursor[parts.at(-1)!] = value
      return next
    })
  }

  async function saveCurrent(payload?: { name: string; description: string; portraitUrl: string | null; data: CharacterSheetData }) {
    const nextPayload = payload || { name: name.trim() || character.name, description, portraitUrl: portraitUrl.trim() || null, data: draft }
    if (saveInFlightRef.current) {
      if (retrySaveTimerRef.current) clearTimeout(retrySaveTimerRef.current)
      retrySaveTimerRef.current = setTimeout(() => void saveCurrent(nextPayload), 300)
      return { ok: false }
    }
    pendingSaveRef.current = false
    saveInFlightRef.current = true
    setSaveState('saving')
    setSaveError('')
    try {
      const result = await onSave(nextPayload)
      if (result.ok && result.updatedAt) remoteUpdatedAtRef.current = result.updatedAt
      if (!result.ok) {
        setSaveState('error')
        setSaveError(result.message || 'Erro ao salvar')
        return result
      }
      setSaveState('saved')
      return result
    } catch {
      setSaveState('error')
      setSaveError('Erro ao salvar')
      return { ok: false, message: 'Erro ao salvar' }
    } finally {
      saveInFlightRef.current = false
    }
  }

  useEffect(() => {
    if (skipInitialDraftSyncRef.current) {
      skipInitialDraftSyncRef.current = false
      return
    }
    pendingSaveRef.current = true
    setSaveState('saving')
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => { void saveCurrent() }, 700)
    return () => { if (saveTimerRef.current) clearTimeout(saveTimerRef.current) }
  }, [draft, name, description, portraitUrl])

  useEffect(() => {
    const incoming = character.updatedAt || ''
    if (!incoming || incoming === remoteUpdatedAtRef.current) return
    remoteUpdatedAtRef.current = incoming
    if (saveInFlightRef.current || pendingSaveRef.current) return
    setDraft(mergeCocDefaults(character.data))
    setName(character.name)
    setDescription(character.description || '')
    setPortraitUrl(character.portraitUrl || '')
  }, [character.updatedAt, character.data, character.name, character.description, character.portraitUrl])

  async function closeSheet() {
    if (saveTimerRef.current) { clearTimeout(saveTimerRef.current); saveTimerRef.current = null }
    if (pendingSaveRef.current || saveInFlightRef.current) {
      const hadPendingSave = pendingSaveRef.current
      pendingSaveRef.current = false
      if (hadPendingSave && !saveInFlightRef.current) {
        const result = await saveCurrent()
        if (!result.ok) return
      }
      for (let attempt = 0; attempt < 30 && saveInFlightRef.current; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      if (saveInFlightRef.current) return
      if (saveState === 'error') return
    }
    onClose()
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    await saveCurrent({ name: name.trim() || character.name, description, portraitUrl: portraitUrl.trim() || null, data: draft })
  }

  const characteristics = draft.characteristics || CHAR_BASE
  const skillValue = (name: string): number => {
    const definition = COC_SKILLS.find(s => s.name === name)
    const custom = (draft.customSkills || []).find((s: any) => s.name === name)
    const stored = draft.skills?.[name]?.value ?? custom?.value
    if (stored !== '' && stored != null && Number.isFinite(Number(stored))) return Math.max(0, Math.floor(Number(stored)))
    if (definition) return resolveSkillBase(definition.base, characteristics)
    return 0
  }

  const mythos = skillValue('Mito de Cthulhu')
  const derived = useMemo(() => {
    const hp = maxHitPoints(characteristics)
    const mp = maxMagicPoints(characteristics)
    const sanStart = startingSanity(characteristics)
    const sanMax = maxSanity(mythos)
    const mov = draft.status?.movOverride !== '' && draft.status?.movOverride != null
      ? toInt(draft.status.movOverride)
      : moveRate(characteristics, toInt(draft.investigator?.age, 0))
    const { db, build } = damageBonusAndBuild(toInt(characteristics.str) + toInt(characteristics.siz))
    return { hp, mp, sanStart, sanMax, mov, db, build }
  }, [characteristics, mythos, draft.status?.movOverride, draft.investigator?.age])

  // ---- rolagens percentuais (server-authoritative) ----------------------
  async function serverRoll(label: string, diceExpression: string): Promise<CharacterRollDetails | void> {
    return await onRoll(`${character.name} — ${label}`, {
      characterSheetId: character.id,
      name: `${character.name} — ${label}`,
      rollType: 'Perícia (CoC)',
      diceExpression,
      rolls: [], alternateRolls: [], discardedRolls: [],
      naturalRoll: null, natural1: false, natural20: false,
      modifiers: [], total: 0, mode: 'normal',
    })
  }

  const difficultyLabel = { regular: 'Regular', hard: 'Difícil', extreme: 'Extremo' }

  async function rollCheck(label: string, target: number) {
    const safeTarget = Math.max(0, Math.floor(target))
    const result = await serverRoll(`${label} (${safeTarget}%)`, percentileExpression(rollMode))
    if (!result) { setRollFeedback('O servidor não confirmou a rolagem.'); return }
    const { value, units, options } = resolvePercentile(result.rolls || [], rollMode)
    const level = evaluateCheck(value, safeTarget)
    // Limiar exigido pela dificuldade selecionada (Regular/Difícil/Extremo).
    const required = difficulty === 'extreme' ? fifth(safeTarget) : difficulty === 'hard' ? half(safeTarget) : safeTarget
    const order: Record<string, number> = { fumble: 0, fail: 1, regular: 2, hard: 3, extreme: 4, critical: 5 }
    const neededOrder = difficulty === 'extreme' ? order.extreme : difficulty === 'hard' ? order.hard : order.regular
    const passed = level !== 'fail' && level !== 'fumble' && (order[level] >= neededOrder || level === 'critical')
    const modeText = rollMode === 'bonus' ? ' · dado bônus' : rollMode === 'penalty' ? ' · dado de penalidade' : ''
    const diceText = rollMode === 'normal'
      ? `d100: ${value}`
      : `dezenas → ${options.map(o => o === value ? `[${o}]` : o).join(' / ')} · unidade ${units} → usa ${value}`
    const lines = [`${character.name} — ${label}`]
    if (verbose) lines.push(`Chance ${safeTarget}% · ${difficultyLabel[difficulty]} (precisa ≤ ${required})${modeText}`)
    lines.push(diceText)
    lines.push(`Resultado: ${COC_SUCCESS_LABELS[level]} — ${passed ? '✔ Sucesso' : '✘ Falhou'} (${difficultyLabel[difficulty]})`)
    setRollFeedback(`${label}: ${value} — ${COC_SUCCESS_LABELS[level]}`)
    await onRoll(lines.join('\n'), undefined, 'card')
  }

  async function rollDamage(label: string, expression: string, dbExpression = '') {
    const tokens = [...damageTokens(expression), ...damageTokens(dbExpression)]
    if (!tokens.length) { setRollFeedback('Dano não configurado.'); return }
    let total = 0
    const parts: string[] = []
    for (const token of tokens) {
      if (token.dice) {
        const expr = `${token.dice.count}d${token.dice.sides}`
        const rolled = await serverRoll(`Dano — ${label} (${expr})`, expr)
        const sum = (rolled?.rolls || []).reduce((acc, r) => acc + r, 0)
        total += token.sign * sum
        parts.push(`${token.sign < 0 ? '−' : ''}${expr}[${(rolled?.rolls || []).join('+')}]`)
      } else if (token.flat != null) {
        total += token.sign * token.flat
        parts.push(`${token.sign < 0 ? '−' : '+'}${token.flat}`)
      }
    }
    const card = `${character.name} — Dano: ${label}\n${parts.join(' ')} = ${total}`
    setRollFeedback(`Dano ${label}: ${total}`)
    await onRoll(card, undefined, 'card')
  }

  // ---- utilidades da ficha ----------------------------------------------
  function updateArrayItem(key: 'weapons' | 'gear' | 'customSkills', index: number, field: string, value: any) {
    setDraft(current => ({ ...current, [key]: (current[key] || []).map((item: any, i: number) => i === index ? { ...item, [field]: value } : item) }))
  }
  function removeArrayItem(key: 'weapons' | 'gear' | 'customSkills', index: number) {
    setDraft(current => ({ ...current, [key]: (current[key] || []).filter((_: any, i: number) => i !== index) }))
  }
  function saveWeaponEditor() {
    if (!weaponEditor) return
    const weapon = { ...weaponEditor.weapon, id: weaponEditor.weapon.id || crypto.randomUUID() }
    setDraft(current => {
      const next = structuredClone(current)
      next.weapons = Array.isArray(next.weapons) ? next.weapons : []
      if (weaponEditor.index === null) next.weapons.push(weapon)
      else next.weapons[weaponEditor.index] = weapon
      return next
    })
    setWeaponEditor(null)
  }
  function addCombatSkill() {
    const skillName = combatSkillName.trim()
    if (!skillName) return
    setDraft(current => ({ ...current, customSkills: [...(current.customSkills || []), { id: crypto.randomUUID(), name: skillName, value: '', improved: false, category: combatSkillCat }] }))
    setCombatSkillName('')
  }

  function exportText() {
    const c = characteristics
    const lines: string[] = [
      'COTV RPG — FICHA DE INVESTIGADOR (Call of Cthulhu 7e)', '',
      `Investigador: ${name}`,
      `Jogador: ${draft.investigator?.player || ''}   Ocupação: ${draft.investigator?.occupation || ''}`,
      `Idade: ${draft.investigator?.age || ''}   Residência: ${draft.investigator?.residence || ''}   Local de nascimento: ${draft.investigator?.birthplace || ''}`, '',
      'CARACTERÍSTICAS',
      ...COC_CHARACTERISTICS.map(([key, label]) => `${label}: ${toInt(c[key])} (${half(toInt(c[key]))} / ${fifth(toInt(c[key]))})`),
      `Sorte: ${draft.luck || ''}`, '',
      'ATRIBUTOS DERIVADOS',
      `PV ${draft.status?.hpCurrent || '-'}/${derived.hp}   PM ${draft.status?.mpCurrent || '-'}/${derived.mp}`,
      `Sanidade ${draft.status?.sanCurrent || derived.sanStart}/${derived.sanMax} (início ${derived.sanStart})`,
      `Deslocamento ${derived.mov}   Bônus de Dano ${derived.db}   Constituição Física ${derived.build}`, '',
      'PERÍCIAS',
      ...COC_SKILLS.map(s => `${s.name}: ${skillValue(s.name)}% (${half(skillValue(s.name))}/${fifth(skillValue(s.name))})`),
      ...(draft.customSkills || []).map((s: any) => `${s.name}: ${skillValue(s.name)}%`),
      '', 'ARMAS',
      ...(draft.weapons || []).map((w: any) => `${w.name || 'Arma'} — ${w.skill || ''}% · dano ${w.damage || ''} · alcance ${w.range || ''} · ataques ${w.attacks || ''} · munição ${w.ammo || ''} · falha ${w.malfunction || ''}`),
      '', 'HISTÓRICO',
      `Descrição: ${draft.backstory?.description || ''}`,
      `Ideologia/Crenças: ${draft.backstory?.ideology || ''}`,
      `Pessoas importantes: ${draft.backstory?.significantPeople || ''}`,
      `Locais significativos: ${draft.backstory?.meaningfulLocations || ''}`,
      `Bens preciosos: ${draft.backstory?.treasuredPossessions || ''}`,
      `Traços: ${draft.backstory?.traits || ''}`,
      `Ferimentos & cicatrizes: ${draft.backstory?.injuries || ''}`,
      `Fobias & manias: ${draft.backstory?.phobias || ''}`,
      `Tomos arcanos, feitiços & artefatos: ${draft.backstory?.arcaneTomes || ''}`,
      `Encontros com entidades estranhas: ${draft.backstory?.encounters || ''}`,
      '', 'POSSES',
      ...(draft.gear || []).map((g: any) => `- ${g.name || ''}${g.notes ? ` (${g.notes})` : ''}`),
      `Nível de gastos: ${draft.cash?.spendingLevel || ''}   Dinheiro: ${draft.cash?.cash || ''}   Patrimônio: ${draft.cash?.assets || ''}`,
    ]
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${(name || 'investigador').replace(/[^\w.-]+/g, '_')}.txt`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  // ---- janela flutuante ---------------------------------------------------
  function startSheetDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (!floating || !sheetRef.current) return
    const rect = sheetRef.current.getBoundingClientRect()
    dragRef.current = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function moveSheetDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return
    const nextLeft = Math.max(8, Math.min(window.innerWidth - 320, dragRef.current.left + event.clientX - dragRef.current.x))
    const nextTop = Math.max(8, Math.min(window.innerHeight - 120, dragRef.current.top + event.clientY - dragRef.current.y))
    setSheetPosition({ left: nextLeft, top: nextTop })
  }
  function startSheetResize(event: ReactPointerEvent<HTMLButtonElement>, direction: string) {
    if (!floating || !sheetRef.current) return
    const rect = sheetRef.current.getBoundingClientRect()
    resizeRef.current = { x: event.clientX, y: event.clientY, width: rect.width, height: rect.height, direction, left: rect.left, top: rect.top }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function moveSheetResize(event: ReactPointerEvent<HTMLButtonElement>) {
    const current = resizeRef.current
    if (!current) return
    const dx = event.clientX - current.x
    const dy = event.clientY - current.y
    let width = current.width, height = current.height, left = current.left, top = current.top
    if (current.direction.includes('e')) width = current.width + dx
    if (current.direction.includes('s')) height = current.height + dy
    if (current.direction.includes('w')) { width = current.width - dx; left = current.left + dx }
    if (current.direction.includes('n')) { height = current.height - dy; top = current.top + dy }
    width = Math.max(560, Math.min(window.innerWidth - 16, width))
    height = Math.max(420, Math.min(window.innerHeight - 16, height))
    if (left < 8) left = 8
    if (top < 8) top = 8
    if (left + width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - width - 8)
    if (top + height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - height - 8)
    setSheetSize({ width, height })
    setSheetPosition({ left, top })
  }
  function openSeparateSheet() {
    if (!campaignId) return
    const url = `${window.location.pathname}?sheetPopup=1&campaignId=${encodeURIComponent(campaignId)}&characterId=${encodeURIComponent(character.id)}`
    const popup = window.open(url, 'cotvrpg-sheet-' + character.id, 'popup=yes,width=980,height=720,resizable=yes,scrollbars=yes')
    if (!popup) setRollFeedback('O navegador bloqueou a janela separada. Permita popups deste site ou use o modo flutuante.')
  }

  const weapons = useMemo(() => Array.isArray(draft.weapons) ? draft.weapons : [], [draft.weapons])
  const spells = useMemo(() => Array.isArray(draft.spells) ? draft.spells : [], [draft.spells])
  const combatSkillNames = ['Esquiva', 'Lutar (Briga)', 'Armas de Fogo (Pistola)', 'Armas de Fogo (Rifle/Espingarda)']
  // Categorias de especialização (como no Roll20): cada uma agrupa perícias
  // padrão + especializações personalizadas, com um botão "+" próprio.
  const SKILL_CATEGORIES: { key: string; label: string }[] = [
    { key: 'art', label: 'Arte / Ofício' },
    { key: 'fighting', label: 'Lutar' },
    { key: 'firearms', label: 'Armas de Fogo' },
    { key: 'language', label: 'Línguas' },
    { key: 'science', label: 'Ciências' },
    { key: 'pilot', label: 'Pilotar' },
    { key: 'survival', label: 'Sobrevivência' },
    { key: 'lore', label: 'Conhecimento (Lore)' },
  ]
  const DEFAULT_SKILL_CAT: Record<string, string> = {
    'Arte/Ofício': 'art',
    'Lutar (Briga)': 'fighting',
    'Armas de Fogo (Pistola)': 'firearms',
    'Armas de Fogo (Rifle/Espingarda)': 'firearms',
    'Idioma (Outro)': 'language',
    'Idioma (Próprio)': 'language',
    'Ciência': 'science',
    'Pilotar': 'pilot',
    'Sobrevivência': 'survival',
  }
  const generalSkills = COC_SKILLS.filter(s => !DEFAULT_SKILL_CAT[s.name])
  const defaultSkillsByCat = (cat: string) => COC_SKILLS.filter(s => DEFAULT_SKILL_CAT[s.name] === cat)
  // Perícias personalizadas, com índice original para edição/remoção.
  const customSkills: { skill: any; index: number }[] = (Array.isArray(draft.customSkills) ? draft.customSkills : []).map((skill: any, index: number) => ({ skill, index }))
  const customByCat = (cat: string) => customSkills.filter(c => (c.skill.category || 'general') === cat)
  const customFirearms = customByCat('firearms')
  const customFighting = customByCat('fighting')
  const customGeneral = customByCat('general')

  function addSpecSkill(category: string) {
    setDraft(current => ({ ...current, customSkills: [...(current.customSkills || []), { id: crypto.randomUUID(), name: '', value: '', improved: false, category }] }))
  }

  function saveSpellEditor() {
    if (!spellEditor) return
    const spell = { ...spellEditor.spell, id: spellEditor.spell.id || crypto.randomUUID() }
    setDraft(current => {
      const next = structuredClone(current)
      next.spells = Array.isArray(next.spells) ? next.spells : []
      if (spellEditor.index === null) next.spells.push(spell)
      else next.spells[spellEditor.index] = spell
      return next
    })
    setSpellEditor(null)
  }

  function renderSkillRow(defaultName: string | null, customIndex?: number) {
    const isCustom = customIndex != null
    const skillObj: any = isCustom ? (draft.customSkills?.[customIndex] || {}) : null
    const skillName = isCustom ? (skillObj.name || '') : (defaultName || '')
    const value = isCustom ? Math.max(0, Math.floor(Number(skillObj.value) || 0)) : skillValue(skillName)
    const improved = isCustom ? skillObj.improved : draft.skills?.[skillName]?.improved
    return <div className="coc-skill-row" key={isCustom ? (skillObj.id || `c${customIndex}`) : skillName}>
      <input type="checkbox" className="coc-skill-check" title="Marcar para evolução" aria-label={`Marcar ${skillName || 'perícia'} para evolução`}
        checked={Boolean(improved)}
        onChange={e => isCustom ? updateArrayItem('customSkills', customIndex!, 'improved', e.target.checked) : setPath(`skills.${skillName}.improved`, e.target.checked)} />
      {isCustom && editMode
        ? <input className="coc-skill-name-input" aria-label="Nome da especialização" placeholder="Especialização" value={skillObj.name ?? ''} onChange={e => updateArrayItem('customSkills', customIndex!, 'name', e.target.value)} />
        : <button type="button" className="coc-skill-name-btn" title={`Rolar · Difícil ${half(value)} · Extremo ${fifth(value)}`} onClick={() => void rollCheck(skillName || 'Perícia', value)}>{skillName || '—'}</button>}
      {editMode
        ? <input className="coc-skill-value-input" aria-label={`Valor de ${skillName || 'perícia'}`} inputMode="numeric"
          value={isCustom ? (skillObj.value ?? '') : (draft.skills?.[skillName]?.value ?? '')}
          placeholder={String(value)}
          onChange={e => isCustom ? updateArrayItem('customSkills', customIndex!, 'value', e.target.value) : setPath(`skills.${skillName}.value`, e.target.value)} />
        : <strong className="coc-skill-value">{value}</strong>}
      {editMode && isCustom && <button type="button" className="coc-skill-delete" aria-label={`Excluir ${skillName || 'perícia'}`} onClick={() => removeArrayItem('customSkills', customIndex!)}>✕</button>}
    </div>
  }

  function renderCombatChip(defaultName: string, customIndex?: number) {
    const isCustom = customIndex != null
    const skillObj: any = isCustom ? (draft.customSkills?.[customIndex] || {}) : null
    const skillName = isCustom ? (skillObj.name || 'Sem nome') : defaultName
    const value = isCustom ? Math.max(0, Math.floor(Number(skillObj.value) || 0)) : skillValue(defaultName)
    return <div className="coc-combat-chip-wrap" key={isCustom ? (skillObj.id || `c${customIndex}`) : defaultName}>
      <button type="button" className="coc-combat-chip" onClick={() => void rollCheck(skillName, value)}>
        <strong>{value}%</strong><span>{skillName}</span><small>{half(value)} · {fifth(value)}</small>
      </button>
      {editMode && isCustom && <div className="coc-combat-chip-edit">
        <input aria-label={`Valor de ${skillName}`} inputMode="numeric" value={skillObj.value ?? ''} placeholder={String(value)} onChange={e => updateArrayItem('customSkills', customIndex!, 'value', e.target.value)} />
        <button type="button" className="coc-skill-delete" aria-label={`Excluir ${skillName}`} onClick={() => removeArrayItem('customSkills', customIndex!)}>✕</button>
      </div>}
    </div>
  }

  const windowControls = <div className="coc-window-controls">
    {rollFeedback && <span className="roll-feedback">{rollFeedback}</span>}
    <span className={`sheet-save-state ${saveState}`} role="status" title={saveError || undefined}>
      {saveState === 'saving' ? 'Salvando...' : saveState === 'error' ? `Erro ao salvar${saveError ? `: ${saveError}` : ''}` : 'Salvo'}
    </span>
    {campaignId && <button type="button" className="sheet-display-button" onPointerDown={event => event.stopPropagation()} onClick={openSeparateSheet} title="Abrir ficha em uma nova aba do navegador">Abrir aba ↗</button>}
    <button type="button" className="sheet-export" onClick={exportText} title="Baixar a ficha em texto">Baixar .txt</button>
    {canDelete && <button type="button" className="sheet-delete" onClick={onDelete}>Excluir</button>}
    <button type="button" className="sheet-close" onClick={() => void closeSheet()}>Fechar</button>
    <button type="submit" className="sheet-save" disabled={busy}>{busy ? 'Salvando...' : 'Salvar'}</button>
  </div>

  return <div className={floating ? 'sheet-float-layer' : 'modal-backdrop sheet-backdrop'} onMouseDown={floating ? undefined : onClose}>
    <form ref={sheetRef} className={`sheet-modal coc-sheet${floating ? ' sheet-floating' : ''}`} style={{ ...(sheetPosition || {}), ...(sheetSize || {}) }} onMouseDown={event => event.stopPropagation()} onSubmit={submit}>

      {/* Barra de opções de rolagem (estilo Roll20) + controles da janela */}
      <div className="coc-rolloptions" onPointerDown={floating ? startSheetDrag : undefined} onPointerMove={floating ? moveSheetDrag : undefined} onPointerUp={() => { dragRef.current = null }} onDoubleClick={() => setSheetPosition(null)}>
        <div className="coc-ro-cluster">
          <span className="coc-ro-title">Opções de rolagem</span>
          <div className="coc-seg">
            <button type="button" className={difficulty === 'regular' ? 'active' : ''} onClick={() => setDifficulty('regular')}>Regular</button>
            <button type="button" className={difficulty === 'hard' ? 'active' : ''} onClick={() => setDifficulty('hard')}>Difícil</button>
            <button type="button" className={difficulty === 'extreme' ? 'active' : ''} onClick={() => setDifficulty('extreme')}>Extremo</button>
            <button type="button" className={verbose ? 'active' : ''} onClick={() => setVerbose(v => !v)} title="Saída detalhada no chat">Detalhado</button>
          </div>
          <div className="coc-seg coc-seg-dice">
            <button type="button" className={rollMode === 'bonus' ? 'active' : ''} onClick={() => setRollMode('bonus')} title="Dado de dezenas extra; usa o melhor">Bônus</button>
            <button type="button" className={rollMode === 'normal' ? 'active' : ''} onClick={() => setRollMode('normal')}>Normal</button>
            <button type="button" className={rollMode === 'penalty' ? 'active' : ''} onClick={() => setRollMode('penalty')} title="Dado de dezenas extra; usa o pior">Penal.</button>
          </div>
        </div>
        <label className="coc-switch"><input type="checkbox" checked={editMode} onChange={e => setEditMode(e.target.checked)} /><span>Modo edição</span></label>
      </div>

      {/* Faixa de cabeçalho com logotipo e identificação */}
      <div className="coc-band">
        <div className="coc-logo"><span>CALL OF</span><span>CTHULHU</span></div>
        <div className="coc-band-fields">
          <div className="coc-band-main">
            <label className="coc-band-name"><span>Nome do investigador</span><input value={name} onChange={e => setName(e.target.value)} /></label>
            <label className="coc-band-occ"><span>Ocupação</span><input value={draft.investigator?.occupation || ''} onChange={e => setPath('investigator.occupation', e.target.value)} /></label>
          </div>
          <div className="coc-band-sub">
            <label><span>Jogador</span><input value={draft.investigator?.player || ''} onChange={e => setPath('investigator.player', e.target.value)} /></label>
            <label><span>Idade</span><input type="number" value={draft.investigator?.age || ''} onChange={e => setPath('investigator.age', e.target.value)} /></label>
            <label><span>Sexo</span><input value={draft.investigator?.sex || ''} onChange={e => setPath('investigator.sex', e.target.value)} /></label>
            <label><span>Residência</span><input value={draft.investigator?.residence || ''} onChange={e => setPath('investigator.residence', e.target.value)} /></label>
            <label><span>Local de nascimento</span><input value={draft.investigator?.birthplace || ''} onChange={e => setPath('investigator.birthplace', e.target.value)} /></label>
          </div>
        </div>
        {windowControls}
      </div>

      {/* Características (sempre visíveis) */}
      <div className="coc-char-strip">
        {COC_CHARACTERISTICS.map(([key, label, abbr]) => {
          const value = toInt(characteristics[key])
          return <div className="coc-char-box" key={key}>
            <button type="button" className="coc-char-roll" title={`Rolar ${label} · Difícil ${half(value)} · Extremo ${fifth(value)}`} onClick={() => void rollCheck(`${label} (${abbr})`, value)}>
              <span className="coc-char-label">{abbr}</span>
            </button>
            {editMode
              ? <input className="coc-char-input" aria-label={`Valor de ${label}`} inputMode="numeric" value={characteristics[key] ?? ''} onChange={e => setPath(`characteristics.${key}`, e.target.value === '' ? '' : Number(e.target.value))} />
              : <strong className="coc-char-val">{value}</strong>}
            <span className="coc-char-halves">{half(value)} · {fifth(value)}</span>
          </div>
        })}
        <div className="coc-char-box coc-char-luck">
          <button type="button" className="coc-char-roll" title="Rolar Sorte" onClick={() => void rollCheck('Sorte', toInt(draft.luck))}><span className="coc-char-label">Sorte</span></button>
          {editMode
            ? <input className="coc-char-input" aria-label="Sorte" inputMode="numeric" value={draft.luck ?? ''} onChange={e => setPath('luck', e.target.value)} />
            : <strong className="coc-char-val">{toInt(draft.luck)}</strong>}
          <span className="coc-char-halves">{half(toInt(draft.luck))} · {fifth(toInt(draft.luck))}</span>
        </div>
      </div>

      {/* PV / Sanidade / PM (sempre visíveis) */}
      <div className="coc-vitals">
        <div className="coc-vital">
          <span className="coc-vital-label">Pontos de Vida</span>
          <div className="coc-vital-value"><input inputMode="numeric" value={draft.status?.hpCurrent ?? ''} placeholder={String(derived.hp)} onChange={e => setPath('status.hpCurrent', e.target.value)} /><em>/</em><strong>{derived.hp}</strong></div>
          <div className="coc-vital-flags">
            <label><input type="checkbox" checked={Boolean(draft.status?.majorWound)} onChange={e => setPath('status.majorWound', e.target.checked)} />Fer. grave</label>
            <label><input type="checkbox" checked={Boolean(draft.status?.unconscious)} onChange={e => setPath('status.unconscious', e.target.checked)} />Inconsc.</label>
            <label><input type="checkbox" checked={Boolean(draft.status?.dying)} onChange={e => setPath('status.dying', e.target.checked)} />Morrendo</label>
          </div>
        </div>
        <div className="coc-vital coc-vital-san">
          <span className="coc-vital-label">Sanidade</span>
          <div className="coc-vital-value"><input inputMode="numeric" value={draft.status?.sanCurrent ?? ''} placeholder={String(derived.sanStart)} onChange={e => setPath('status.sanCurrent', e.target.value)} /><em>/</em><strong>{derived.sanMax}</strong></div>
          <div className="coc-vital-flags">
            <label><input type="checkbox" checked={Boolean(draft.status?.tempInsane)} onChange={e => setPath('status.tempInsane', e.target.checked)} />Insan. temp.</label>
            <label><input type="checkbox" checked={Boolean(draft.status?.indefInsane)} onChange={e => setPath('status.indefInsane', e.target.checked)} />Insan. indef.</label>
          </div>
        </div>
        <div className="coc-vital">
          <span className="coc-vital-label">Pontos de Magia</span>
          <div className="coc-vital-value"><input inputMode="numeric" value={draft.status?.mpCurrent ?? ''} placeholder={String(derived.mp)} onChange={e => setPath('status.mpCurrent', e.target.value)} /><em>/</em><strong>{derived.mp}</strong></div>
          <div className="coc-vital-extra">
            <span>Desloc. <strong>{derived.mov}</strong></span>
            <span>BD <strong>{derived.db}</strong></span>
            <span>Físico <strong>{derived.build >= 0 ? `+${derived.build}` : derived.build}</strong></span>
          </div>
        </div>
      </div>

      {/* Abas */}
      <nav className="coc-tabs" aria-label="Seções da ficha">
        <button type="button" className={tab === 'skills' ? 'active' : ''} onClick={() => setTab('skills')}>Perícias</button>
        <button type="button" className={tab === 'combat' ? 'active' : ''} onClick={() => setTab('combat')}>Combate</button>
        <button type="button" className={tab === 'spells' ? 'active' : ''} onClick={() => setTab('spells')}>Magias</button>
        <button type="button" className={tab === 'possessions' ? 'active' : ''} onClick={() => setTab('possessions')}>Posses</button>
        <button type="button" className={tab === 'backstory' ? 'active' : ''} onClick={() => setTab('backstory')}>Histórico</button>
      </nav>

      <div className="coc-tab-content">
        {tab === 'skills' && <div className="coc-skills-page">
          <div className="coc-skills-general">
            <h3 className="coc-section-title">Perícias</h3>
            <div className="coc-skills-columns">
              {generalSkills.map(s => renderSkillRow(s.name))}
            </div>
          </div>
          <div className="coc-cat-grid">
            {SKILL_CATEGORIES.map(cat => <section className="coc-cat-box" key={cat.key}>
              <header className="coc-cat-head">
                <h4>{cat.label}</h4>
                {editMode && <button type="button" className="coc-cat-add" title={`Adicionar especialização de ${cat.label}`} aria-label={`Adicionar especialização de ${cat.label}`} onClick={() => addSpecSkill(cat.key)}>+</button>}
              </header>
              <div className="coc-cat-rows">
                {defaultSkillsByCat(cat.key).map(s => renderSkillRow(s.name))}
                {customByCat(cat.key).map(c => renderSkillRow(null, c.index))}
                {!defaultSkillsByCat(cat.key).length && !customByCat(cat.key).length && <p className="coc-muted">— use o + para adicionar</p>}
              </div>
            </section>)}
            <section className="coc-cat-box">
              <header className="coc-cat-head">
                <h4>Adicional</h4>
                {editMode && <button type="button" className="coc-cat-add" title="Adicionar perícia adicional" aria-label="Adicionar perícia adicional" onClick={() => addSpecSkill('general')}>+</button>}
              </header>
              <div className="coc-cat-rows">
                {customGeneral.map(c => renderSkillRow(null, c.index))}
                {!customGeneral.length && <p className="coc-muted">— use o + para adicionar</p>}
              </div>
            </section>
          </div>
        </div>}

        {tab === 'combat' && <div className="coc-combat">
          <section className="coc-section coc-combat-skills">
            <h3 className="coc-section-title">Perícias de combate</h3>
            <div className="coc-combat-skill-row">
              {combatSkillNames.map(skillName => renderCombatChip(skillName))}
              {customFighting.map(c => renderCombatChip(c.skill.name, c.index))}
              {customFirearms.map(c => renderCombatChip(c.skill.name, c.index))}
            </div>
            {editMode && <div className="coc-add-combat">
              <input aria-label="Nova perícia de combate" placeholder="Nova perícia de combate (ex.: Lutar (Espada), Armas de Fogo (SMG))" value={combatSkillName} onChange={e => setCombatSkillName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCombatSkill() } }} />
              <select aria-label="Categoria" value={combatSkillCat} onChange={e => setCombatSkillCat(e.target.value as 'fighting' | 'firearms')}>
                <option value="firearms">Arma de Fogo</option>
                <option value="fighting">Luta</option>
              </select>
              <button type="button" onClick={addCombatSkill}>+ Adicionar perícia de combate</button>
            </div>}
          </section>

          <section className="coc-section coc-weapons">
            <header className="coc-section-head"><h3 className="coc-section-title">Armas</h3><button type="button" className="coc-add-btn" onClick={() => setWeaponEditor({ index: null, weapon: { name: '', skill: '', damage: '', range: '', attacks: '', ammo: '', malfunction: '' } })}>+ Adicionar arma</button></header>
            {weaponEditor && <section className="coc-editor" onClick={e => e.stopPropagation()}>
              <div className="coc-editor-row">
                <label><span>Nome</span><input value={weaponEditor.weapon.name || ''} onChange={e => setWeaponEditor({ ...weaponEditor, weapon: { ...weaponEditor.weapon, name: e.target.value } })} placeholder="ex.: Revólver .38" /></label>
                <label><span>Perícia %</span><input inputMode="numeric" value={weaponEditor.weapon.skill || ''} onChange={e => setWeaponEditor({ ...weaponEditor, weapon: { ...weaponEditor.weapon, skill: e.target.value } })} placeholder="ex.: 45" /></label>
              </div>
              <div className="coc-editor-row">
                <label><span>Dano</span><input value={weaponEditor.weapon.damage || ''} onChange={e => setWeaponEditor({ ...weaponEditor, weapon: { ...weaponEditor.weapon, damage: e.target.value } })} placeholder="ex.: 1d10 ou 1d3+BD" /></label>
                <label><span>Alcance</span><input value={weaponEditor.weapon.range || ''} onChange={e => setWeaponEditor({ ...weaponEditor, weapon: { ...weaponEditor.weapon, range: e.target.value } })} placeholder="ex.: 15 m" /></label>
              </div>
              <div className="coc-editor-row">
                <label><span>Ataques</span><input value={weaponEditor.weapon.attacks || ''} onChange={e => setWeaponEditor({ ...weaponEditor, weapon: { ...weaponEditor.weapon, attacks: e.target.value } })} placeholder="ex.: 1" /></label>
                <label><span>Munição</span><input value={weaponEditor.weapon.ammo || ''} onChange={e => setWeaponEditor({ ...weaponEditor, weapon: { ...weaponEditor.weapon, ammo: e.target.value } })} placeholder="ex.: 6" /></label>
                <label><span>Falha</span><input value={weaponEditor.weapon.malfunction || ''} onChange={e => setWeaponEditor({ ...weaponEditor, weapon: { ...weaponEditor.weapon, malfunction: e.target.value } })} placeholder="ex.: 100" /></label>
              </div>
              <div className="coc-editor-actions"><button type="button" onClick={() => setWeaponEditor(null)}>Cancelar</button><button type="button" className="primary" onClick={saveWeaponEditor}>Pronto</button></div>
            </section>}
            <div className="coc-weapon-heading"><span>Arma</span><span>%</span><span>Dano</span><span>Alcance</span><span>Atq</span><span>Mun.</span><span>Falha</span><span></span></div>
            {weapons.map((weapon: any, index: number) => <div className="coc-weapon-row" key={weapon.id || index}>
              <button type="button" className="coc-weapon-roll" title="Rolar ataque (perícia)" onClick={() => void rollCheck(weapon.name || 'Arma', toInt(weapon.skill || skillValue('Lutar (Briga)')))}>{weapon.name || 'Arma'}</button>
              <span>{weapon.skill || '—'}</span>
              <button type="button" className="coc-weapon-damage" title="Rolar dano" onClick={() => void rollDamage(weapon.name || 'Arma', String(weapon.damage || '').replace(/\s*\+?\s*bd/i, ''), /bd/i.test(String(weapon.damage || '')) ? derived.db : '')}>{weapon.damage || '—'}</button>
              <span>{weapon.range || '—'}</span>
              <span>{weapon.attacks || '—'}</span>
              <span>{weapon.ammo || '—'}</span>
              <span>{weapon.malfunction || '—'}</span>
              <div className="coc-weapon-actions">
                <button type="button" onClick={() => setWeaponEditor({ index, weapon: { ...weapon } })} aria-label={`Editar ${weapon.name || 'arma'}`}>Editar</button>
                <button type="button" className="coc-skill-delete" onClick={() => removeArrayItem('weapons', index)} aria-label={`Excluir ${weapon.name || 'arma'}`}>✕</button>
              </div>
            </div>)}
            {!weapons.length && <p className="coc-muted">Nenhuma arma cadastrada.</p>}
          </section>
        </div>}

        {tab === 'spells' && <div className="coc-spells">
          <section className="coc-section">
            <header className="coc-section-head"><h3 className="coc-section-title">Magias & Feitiços do Mito</h3><button type="button" className="coc-add-btn" onClick={() => setSpellEditor({ index: null, spell: { name: '', cost: '', description: '' } })}>+ Adicionar magia</button></header>
            {spellEditor && <section className="coc-editor" onClick={e => e.stopPropagation()}>
              <div className="coc-editor-row">
                <label><span>Nome</span><input value={spellEditor.spell.name || ''} onChange={e => setSpellEditor({ ...spellEditor, spell: { ...spellEditor.spell, name: e.target.value } })} placeholder="ex.: Contatar Entidade" /></label>
                <label><span>Custo (PM/SAN)</span><input value={spellEditor.spell.cost || ''} onChange={e => setSpellEditor({ ...spellEditor, spell: { ...spellEditor.spell, cost: e.target.value } })} placeholder="ex.: 1d10 PM / 1d6 SAN" /></label>
              </div>
              <label className="coc-editor-full"><span>Descrição</span><textarea value={spellEditor.spell.description || ''} onChange={e => setSpellEditor({ ...spellEditor, spell: { ...spellEditor.spell, description: e.target.value } })} /></label>
              <div className="coc-editor-actions"><button type="button" onClick={() => setSpellEditor(null)}>Cancelar</button><button type="button" className="primary" onClick={saveSpellEditor}>Pronto</button></div>
            </section>}
            {spells.map((spell: any, index: number) => <div className="coc-spell-row" key={spell.id || index}>
              <button type="button" className="coc-spell-send" title="Enviar ao chat" onClick={() => void onRoll(`${character.name} — Magia: ${spell.name || 'Sem nome'}${spell.cost ? `\nCusto: ${spell.cost}` : ''}${spell.description ? `\n${spell.description}` : ''}`, undefined, 'card')}>
                <strong>{spell.name || 'Magia sem nome'}</strong>{spell.cost && <small>{spell.cost}</small>}
              </button>
              {spell.description && <p>{spell.description}</p>}
              <div className="coc-spell-actions">
                <button type="button" onClick={() => setSpellEditor({ index, spell: { ...spell } })}>Editar</button>
                <button type="button" className="coc-skill-delete" onClick={() => setDraft(current => ({ ...current, spells: (current.spells || []).filter((_: any, i: number) => i !== index) }))} aria-label={`Excluir ${spell.name || 'magia'}`}>✕</button>
              </div>
            </div>)}
            {!spells.length && <p className="coc-muted">Nenhuma magia cadastrada.</p>}
          </section>
        </div>}

        {tab === 'possessions' && <div className="coc-possessions">
          <section className="coc-section">
            <header className="coc-section-head"><h3 className="coc-section-title">Equipamento & Posses</h3><button type="button" className="coc-add-btn" onClick={() => setDraft(current => ({ ...current, gear: [...(current.gear || []), { id: crypto.randomUUID(), name: '', notes: '' }] }))}>+ Adicionar item</button></header>
            {(draft.gear || []).map((item: any, index: number) => <div className="coc-gear-row" key={item.id || index}>
              <input aria-label="Item" placeholder="Item" value={item.name || ''} onChange={e => updateArrayItem('gear', index, 'name', e.target.value)} />
              <input aria-label="Observações" placeholder="Observações" value={item.notes || ''} onChange={e => updateArrayItem('gear', index, 'notes', e.target.value)} />
              <button type="button" className="coc-skill-delete" onClick={() => removeArrayItem('gear', index)} aria-label={`Excluir ${item.name || 'item'}`}>✕</button>
            </div>)}
            {!draft.gear?.length && <p className="coc-muted">Nenhum item cadastrado.</p>}
          </section>
          <section className="coc-section">
            <h3 className="coc-section-title">Dinheiro & Patrimônio</h3>
            <div className="coc-cash-row">
              <label><span>Nível de gastos</span><input value={draft.cash?.spendingLevel || ''} onChange={e => setPath('cash.spendingLevel', e.target.value)} /></label>
              <label><span>Dinheiro</span><input value={draft.cash?.cash || ''} onChange={e => setPath('cash.cash', e.target.value)} /></label>
              <label><span>Patrimônio</span><input value={draft.cash?.assets || ''} onChange={e => setPath('cash.assets', e.target.value)} /></label>
            </div>
          </section>
        </div>}

        {tab === 'backstory' && <div className="coc-bio">
          <div className="coc-bio-portrait">
            {portraitUrl ? <div className="coc-portrait-img"><img src={portraitUrl} alt={`Retrato de ${name}`} /></div> : <div className="coc-portrait-img coc-portrait-empty">Retrato do investigador</div>}
            <label className="coc-portrait-url"><span>URL do retrato</span><input value={portraitUrl} onChange={e => setPortraitUrl(e.target.value)} /></label>
          </div>
          <div className="coc-bio-grid">
            {([
              ['description', 'Descrição pessoal'],
              ['ideology', 'Ideologia & crenças'],
              ['significantPeople', 'Pessoas importantes'],
              ['meaningfulLocations', 'Locais significativos'],
              ['treasuredPossessions', 'Bens preciosos'],
              ['traits', 'Traços'],
              ['injuries', 'Ferimentos & cicatrizes'],
              ['phobias', 'Fobias & manias'],
              ['arcaneTomes', 'Tomos arcanos, feitiços & artefatos'],
              ['encounters', 'Encontros com entidades estranhas'],
            ] as const).map(([key, label]) => <label className="coc-writing-box" key={key}><span>{label}</span><textarea value={draft.backstory?.[key] || ''} onChange={e => setPath(`backstory.${key}`, e.target.value)} /></label>)}
            <label className="coc-writing-box"><span>Notas</span><textarea value={draft.notes || ''} onChange={e => setPath('notes', e.target.value)} /></label>
            <label className="coc-writing-box"><span>Descrição básica</span><textarea value={description} onChange={e => setDescription(e.target.value)} /></label>
          </div>
        </div>}
      </div>

      {floating && <>
        <button type="button" className="sheet-resize-edge sheet-resize-n" aria-label="Redimensionar pela borda superior" onPointerDown={event => startSheetResize(event, 'n')} onPointerMove={moveSheetResize} onPointerUp={() => { resizeRef.current = null }} />
        <button type="button" className="sheet-resize-edge sheet-resize-s" aria-label="Redimensionar pela borda inferior" onPointerDown={event => startSheetResize(event, 's')} onPointerMove={moveSheetResize} onPointerUp={() => { resizeRef.current = null }} />
        <button type="button" className="sheet-resize-edge sheet-resize-w" aria-label="Redimensionar pela borda esquerda" onPointerDown={event => startSheetResize(event, 'w')} onPointerMove={moveSheetResize} onPointerUp={() => { resizeRef.current = null }} />
        <button type="button" className="sheet-resize-edge sheet-resize-e" aria-label="Redimensionar pela borda direita" onPointerDown={event => startSheetResize(event, 'e')} onPointerMove={moveSheetResize} onPointerUp={() => { resizeRef.current = null }} />
        <button type="button" className="sheet-resize-corner sheet-resize-nw" aria-label="Redimensionar canto superior esquerdo" onPointerDown={event => startSheetResize(event, 'nw')} onPointerMove={moveSheetResize} onPointerUp={() => { resizeRef.current = null }} />
        <button type="button" className="sheet-resize-corner sheet-resize-ne" aria-label="Redimensionar canto superior direito" onPointerDown={event => startSheetResize(event, 'ne')} onPointerMove={moveSheetResize} onPointerUp={() => { resizeRef.current = null }} />
        <button type="button" className="sheet-resize-corner sheet-resize-sw" aria-label="Redimensionar canto inferior esquerdo" onPointerDown={event => startSheetResize(event, 'sw')} onPointerMove={moveSheetResize} onPointerUp={() => { resizeRef.current = null }} />
        <button type="button" className="sheet-resize-corner sheet-resize-se" aria-label="Redimensionar canto inferior direito" onPointerDown={event => startSheetResize(event, 'se')} onPointerMove={moveSheetResize} onPointerUp={() => { resizeRef.current = null }} />
      </>}
    </form>
  </div>
}

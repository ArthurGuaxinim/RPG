import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, PointerEvent as ReactPointerEvent } from 'react'
import {
  calculateAttributeModifier,
  calculateEffectiveAttribute,
  calculateInitiative,
  calculatePassivePerception,
  calculateProficiency,
  calculateSavingThrow,
  calculateSkill,
  getCharacterLevel,
  adjustResourceCount,
  normalizeLongRestDice,
  recoverResources,
  updateResourceCount,
} from './rules/dnd'
import type { AttributeKey, DiceRollResult } from './rules/dnd'

export type CharacterSheetData = Record<string, any>

type Props = {
  character: {
    id:string
    name:string
    description:string
    portraitUrl?:string
    ownerUserId:string
    data:CharacterSheetData
    updatedAt?:string
  }
  busy:boolean
  canDelete:boolean
  canManageDeathSaves?:boolean
  onClose:()=>void
  onDelete:()=>void
  onSave:(payload:{name:string;description:string;portraitUrl:string|null;data:CharacterSheetData})=>Promise<{ok:boolean;conflict?:boolean;message?:string;updatedAt?:string}>
  onRoll:(message:string,details?:CharacterRollDetails,messageType?:'card')=>Promise<CharacterRollDetails|void>
  floating?:boolean
  campaignId?:string
}

export type CharacterRollDetails = {
  characterSheetId?:string
  name:string
  rollType:string
  diceExpression:string
  rolls:number[]
  alternateRolls:number[]
  discardedRolls?:number[]
  formula?:string
  naturalRoll?:number|null
  natural1?:boolean
  natural20?:boolean
  attribute?:string
  proficiencyBonus?:number|null
  serverManagedHp?:ServerManagedHp
  modifiers:{label:string;value:number}[]
  total:number
  mode:string
}

export type ServerManagedHp = {
  characterSheetId:string
  updatedAt:string
  currentHp:number|null
  hitDice:number|null
  deathSuccesses:number|null
  deathFailures:number|null
  deathState:string|null
  recoveredHp:number|null
}

type AuthoritativeDiceRoll = DiceRollResult & {
  serverManagedHp?:ServerManagedHp
}

const attributes = [
  ['strength','Força','FOR'],
  ['dexterity','Destreza','DES'],
  ['constitution','Constituição','CON'],
  ['intelligence','Inteligência','INT'],
  ['wisdom','Sabedoria','SAB'],
  ['charisma','Carisma','CAR'],
] as const

const attributeNames = {
  strength:'Força', dexterity:'Destreza', constitution:'Constituição',
  intelligence:'Inteligência', wisdom:'Sabedoria', charisma:'Carisma',
}

const skills: [string,string,keyof typeof attributeNames][] = [
  ['Acrobacia','Destreza','dexterity'],['Arcanismo','Inteligência','intelligence'],
  ['Atletismo','Força','strength'],['Atuação','Carisma','charisma'],
  ['Enganação','Carisma','charisma'],['Furtividade','Destreza','dexterity'],
  ['História','Inteligência','intelligence'],['Intimidação','Carisma','charisma'],
  ['Intuição','Sabedoria','wisdom'],['Investigação','Inteligência','intelligence'],
  ['Lidar com animais','Sabedoria','wisdom'],['Medicina','Sabedoria','wisdom'],
  ['Natureza','Inteligência','intelligence'],['Percepção','Sabedoria','wisdom'],
  ['Persuasão','Carisma','charisma'],['Prestidigitação','Destreza','dexterity'],
  ['Religião','Inteligência','intelligence'],['Sobrevivência','Sabedoria','wisdom'],
]

// Condições/status padrão de D&D 5e (importado do Encounter-Hub).
const conditions: [string,string][] = [
  ['blinded','Cego'],['charmed','Enfeitiçado'],['deafened','Surdo'],
  ['frightened','Amedrontado'],['grappled','Agarrado'],['incapacitated','Incapacitado'],
  ['invisible','Invisível'],['paralyzed','Paralisado'],['petrified','Petrificado'],
  ['poisoned','Envenenado'],['prone','Caído'],['restrained','Impedido'],
  ['stunned','Atordoado'],['unconscious','Inconsciente'],
]

function downloadTextFile(filename:string,text:string) {
  const file=new Blob([text],{type:'text/plain;charset=utf-8'})
  const url=URL.createObjectURL(file)
  const link=document.createElement('a')
  link.href=url
  link.download=filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

// Gera um resumo em texto da ficha (para "Baixar .txt"), lendo o modelo de
// dados do COTVRPG e usando os cálculos oficiais.
function sheetToText(name:string,data:CharacterSheetData):string {
  const mod=(key:AttributeKey)=>calculateAttributeModifier(calculateEffectiveAttribute(data,key).effectiveValue)
  const fmt=(value:number)=>value>=0?`+${value}`:`${value}`
  const activeConditions=conditions.filter(([key])=>Array.isArray(data.conditions)&&data.conditions.includes(key)).map(([,label])=>label)
  const lines=[
    'COTV RPG — FICHA DE PERSONAGEM (D&D 5e)','',
    `Personagem: ${name}`,
    `Classe: ${data.header?.className||data.header?.classAndLevel||''}   Nível: ${getCharacterLevel(data)}`,
    `Raça: ${data.header?.race||''}   Antecedente: ${data.header?.background||''}`,
    `Tendência: ${data.header?.alignment||''}   XP: ${data.header?.xp||''}`,'',
    `CA ${data.armorClass||'-'}   Iniciativa ${fmt(calculateInitiative(data).effectiveValue)}   Deslocamento ${data.speed||'-'}`,
    `PV ${data.hp?.current||'-'}/${data.hp?.max||'-'} (+${data.hp?.temporary||0} temp)   Dados de vida ${data.hp?.hitDice||'-'}/${data.hp?.hitDiceTotal||'-'} ${data.hp?.hitDiceType||''}`,
    `Bônus de proficiência ${fmt(calculateProficiency(data).effectiveValue)}   Percepção passiva ${calculatePassivePerception(data).effectiveValue}`,
    data.jackOfAllTrades?'Pau para toda obra: sim':'', '',
    'ATRIBUTOS',
    ...attributes.map(([key,label])=>`${label}: ${calculateEffectiveAttribute(data,key as AttributeKey).effectiveValue} (${fmt(mod(key as AttributeKey))})   salvaguarda ${fmt(calculateSavingThrow(data,key as AttributeKey).effectiveValue)}`),
    '','PERÍCIAS',
    ...skills.map(([skillName,,attr])=>`${skillName}: ${fmt(calculateSkill(data,skillName,attr).effectiveValue)}`),
    '','CONDIÇÕES', activeConditions.length?activeConditions.join(', '):'Nenhuma',
    '','ATAQUES',
    ...(Array.isArray(data.attacks)?data.attacks:[]).map((a:any)=>`${a.name||'Ataque'}: ${fmt(computeAttackBonus(data,a))} ${a.damage||''}${a.damageAttribute?` + ${a.damageAttribute}`:''} ${a.damageType||''}`.trim()),
    '','INVENTÁRIO',
    ...(Array.isArray(data.inventory)?data.inventory:[]).map((item:any)=>`${item.quantity||1}x ${item.name||''}`),
    `Moedas: PC ${data.coins?.pc||0}  PP ${data.coins?.pp||0}  PE ${data.coins?.pe||0}  PO ${data.coins?.po||0}  PL ${data.coins?.pl||0}`,
    '','HISTÓRIA', data.bio?.history||'',
  ]
  return lines.filter(line=>line!=='').join('\n')
}

export function createDefaultSheetData(): CharacterSheetData {
  return {
    header:{classAndLevel:'',background:'',playerName:'',race:'',alignment:'',xp:'',className:'',subclass:'',level:'',subrace:'',creatureType:''},
    attributes:Object.fromEntries(attributes.map(([key])=>[key,{value:10,aux:'',override:false}])),
    savingThrows:Object.fromEntries(attributes.map(([key])=>[key,{bonus:0,proficient:false,override:false}])),
    skills:Object.fromEntries(skills.map(([name,,attr])=>[name,{bonus:0,proficient:false,attribute:attr,override:false}])),
    inspiration:false, proficiencyBonus:'', armorClass:'', initiative:0, speed:'',
    jackOfAllTrades:false, conditions:[],
    hp:{max:'',current:'',temporary:'',hitDice:'',hitDiceTotal:'',hitDiceType:'d8',deathSuccesses:0,deathFailures:0},
    attacks:[], inventory:[], coins:{pc:'',pp:'',pe:'',po:'',pl:''},
    narrative:{traits:'',ideals:'',bonds:'',flaws:'',otherProficiencies:'',languages:'',customProficiencies:'',equipment:'',features:'',notes:''},
    featureEntries:[],
    resources:[],
    customProficiencyEntries:[],
    languageEntries:[],
    rests:{short:null,long:null},
    passivePerception: '',
    bio:{appearance:'',allies:'',characterTraits:'',history:'',additional:''},
    spells:{spellcastingAbility:'',spellSaveDC:'',spellAttackBonus:'',cantrips:[], levels:Array.from({length:9},(_,i)=>({level:i+1,total:'',used:'',spells:[]}))},
    overrides:{},
  }
}

function mergeDefaultData(data: CharacterSheetData = {}): CharacterSheetData {
  const defaults=createDefaultSheetData()
  return {
    ...defaults,
    ...data,
    attacks:Array.isArray(data.attacks)?data.attacks:[],
    inventory:Array.isArray(data.inventory)?data.inventory:[],
    featureEntries:Array.isArray(data.featureEntries)?data.featureEntries:[],
    resources:Array.isArray(data.resources)?data.resources:[],
    customProficiencyEntries:Array.isArray(data.customProficiencyEntries)?data.customProficiencyEntries:[],
    languageEntries:Array.isArray(data.languageEntries)?data.languageEntries:[],
    conditions:Array.isArray(data.conditions)?data.conditions:[],
    jackOfAllTrades:Boolean(data.jackOfAllTrades),
    header:{...defaults.header,...data.header},
    attributes:{...defaults.attributes,...data.attributes},
    savingThrows:{...defaults.savingThrows,...data.savingThrows},
    skills:{...defaults.skills,...data.skills},
    hp:{...defaults.hp,...data.hp},
    narrative:{...defaults.narrative,...data.narrative},
    coins:{...defaults.coins,...data.coins},
    rests:{...defaults.rests,...data.rests},
    bio:{...defaults.bio,...data.bio},
    spells:{
      ...defaults.spells,...data.spells,
      levels:data.spells?.levels?.length ? data.spells.levels : defaults.spells.levels,
    },
  }
}

function normalizeSpell(spell:CharacterSheetData) {
  return {
    name:'',school:'',ritual:false,castingTime:'',range:'',target:'',
    concentration:false,duration:'',
    castingAbility:'',innate:'',output:'FICHA DE MAGIA',description:'',
    attack:'',attribute:'',proficient:false,attackBonus:'',damageDice:'',damageAttribute:'',
    damageType:'',critical:'',additionalDamage:'',save:'',saveEffect:'',
    higherLevels:'',className:'',type:'',roll:'',...spell,
    components:{v:false,s:false,m:false,material:'',...(spell.components||{})},
  }
}

function formatSpellDescription(characterName:string,spell:CharacterSheetData,level?:number,spellSaveDC?:string):string {
  const normalized=normalizeSpell(spell)
  const components=['v','s','m'].filter(key=>normalized.components?.[key]).map(key=>key.toUpperCase())
  if(normalized.components?.m&&normalized.components.material)components.push(`M: ${normalized.components.material}`)
  const lines=[
    'FICHA DE MAGIA',
    `Personagem: ${characterName}`,
    `Nome: ${normalized.name||'Magia sem nome'}`,
  ]
  if(level!=null)lines.push(`Nível: ${level===0?'Truque':`${level}º nível`}`)
  if(normalized.school)lines.push(`Escola: ${normalized.school}`)
  if(normalized.castingTime)lines.push(`Tempo de conjuração: ${normalized.castingTime}`)
  if(normalized.range)lines.push(`Alcance: ${normalized.range}`)
  if(normalized.target)lines.push(`Alvo: ${normalized.target}`)
  if(components.length)lines.push(`Componentes: ${components.join(', ')}`)
  if(normalized.duration)lines.push(`Duração: ${normalized.duration}`)
  if(normalized.concentration)lines.push('Concentração: Sim')
  if(normalized.ritual)lines.push('Ritual: Sim')
  if(normalized.castingAbility)lines.push(`Atributo de conjuração: ${normalized.castingAbility}`)
  if(normalized.innate)lines.push(`Inato: ${normalized.innate}`)
  if(normalized.className)lines.push(`Classe: ${normalized.className}`)
  if(normalized.type)lines.push(`Tipo: ${normalized.type}`)
  if(normalized.higherLevels)lines.push(`Em níveis superiores: ${normalized.higherLevels}`)
  if(normalized.attack)lines.push(`Ataque: ${normalized.attack}`)
  if(normalized.attribute)lines.push(`Atributo do ataque: ${normalized.attribute}`)
  if(normalized.proficient)lines.push('Proficiência: Sim')
  if(normalized.attackBonus)lines.push(`Bônus de ataque: ${normalized.attackBonus}`)
  if(normalized.damageDice)lines.push(`Dano: ${normalized.damageDice}${normalized.damageAttribute?` + ${normalized.damageAttribute}`:''}${normalized.damageType?` (${normalized.damageType})`:''}`)
  if(normalized.critical)lines.push(`Crítico: ${normalized.critical}`)
  if(normalized.additionalDamage)lines.push(`Dano adicional: ${normalized.additionalDamage}`)
  if(normalized.save){
    const saveText=/\d/.test(normalized.save)||!spellSaveDC
      ? normalized.save
      : `CD ${spellSaveDC} (${normalized.save})`
    lines.push(`CD/salvaguarda: ${saveText}${normalized.saveEffect?` — ${normalized.saveEffect}`:''}`)
  }
  if(normalized.roll)lines.push(`Rolagem: ${normalized.roll}`)
  lines.push('Descrição:', normalized.description||'Sem descrição cadastrada.')
  return lines.join('\n')
}

function SpellEditor({spell,onChange,onDone,onCancel}:{spell:CharacterSheetData;onChange:(spell:CharacterSheetData)=>void;onDone:()=>void;onCancel:()=>void}) {
  const field=(key:string,label:string)=><label className="spell-edit-field"><span>{label}</span><input value={spell[key]??''} onChange={event=>onChange({...spell,[key]:event.target.value})}/></label>
  const toggle=(key:string,label:string)=><label className="spell-edit-check"><input type="checkbox" checked={Boolean(spell[key])} onChange={event=>onChange({...spell,[key]:event.target.checked})}/>{label}</label>
  return <section className="spell-editor" onClick={event=>event.stopPropagation()}>
    {field('name','Nome')}
    <div className="spell-edit-line">{field('school','Escola')}{toggle('ritual','Ritual')}</div>
    {field('castingTime','Tempo de conjuração')}
    {field('range','Alcance')}
    {field('target','Alvo')}
    <div className="spell-components">
      <span>Componentes</span>
      {(['v','s','m'] as const).map(key=><label key={key}><input type="checkbox" checked={Boolean(spell.components?.[key])} onChange={event=>onChange({...spell,components:{...spell.components,[key]:event.target.checked}})}/>{key.toUpperCase()}</label>)}
      {spell.components?.m&&<input aria-label="Componente material" placeholder="Material" value={spell.components.material||''} onChange={event=>onChange({...spell,components:{...spell.components,material:event.target.value}})}/>}
    </div>
    {toggle('concentration','Concentração')}
    {field('duration','Duração')}
    {field('castingAbility','Atributo de conjuração')}
    {field('innate','Inato')}
    <label className="spell-edit-field"><span>Saída</span><select value={spell.output==='Ataque'?'Ataque':'FICHA DE MAGIA'} onChange={event=>onChange({...spell,output:event.target.value})}><option value="FICHA DE MAGIA">Ficha de magia</option><option value="Ataque">Ataque</option></select></label>
    {spell.output==='Ataque'&&<div className="spell-attack-editor">
      {field('attack','Ataque')}
      <div className="spell-edit-line">
        <label className="spell-edit-field"><span>Atributo utilizado</span><select value={spell.attribute||''} onChange={event=>onChange({...spell,attribute:event.target.value})}><option value="">-</option><option value="FOR">FOR</option><option value="DES">DES</option><option value="CON">CON</option><option value="INT">INT</option><option value="SAB">SAB</option><option value="CAR">CAR</option></select></label>
        <label className="spell-edit-check"><input type="checkbox" checked={Boolean(spell.proficient)} onChange={event=>onChange({...spell,proficient:event.target.checked})}/>Proficiência</label>
      </div>
      {field('range','Alcance')}
      {field('attackBonus','Bônus de ataque')}
      <div className="spell-edit-line">{field('damageDice','Dano e dados')}{field('damageAttribute','Atributo adicional ao dano')}</div>
      {field('damageType','Tipo de dano')}
      {field('critical','Crítico')}
      {field('additionalDamage','Dano adicional')}
      {field('save','Salvaguarda')}
      {field('saveEffect','Efeito em caso de salvaguarda')}
    </div>}
    <label className="spell-edit-field"><span>Descrição</span><textarea value={spell.description||''} onChange={event=>onChange({...spell,description:event.target.value})}/></label>
    <label className="spell-edit-field"><span>Em níveis superiores</span><textarea value={spell.higherLevels||''} onChange={event=>onChange({...spell,higherLevels:event.target.value})}/></label>
    <div className="spell-edit-line">{field('className','Classe')}{field('type','Tipo')}</div>
    {field('roll','Rolagem (ex.: 1d8)')}
    <div className="spell-editor-actions"><button type="button" onClick={onCancel}>Cancelar</button><button type="button" onClick={onDone}>Pronto</button></div>
  </section>
}

function SpellCard({spell,onEdit,onRemove,onRoll,onSend}:{spell:CharacterSheetData;onEdit:()=>void;onRemove:()=>void;onRoll:()=>void;onSend:()=>void}) {
  const [expanded,setExpanded]=useState(false)
  const components=['v','s','m'].filter(key=>spell.components?.[key]).map(key=>key.toUpperCase()).join(', ')
  return <article className={`saved-spell${expanded?' expanded':''}`}>
    <div className="spell-card-heading">
      <button className="saved-spell-title spell-roll-title" type="button" onClick={onRoll} title="Rolar magia">
        <span>{spell.name||'Magia sem nome'}</span>
      </button>
      {!expanded&&<div className="spell-card-quick-actions">
        <button type="button" onClick={event=>{event.stopPropagation();onEdit()}} title="Editar magia" aria-label={`Editar ${spell.name||'magia'}`}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4l11-11-4-4L4 16v4Zm9.5-13.5 4 4"/></svg>
        </button>
        <button type="button" onClick={event=>{event.stopPropagation();onSend()}} title="Enviar magia ao chat" aria-label={`Enviar ${spell.name||'magia'} ao chat`}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15a4 4 0 0 1-4 4H8l-5 3v-14a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v7Z"/></svg>
        </button>
      </div>}
      <button type="button" className="spell-expand-button" onClick={()=>setExpanded(value=>!value)} title={expanded?'Recolher magia':'Expandir magia'} aria-expanded={expanded}>{expanded?'−':'+'}</button>
    </div>
    {expanded&&<div className="saved-spell-details">
      <h4>{spell.name||'Magia sem nome'}</h4>
      {spell.school&&<p><em>{spell.school}{spell.ritual?' · Ritual':''}</em></p>}
      {spell.castingTime&&<p><strong>Tempo de Conjuração:</strong> {spell.castingTime}</p>}
      {spell.range&&<p><strong>Alcance:</strong> {spell.range}</p>}
      {spell.target&&<p><strong>Alvo:</strong> {spell.target}</p>}
      {components&&<p><strong>Componentes:</strong> {components}{spell.components?.material?` (${spell.components.material})`:''}</p>}
      {spell.concentration&&<p><strong>Concentração</strong></p>}
      {spell.duration&&<p><strong>Duração:</strong> {spell.duration}</p>}
      {spell.castingAbility&&<p><strong>Atributo de Conjuração:</strong> {spell.castingAbility}</p>}
      {spell.innate&&<p><strong>Inato:</strong> {spell.innate}</p>}
      {spell.output&&<p><strong>Saída:</strong> {spell.output}</p>}
      {spell.description&&<p><strong>Descrição:</strong><br/>{spell.description}</p>}
      {spell.higherLevels&&<p><strong>Em Níveis Superiores:</strong><br/>{spell.higherLevels}</p>}
      {(spell.className||spell.type)&&<p>{spell.className&&<><strong>Classe:</strong> {spell.className} </>}{spell.type&&<><strong>Tipo:</strong> {spell.type}</>}</p>}
      <div className="saved-spell-actions"><button type="button" onClick={onEdit}>Editar</button><button type="button" onClick={onRemove}>Remover</button><button type="button" onClick={onSend}>Enviar ao chat</button>{spell.roll&&<button type="button" onClick={onRoll}>Rolar</button>}</div>
    </div>}
  </article>
}

function ExpandableFeature({entry,onEdit,onRemove,managementOpen,onSend}:{entry:CharacterSheetData;onEdit:()=>void;onRemove:()=>void;managementOpen:boolean;onSend:()=>void}) {
  const [expanded,setExpanded]=useState(false)
  return <article className={`saved-spell saved-feature${expanded?' expanded':''}`}>
    <div className="feature-card-heading">
      <button className="saved-spell-title" type="button" onClick={()=>setExpanded(value=>!value)}>
        <span>{entry.name||'Característica sem nome'}</span><span>{expanded?'−':'+'}</span>
      </button>
      <div className="feature-card-actions">
        <button type="button" onClick={event=>{event.stopPropagation();onSend()}} title="Enviar descrição ao chat" aria-label={`Enviar ${entry.name||'característica'} ao chat`}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15a4 4 0 0 1-4 4H8l-5 3v-14a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v7Z"/></svg>
        </button>
        <button type="button" onClick={event=>{event.stopPropagation();onEdit()}} title="Editar característica" aria-label={`Editar ${entry.name||'característica'}`}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4l11-11-4-4L4 16v4Zm9.5-13.5 4 4"/></svg>
        </button>
        <button type="button" className="card-delete-button" onClick={event=>{event.stopPropagation();onRemove()}} title="Excluir característica" aria-label={`Excluir ${entry.name||'característica'}`}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m2 0-.7 12a2 2 0 0 1-2 2H8.7a2 2 0 0 1-2-2L6 7"/></svg>
        </button>
      </div>
    </div>
    {expanded&&<div className="saved-spell-details">
      {entry.type&&<p><strong>Tipo:</strong> {entry.type}</p>}
      <p>{entry.description}</p>
      {managementOpen&&<div className="saved-spell-actions"><button type="button" onClick={onRemove}>Excluir</button></div>}
    </div>}
  </article>
}

function ExpandableEntry({entry,label,onEdit,onRemove,onSend}:{entry:CharacterSheetData;label:string;onEdit:()=>void;onRemove:()=>void;onSend:()=>void}) {
  const [expanded,setExpanded]=useState(false)
  return <article className={`saved-spell saved-feature${expanded?' expanded':''}`}>
    <div className="feature-card-heading">
      <button className="saved-spell-title" type="button" onClick={()=>setExpanded(value=>!value)}>
        <span>{entry.name||label}</span><span>{expanded?'−':'+'}</span>
      </button>
      <div className="feature-card-actions">
        <button type="button" onClick={event=>{event.stopPropagation();onSend()}} title={`Enviar ${label.toLowerCase()} ao chat`} aria-label={`Enviar ${entry.name||label} ao chat`}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15a4 4 0 0 1-4 4H8l-5 3v-14a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v7Z"/></svg>
        </button>
        <button type="button" onClick={event=>{event.stopPropagation();onEdit()}} title={`Editar ${label.toLowerCase()}`} aria-label={`Editar ${entry.name||label}`}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4l11-11-4-4L4 16v4Zm9.5-13.5 4 4"/></svg>
        </button>
        <button type="button" className="card-delete-button" onClick={event=>{event.stopPropagation();onRemove()}} title={`Excluir ${label.toLowerCase()}`} aria-label={`Excluir ${entry.name||label}`}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m2 0-.7 12a2 2 0 0 1-2 2H8.7a2 2 0 0 1-2-2L6 7"/></svg>
        </button>
      </div>
    </div>
    {expanded&&<div className="saved-spell-details">
      {entry.description&&<p>{entry.description}</p>}
      <div className="saved-spell-actions"><button type="button" onClick={onRemove}>Remover</button></div>
    </div>}
  </article>
}

function EntryEditor({entry,onChange,onDone,onCancel,label}:{entry:CharacterSheetData;onChange:(entry:CharacterSheetData)=>void;onDone:()=>void;onCancel:()=>void;label:string}) {
  return <div className="feature-editor">
    <label><span>{label}</span><input value={entry.name||''} onChange={event=>onChange({...entry,name:event.target.value})}/></label>
    <label className="feature-editor-description"><span>Detalhes</span><textarea value={entry.description||''} onChange={event=>onChange({...entry,description:event.target.value})}/></label>
    <div className="saved-spell-actions"><button type="button" onClick={onCancel}>Cancelar</button><button type="button" onClick={onDone}>Pronto</button></div>
  </div>
}

function AttackEditor({attack,data,onChange,onDone,onCancel}:{attack:CharacterSheetData;data:CharacterSheetData;onChange:(attack:CharacterSheetData)=>void;onDone:()=>void;onCancel:()=>void}) {
  const field=(key:string,label:string,placeholder='',type='text')=><label className="spell-edit-field"><span>{label}</span><input type={type} placeholder={placeholder} value={attack[key]??''} onChange={event=>onChange({...attack,[key]:event.target.value})}/></label>
  const computedBonus=computeAttackBonus(data,attack)
  return <section className="spell-editor attack-editor" onClick={event=>event.stopPropagation()}>
    <div className="attack-editor-name">{field('name','Nome do ataque','ex.: Espada longa')}</div>
    <div className="attack-editor-field-row">
      <label className="spell-edit-field"><span>Atributo do ataque</span><select value={attack.attribute||''} onChange={event=>onChange({...attack,attribute:event.target.value})}><option value="">Nenhum</option><option value="FOR">Força</option><option value="DES">Destreza</option><option value="CON">Constituição</option><option value="INT">Inteligência</option><option value="SAB">Sabedoria</option><option value="CAR">Carisma</option></select></label>
      <label className="spell-edit-check"><input type="checkbox" checked={Boolean(attack.proficient)} onChange={event=>onChange({...attack,proficient:event.target.checked})}/>Proficiência</label>
    </div>
    <div className="attack-editor-field-row">{field('range','Alcance','ex.: 1,5 m ou 9/27 m')}{field('attackBonus','Bônus extra (além de atributo + proficiência)','ex.: +1')}</div>
    <p className="attack-computed-hint">Bônus de ataque total (automático): <strong>{formatSigned(computedBonus)}</strong></p>
    <div className="attack-editor-field-row">{field('attack','Tipo de ataque','ex.: Corpo a corpo')}{field('damage','Dano e dados','ex.: 1d8')}</div>
    <div className="attack-editor-field-row">{field('damageAttribute','Modificador de dano','ex.: DES ou +2')}{field('damageType','Tipo de dano','ex.: cortante')}</div>
    <div className="attack-editor-field-row">{field('additionalDamage','Dano adicional','ex.: 1d6 fogo')}{field('critical','Informações de crítico','ex.: 19-20 ou 2d8')}</div>
    <div className="attack-editor-field-row">{field('save','Salvaguarda','ex.: DES CD 15')}{field('saveEffect','Efeito em caso de salvaguarda','ex.: metade do dano')}</div>
    <label className="spell-edit-field attack-editor-description"><span>Descrição</span><textarea placeholder="Detalhes do ataque, propriedades da arma, etc." value={attack.description||''} onChange={event=>onChange({...attack,description:event.target.value})}/></label>
    <div className="spell-editor-actions attack-editor-actions"><button type="button" onClick={onCancel}>Cancelar</button><button type="button" onClick={onDone}>Pronto</button></div>
  </section>
}

function AttackCard({attack,data,onEdit,onRemove,onRoll,onRollDamage}:{attack:CharacterSheetData;data:CharacterSheetData;onEdit:()=>void;onRemove:()=>void;onRoll:()=>void;onRollDamage:()=>void}) {
  const [expanded,setExpanded]=useState(false)
  const bonus=computeAttackBonus(data,attack)
  const summary=attackDamageSummary(attack)
  return <article className={`saved-spell attack-card${expanded?' expanded':''}`}>
    <div className="attack-card-actions">
      <button className="saved-spell-title attack-roll-button" type="button" onClick={onRoll} title="Rolar ataque">
        <span className="attack-roll-bonus">{formatSigned(bonus)}</span>
        <span>{attack.name||'Ataque sem nome'}</span>
      </button>
      <button type="button" className="attack-description-toggle" onClick={()=>setExpanded(value=>!value)}>{expanded?'−':'+'}</button>
      <button type="button" className="attack-edit-button" onClick={onEdit}>Editar</button>
    </div>
    {summary&&<div className="attack-card-summary">{summary}</div>}
    {expanded&&<div className="saved-spell-details">
      {attack.attack&&<p><strong>Ataque:</strong> {attack.attack}</p>}
      {(attack.attribute||attack.proficient)&&<p><strong>Atributo:</strong> {attack.attribute||'-'} {attack.proficient?'· Proficiente':''}</p>}
      <p><strong>Bônus de ataque:</strong> {formatSigned(bonus)}</p>
      {attack.range&&<p><strong>Alcance:</strong> {attack.range}</p>}
      {attack.damage&&<p><strong>Dano:</strong> {attack.damage}{attack.damageAttribute?` + ${attack.damageAttribute}`:''}{attack.damageType?` · ${attack.damageType}`:''}</p>}
      {attack.critical&&<p><strong>Crítico:</strong> {attack.critical}</p>}
      {attack.additionalDamage&&<p><strong>Dano adicional:</strong> {attack.additionalDamage}</p>}
      {attack.save&&<p><strong>Salvaguarda:</strong> {attack.save}{attack.saveEffect?` · ${attack.saveEffect}`:''}</p>}
      {attack.description&&<p><strong>Descrição:</strong><br/>{attack.description}</p>}
      <div className="saved-spell-actions">{parseDice(String(attack.damage||''))&&<button type="button" onClick={onRollDamage}>Rolar dano</button>}<button type="button" onClick={onRemove}>Remover</button></div>
    </div>}
  </article>
}

function parseDice(expression:string) {
  const match=expression.trim().match(/^(\d*)d(\d+)(?:([+-])(\d+))?$/i)
  if(!match)return null
  const count=Number(match[1]||1)
  const sides=Number(match[2])
  if(count<1||count>100||sides<2||sides>100000)return null
  return {count,sides,bonus:Number(match[4]||0)*(match[3]==='-'?-1:1)}
}

// Abreviações usadas nos selects (FOR/DES/...) -> chave de atributo.
const attrAbbrToKey:Record<string,AttributeKey>={
  FOR:'strength',DES:'dexterity',CON:'constitution',
  INT:'intelligence',SAB:'wisdom',CAR:'charisma',
}
function formatSigned(value:number){return value>=0?`+${value}`:`${value}`}

// Bônus de ataque automático (modelo do Encounter): modificador do atributo
// escolhido + proficiência (se marcada) + o bônus extra digitado.
function computeAttackBonus(data:CharacterSheetData,attack:CharacterSheetData):number {
  const key=attrAbbrToKey[String(attack.attribute||'').toUpperCase()]
  const abilityMod=key?calculateAttributeModifier(calculateEffectiveAttribute(data,key).effectiveValue):0
  const prof=attack.proficient?calculateProficiency(data).effectiveValue:0
  const extra=Number(attack.attackBonus)||0
  return abilityMod+prof+extra
}

// Resumo de dano legível para o card (ex.: "1d8 + DES cortante").
function attackDamageSummary(attack:CharacterSheetData):string {
  if(!attack.damage&&!attack.damageType)return ''
  return `${attack.damage||''}${attack.damageAttribute?` + ${attack.damageAttribute}`:''}${attack.damageType?` ${attack.damageType}`:''}`.trim()
}

// Conjuração automática (modelo do Encounter): CD = 8 + PB + mod do atributo;
// ataque mágico = PB + mod do atributo. Aceita override manual (texto digitado).
function spellcastingAbilityKey(data:CharacterSheetData):AttributeKey|null {
  return attrAbbrToKey[String(data.spells?.spellcastingAbility||'').toUpperCase()]||null
}
function computeSpellSaveDc(data:CharacterSheetData):number|null {
  const key=spellcastingAbilityKey(data)
  if(!key)return null
  return 8+calculateProficiency(data).effectiveValue+calculateAttributeModifier(calculateEffectiveAttribute(data,key).effectiveValue)
}
function computeSpellAttackBonus(data:CharacterSheetData):number|null {
  const key=spellcastingAbilityKey(data)
  if(!key)return null
  return calculateProficiency(data).effectiveValue+calculateAttributeModifier(calculateEffectiveAttribute(data,key).effectiveValue)
}

export function CharacterSheetModal({character,busy,canDelete,canManageDeathSaves=false,onClose,onDelete,onSave,onRoll,floating=false,campaignId}:Props) {
  const [tab,setTab]=useState<'base'|'bio'|'spells'>('base')
  const [draft,setDraft]=useState(()=>mergeDefaultData(character.data))
  const [name,setName]=useState(character.name)
  const [description,setDescription]=useState(character.description||'')
  const [portraitUrl,setPortraitUrl]=useState(character.portraitUrl||'')
  const [rollFeedback,setRollFeedback]=useState('')
  const [spellEditor,setSpellEditor]=useState<{collection:'cantrips'|'level';levelIndex:number|null;index:number|null;spell:CharacterSheetData}|null>(null)
  const [featureEditor,setFeatureEditor]=useState<{index:number|null;entry:CharacterSheetData}|null>(null)
  const [attackEditor,setAttackEditor]=useState<{index:number|null;attack:CharacterSheetData}|null>(null)
  const [customProficiencyEditor,setCustomProficiencyEditor]=useState<{index:number|null;entry:CharacterSheetData}|null>(null)
  const [languageEditor,setLanguageEditor]=useState<{index:number|null;entry:CharacterSheetData}|null>(null)
  const [resourceConfigOpen,setResourceConfigOpen]=useState(false)
  const [resourceDeleteMode,setResourceDeleteMode]=useState(false)
  const [hitDiceRolling,setHitDiceRolling]=useState(false)
  const [featureManagerOpen,setFeatureManagerOpen]=useState(false)
  const [inventoryManagerOpen,setInventoryManagerOpen]=useState(false)
  const sheetRef=useRef<HTMLFormElement|null>(null)
  const hitDiceRollPendingRef=useRef(false)
  const lastServerHpUpdatedAtRef=useRef(0)
  const dragRef=useRef<{x:number;y:number;left:number;top:number}|null>(null)
  const [sheetPosition,setSheetPosition]=useState<{left:number;top:number}|null>(null)
  const [sheetSize,setSheetSize]=useState<{width:number;height:number}|null>(null)
  const resizeRef=useRef<{x:number;y:number;width:number;height:number}|null>(null)
  const [restFeedback,setRestFeedback]=useState('')
  const [audience,setAudience]=useState<'public'|'gm'>('public')
  const [rollMode,setRollMode]=useState<'advantage'|'normal'|'disadvantage'>('normal')
  const [saveState,setSaveState]=useState<'saved'|'saving'|'error'>('saved')
  const [saveError,setSaveError]=useState('')
  const saveTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null)
  const retrySaveTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null)
  const saveInFlightRef=useRef(false)
  const pendingSaveRef=useRef(false)
  const skipInitialDraftSyncRef=useRef(true)
  const remoteUpdatedAtRef=useRef(character.updatedAt||'')

  useEffect(()=>{
    if(floating)return
    const previousOverflow=document.body.style.overflow
    document.body.style.overflow='hidden'
    return ()=>{document.body.style.overflow=previousOverflow}
  },[floating])

  const setPath=(path:string,value:any)=>{
    setDraft(current=>{
      const next=structuredClone(current)
      const parts=path.split('.')
      let cursor:any=next
      for(let i=0;i<parts.length-1;i++) cursor=cursor[parts[i]]??={}
      cursor[parts.at(-1)!]=value
      return next
    })
  }

  async function saveCurrent(payload?:{name:string;description:string;portraitUrl:string|null;data:CharacterSheetData}) {
    const nextPayload=payload||{
      name:name.trim()||character.name,
      description,
      portraitUrl:portraitUrl.trim()||null,
      data:draft,
    }
    if(saveInFlightRef.current){
      if(retrySaveTimerRef.current)clearTimeout(retrySaveTimerRef.current)
      retrySaveTimerRef.current=setTimeout(()=>void saveCurrent(nextPayload),300)
      return {ok:false}
    }
    pendingSaveRef.current=false
    saveInFlightRef.current=true
    setSaveState('saving')
    setSaveError('')
    try{
      const result=await onSave(nextPayload)
      // Marca o updatedAt do nosso próprio save para que o efeito de
      // sincronização remota NÃO reinterprete esse retorno como edição externa
      // e reset o draft (o que causava um loop infinito de salvamentos).
      if(result.ok&&result.updatedAt)remoteUpdatedAtRef.current=result.updatedAt
      if(!result.ok){
        setSaveState('error')
        setSaveError(result.message||'Erro ao salvar')
        if(result.conflict)pendingSaveRef.current=false
        return result
      }
      setSaveState('saved')
      return result
    }catch{
      setSaveState('error')
      setSaveError('Erro ao salvar')
      return {ok:false,message:'Erro ao salvar'}
    }finally{
      saveInFlightRef.current=false
    }
  }

  useEffect(()=>{
    if(skipInitialDraftSyncRef.current){
      skipInitialDraftSyncRef.current=false
      return
    }
    pendingSaveRef.current=true
    setSaveState('saving')
    if(saveTimerRef.current)clearTimeout(saveTimerRef.current)
    saveTimerRef.current=setTimeout(()=>{
      void saveCurrent()
    },700)
    return ()=>{if(saveTimerRef.current)clearTimeout(saveTimerRef.current)}
  },[draft,name,description,portraitUrl])

  useEffect(()=>{
    const incoming=character.updatedAt||''
    if(!incoming||incoming===remoteUpdatedAtRef.current)return
    remoteUpdatedAtRef.current=incoming
    if(saveInFlightRef.current||pendingSaveRef.current)return
    setDraft(mergeDefaultData(character.data))
    setName(character.name)
    setDescription(character.description||'')
    setPortraitUrl(character.portraitUrl||'')
  },[character.updatedAt,character.data,character.name,character.description,character.portraitUrl])

  function applyServerManagedHp(snapshot:ServerManagedHp) {
    const updatedAt=Date.parse(snapshot.updatedAt)
    if(Number.isFinite(updatedAt)&&updatedAt<lastServerHpUpdatedAtRef.current)return
    if(Number.isFinite(updatedAt))lastServerHpUpdatedAtRef.current=updatedAt
    const hpUpdate:Record<string,any>={}
    if(snapshot.currentHp!=null)hpUpdate.current=String(snapshot.currentHp)
    if(snapshot.hitDice!=null)hpUpdate.hitDice=String(snapshot.hitDice)
    if(snapshot.deathSuccesses!=null)hpUpdate.deathSuccesses=snapshot.deathSuccesses
    if(snapshot.deathFailures!=null)hpUpdate.deathFailures=snapshot.deathFailures
    if(snapshot.deathState!=null)hpUpdate.deathState=snapshot.deathState
    setDraft(current=>({...current,hp:{...current.hp,...hpUpdate}}))
  }

  async function roll(label:string,expression:string,bonus=0,bonusLabel='Bônus configurado',rollType='Rolagem',calculationModifiers?:{label:string;value:number}[],attributeKey?:AttributeKey) {
    const parsed=parseDice(expression)
    if(!parsed){setRollFeedback(`Rolagem inválida ou não configurada: ${label}`);return null}
    const engineModifiers=[
      ...(parsed.bonus?[{label:'Modificador da fórmula',value:parsed.bonus,source:'formula'}]:[]),
      ...(calculationModifiers?.length
        ? calculationModifiers.map(item=>({label:item.label,value:item.value,source:'sheet'}))
        : bonus?[{label:bonusLabel,value:bonus,source:'sheet'}]:[]),
    ]
    const details:CharacterRollDetails={
      characterSheetId:character.id,
      name:label,
      rollType,
      diceExpression:`${parsed.count}d${parsed.sides}`,
      rolls:[],
      alternateRolls:[],
      discardedRolls:[],
      naturalRoll:null,
      natural1:false,
      natural20:false,
      attribute:attributeKey,
      proficiencyBonus:rollType==='Perícia'||rollType==='Salvaguarda'?calculateProficiency(draft).effectiveValue:null,
      modifiers:engineModifiers,
      total:0,
      mode:parsed.count===1?rollMode:'normal',
    }
    const authoritativeDetails=await onRoll(`${character.name} — ${label}`,details)
    if(!authoritativeDetails)return null
    const selectedRolls=authoritativeDetails.rolls
    const discardedRolls=authoritativeDetails.discardedRolls||authoritativeDetails.alternateRolls||[]
    const modifiers=authoritativeDetails.modifiers.map(item=>({...item,source:'server',classification:'BASE_2014' as const}))
    const modifierTotal=modifiers.reduce((sum,item)=>sum+item.value,0)
    const authoritativeResult:AuthoritativeDiceRoll={
      expression:authoritativeDetails.diceExpression,
      formula:authoritativeDetails.formula||`${authoritativeDetails.diceExpression}${modifierTotal>=0?'+':''}${modifierTotal||''}`,
      rolls:[...selectedRolls,...discardedRolls],
      selectedRolls,
      discardedRolls,
      naturalRoll:authoritativeDetails.naturalRoll??null,
      natural1:Boolean(authoritativeDetails.natural1),
      natural20:Boolean(authoritativeDetails.natural20),
      modifiers,
      modifierTotal,
      total:authoritativeDetails.total,
      mode:authoritativeDetails.mode==='advantage'||authoritativeDetails.mode==='disadvantage'?authoritativeDetails.mode:'normal',
      serverManagedHp:authoritativeDetails.serverManagedHp,
    }
    const serverModifierText=modifiers.map(item=>`${item.value<0?'−':'+'} ${Math.abs(item.value)}`).join(' ')
    setRollFeedback(`${character.name} — ${label}: ${selectedRolls.join(', ')}${serverModifierText?` ${serverModifierText}`:''} = ${authoritativeDetails.total}`)
    return authoritativeResult
  }

  async function rollOneHitDie(label:string) {
    if(hitDiceRollPendingRef.current)return null
    hitDiceRollPendingRef.current=true
    setHitDiceRolling(true)
    try{
      const conModifier=calculateAttributeModifier(calculateEffectiveAttribute(draft,'constitution').effectiveValue)
      const sides=Number(String(draft.hp.hitDiceType||'d8').replace(/\D/g,''))||8
      const result=await roll(label,`1d${sides}`,conModifier,'Modificador de Constituição','Dados de Vida',undefined,'constitution')
      if(!result)return null
      if(!result.serverManagedHp||result.serverManagedHp.hitDice==null){
        setRollFeedback('O servidor não confirmou o gasto do Dado de Vida.')
        return null
      }
      return result
    }finally{
      hitDiceRollPendingRef.current=false
      setHitDiceRolling(false)
    }
  }

  async function closeSheet() {
    if(saveTimerRef.current){
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current=null
    }
    if(pendingSaveRef.current||saveInFlightRef.current){
      const hadPendingSave=pendingSaveRef.current
      pendingSaveRef.current=false
      if(hadPendingSave&&!saveInFlightRef.current){
        const result=await saveCurrent()
        if(!result.ok)return
      }
      for(let attempt=0;attempt<30&&saveInFlightRef.current;attempt++){
        await new Promise(resolve=>setTimeout(resolve,100))
      }
      if(saveInFlightRef.current)return
      if(saveState==='error')return
    }
    onClose()
  }

  async function submit(event:FormEvent) {
    event.preventDefault()
    await saveCurrent({name:name.trim()||character.name,description,portraitUrl:portraitUrl.trim()||null,data:draft})
  }

  const attackRows=useMemo(()=>Array.isArray(draft.attacks)?draft.attacks:[],[draft.attacks])
  const spellLevels=useMemo(()=>draft.spells.levels||[],[draft.spells.levels])
  // CD efetiva (digitada tem prioridade; senão a calculada automaticamente).
  const effectiveSpellSaveDc=String(draft.spells.spellSaveDC||'').trim()!==''
    ? String(draft.spells.spellSaveDC)
    : (computeSpellSaveDc(draft)!=null?String(computeSpellSaveDc(draft)):'')

  function removeArray(key:'attacks',index:number) {
    setDraft(current=>({...current,[key]:((current[key]||[]) as any[]).filter((_,i)=>i!==index)}))
  }
  function saveAttackEditor() {
    if(!attackEditor)return
    const attack={...attackEditor.attack,id:attackEditor.attack.id||crypto.randomUUID()}
    setDraft(current=>{
      const next=structuredClone(current)
      next.attacks=Array.isArray(next.attacks)?next.attacks:[]
      if(attackEditor.index===null)next.attacks.push(attack)
      else next.attacks[attackEditor.index]=attack
      return next
    })
    setAttackEditor(null)
  }
  function updateInventory(index:number,field:string,value:any) {
    setDraft(current=>({...current,inventory:(current.inventory||[]).map((item:any,i:number)=>i===index?{...item,[field]:value}:item)}))
  }
  function removeInventory(index:number) {
    setDraft(current=>({...current,inventory:(current.inventory||[]).filter((_:any,i:number)=>i!==index)}))
  }

  function updateResource(index:number,field:'total'|'current',value:string) {
    setDraft(current=>({
      ...current,
      resources:(current.resources||[]).map((resource:any,resourceIndex:number)=>
        resourceIndex===index?updateResourceCount(resource,field,value):resource
      ),
    }))
  }

  function adjustResource(index:number,field:'total'|'current',delta:number) {
    const resources=(draft.resources||[]).map((resource:any,resourceIndex:number)=>{
      return resourceIndex===index?adjustResourceCount(resource,field,delta):resource
    })
    const next={...structuredClone(draft),resources}
    setDraft(next)
    void saveCurrent({name:name.trim()||character.name,description,portraitUrl:portraitUrl.trim()||null,data:next})
  }

  function removeSpell(levelIndex:number,index:number) {
    setDraft(current=>{
      const next=structuredClone(current)
      const removed=next.spells.levels[levelIndex].spells[index]
      const removedId=typeof removed==='string'?null:removed?.id
      next.spells.levels[levelIndex].spells=next.spells.levels[levelIndex].spells.filter((_:any,i:number)=>i!==index)
      if(removedId) next.attacks=(next.attacks||[]).filter((attack:any)=>attack.sourceSpellId!==removedId)
      return next
    })
  }

  function saveSpellEditor() {
    if(!spellEditor)return
    const oldSpell=spellEditor.index===null?null:(spellEditor.collection==='cantrips'
      ? draft.spells.cantrips?.[spellEditor.index]
      : draft.spells.levels?.[spellEditor.levelIndex!]?.spells?.[spellEditor.index])
    const oldSpellId=typeof oldSpell==='string'?undefined:(oldSpell as CharacterSheetData|undefined)?.id
    const saved:any={...spellEditor.spell,id:spellEditor.spell.id||oldSpellId||crypto.randomUUID()}
    setDraft(current=>{
      const next=structuredClone(current)
      const list=spellEditor.collection==='cantrips'
        ? next.spells.cantrips
        : next.spells.levels[spellEditor.levelIndex!].spells
      if(spellEditor.index===null)list.push(saved)
      else list[spellEditor.index]=saved
      next.attacks=Array.isArray(next.attacks)?next.attacks:[]
      next.attacks=next.attacks.filter((attack:any)=>attack.sourceSpellId!==saved.id)
      if(saved.output==='Ataque'){
        next.attacks.push({
          id:`spell-${saved.id}`,
          sourceSpellId:saved.id,
          name:saved.attack||saved.name||'Ataque',
          attackBonus:saved.attackBonus||'',
          damage:saved.damageDice||saved.roll||'',
          damageType:saved.damageType||'',
          description:saved.description||'',
          attribute:saved.attribute||'',
          proficient:Boolean(saved.proficient),
          range:saved.range||'',
          damageAttribute:saved.damageAttribute||'',
          critical:saved.critical||'',
          additionalDamage:saved.additionalDamage||'',
          save:saved.save||'',
          saveEffect:saved.saveEffect||'',
        })
      }
      return next
    })
    setSpellEditor(null)
  }

  function openSpellEditor(collection:'cantrips'|'level',levelIndex:number|null,index:number|null,spell?:CharacterSheetData) {
    setSpellEditor({
      collection,levelIndex,index,
      spell:normalizeSpell(typeof spell==='string'?{name:spell}:spell||{}),
    })
  }

  function saveFeatureEditor() {
    if(!featureEditor)return
    const entry={...featureEditor.entry,id:featureEditor.entry.id||crypto.randomUUID()}
    setDraft(current=>{
      const next=structuredClone(current)
      if(featureEditor.index===null)next.featureEntries.push(entry)
      else next.featureEntries[featureEditor.index]=entry
      return next
    })
    setFeatureEditor(null)
  }

  function saveEntryEditor(kind:'customProficiencyEntries'|'languageEntries',editor:{index:number|null;entry:CharacterSheetData}|null,setEditor:(value:any)=>void) {
    if(!editor)return
    const entry={...editor.entry,id:editor.entry.id||crypto.randomUUID()}
    setDraft(current=>{
      const next=structuredClone(current)
      const list=Array.isArray(next[kind])?next[kind]:[]
      if(editor.index===null)list.push(entry)
      else list[editor.index]=entry
      next[kind]=list
      return next
    })
    setEditor(null)
  }

  async function recordRest(kind:'short'|'long') {
    const timestamp=new Date().toISOString()
    const maxHp=Math.max(0,Math.floor(Number(draft.hp.max)||0))
    const currentHp=Math.max(0,Math.floor(Number(draft.hp.current)||0))
    let nextCurrent=currentHp
    let usedDice=0
    let recoveredHp=0
    let remainingDice=Math.max(0,Math.floor(Number(draft.hp.hitDice)||0))
    const totalDice=Math.max(0,Math.floor(Number(draft.hp.hitDiceTotal)||0))

    if(kind==='short'){
      const available=remainingDice
      if(available>0){
        const rolled=await rollOneHitDie('Dados de Vida gastos no descanso curto')
        if(!rolled) return
        const serverState=rolled.serverManagedHp!
        applyServerManagedHp(serverState)
        usedDice=1
        recoveredHp=serverState.recoveredHp||0
        nextCurrent=serverState.currentHp??currentHp
        remainingDice=serverState.hitDice!
      }
    }else{
      nextCurrent=maxHp
      recoveredHp=maxHp-currentHp
      const recoveredDice=normalizeLongRestDice(totalDice,remainingDice)
      remainingDice=Math.min(totalDice,remainingDice+recoveredDice)
      usedDice=0
    }

    const resources=recoverResources(draft.resources||[],kind)
    const nextDraft=structuredClone(draft)
    nextDraft.hp.current=String(nextCurrent)
    nextDraft.hp.hitDice=String(remainingDice)
    nextDraft.resources=resources
    nextDraft.rests={...(nextDraft.rests||{}),[kind]:timestamp}
    setDraft(current=>{
      const next=structuredClone(current)
      next.hp.current=String(nextCurrent)
      next.hp.hitDice=String(remainingDice)
      next.resources=resources
      next.rests={...(next.rests||{}),[kind]:timestamp}
      return next
    })
    void saveCurrent({name:name.trim()||character.name,description,portraitUrl:portraitUrl.trim()||null,data:nextDraft})
    const restoredResources=resources.filter((resource,index)=>
      JSON.stringify(resource)!==JSON.stringify((draft.resources||[])[index])
    ).map(resource=>resource.name||'Recurso')
    const summary=`${character.name} — Descanso ${kind==='short'?'curto':'longo'}: PV ${currentHp} → ${nextCurrent}${recoveredHp?` (${recoveredHp} recuperados)`:''}; Dados de vida ${usedDice>0?`${usedDice} usados, `:''}${remainingDice}/${totalDice} disponíveis${restoredResources.length?`; Recursos recuperados: ${restoredResources.join(', ')}`:''}.`
    setRestFeedback(summary)
    void onRoll(summary,undefined,'card')
  }

  async function rollDeathSave() {
    const authoritative=await onRoll(`${character.name} — Teste Contra a Morte`,{
      characterSheetId:character.id,
      name:`${character.name} — Teste Contra a Morte`,
      rollType:'Teste Contra a Morte',
      diceExpression:'1d20',
      rolls:[],
      alternateRolls:[],
      discardedRolls:[],
      modifiers:[],
      total:0,
      mode:'normal',
    })
    const serverState=authoritative?.serverManagedHp
    if(!serverState||serverState.deathSuccesses==null||serverState.deathFailures==null||serverState.deathState==null)return
    applyServerManagedHp(serverState)
  }

  function startSheetDrag(event:ReactPointerEvent<HTMLDivElement>) {
    if(!floating||!sheetRef.current)return
    const rect=sheetRef.current.getBoundingClientRect()
    dragRef.current={x:event.clientX,y:event.clientY,left:rect.left,top:rect.top}
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function moveSheetDrag(event:ReactPointerEvent<HTMLDivElement>) {
    if(!dragRef.current)return
    const nextLeft=Math.max(8,Math.min(window.innerWidth-320,dragRef.current.left+event.clientX-dragRef.current.x))
    const nextTop=Math.max(8,Math.min(window.innerHeight-120,dragRef.current.top+event.clientY-dragRef.current.y))
    setSheetPosition({left:nextLeft,top:nextTop})
  }
  function startSheetResize(event:ReactPointerEvent<HTMLButtonElement>, direction:string) {
    if(!floating||!sheetRef.current)return
    const rect=sheetRef.current.getBoundingClientRect()
    resizeRef.current={x:event.clientX,y:event.clientY,width:rect.width,height:rect.height,direction,left:rect.left,top:rect.top} as any
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function moveSheetResize(event:ReactPointerEvent<HTMLButtonElement>) {
    if(!resizeRef.current)return
    const current=resizeRef.current as any
    const dx=event.clientX-current.x
    const dy=event.clientY-current.y
    let width=current.width
    let height=current.height
    let left=current.left
    let top=current.top
    if(current.direction.includes('e')) width=current.width+dx
    if(current.direction.includes('s')) height=current.height+dy
    if(current.direction.includes('w')){width=current.width-dx;left=current.left+dx}
    if(current.direction.includes('n')){height=current.height-dy;top=current.top+dy}
    width=Math.max(560,Math.min(window.innerWidth-16,width))
    height=Math.max(420,Math.min(window.innerHeight-16,height))
    if(left<8)left=8
    if(top<8)top=8
    if(left+width>window.innerWidth-8)left=Math.max(8,window.innerWidth-width-8)
    if(top+height>window.innerHeight-8)top=Math.max(8,window.innerHeight-height-8)
    setSheetSize({width,height})
    setSheetPosition({left,top})
  }
  function openSeparateSheet() {
    if(!campaignId)return
    const url=`${window.location.pathname}?sheetPopup=1&campaignId=${encodeURIComponent(campaignId)}&characterId=${encodeURIComponent(character.id)}`
    const popup=window.open(url,'cotvrpg-sheet-'+character.id,'popup=yes,width=980,height=720,resizable=yes,scrollbars=yes')
    if(!popup){
      setRollFeedback('O navegador bloqueou a janela separada. Permita popups deste site ou use o modo flutuante.')
    }
  }

  return <div className={floating?'sheet-float-layer':'modal-backdrop sheet-backdrop'} onMouseDown={floating?undefined:onClose}>
    <form ref={sheetRef} className={`sheet-modal${floating?' sheet-floating':''}`} style={{...(sheetPosition||{}),...(sheetSize||{})}} onMouseDown={event=>event.stopPropagation()} onSubmit={submit}>
      <div className="sheet-titlebar" onPointerDown={floating?startSheetDrag:undefined} onPointerMove={floating?moveSheetDrag:undefined} onPointerUp={()=>{dragRef.current=null}} onDoubleClick={()=>setSheetPosition(null)}>
        <button type="button" className="sheet-display-button" onPointerDown={event=>event.stopPropagation()} onClick={openSeparateSheet} title="Abrir ficha em uma nova aba do navegador">Abrir aba ↗</button>
        <nav className="sheet-tabs" aria-label="Seções da ficha">
          <button type="button" className={tab==='base'?'active':''} onClick={()=>setTab('base')}>BASE</button>
          <button type="button" className={tab==='bio'?'active':''} onClick={()=>setTab('bio')}>BIO</button>
          <button type="button" className={tab==='spells'?'active':''} onClick={()=>setTab('spells')}>MAGIAS</button>
        </nav>
        <div className="sheet-view-controls" aria-label="Visibilidade e modo de rolagem">
          <button type="button" className={audience==='public'?'active':''} onClick={()=>setAudience('public')}>Público</button>
          <button type="button" className={audience==='gm'?'active':''} onClick={()=>setAudience('gm')}>Mestre</button>
          <button type="button" className={rollMode==='advantage'?'active':''} onClick={()=>setRollMode('advantage')}>Vantagem</button>
          <button type="button" className={rollMode==='normal'?'active':''} onClick={()=>setRollMode('normal')}>Normal</button>
          <button type="button" className={rollMode==='disadvantage'?'active':''} onClick={()=>setRollMode('disadvantage')}>Desvantagem</button>
        </div>
        <div className="sheet-actions">
          {rollFeedback&&<span className="roll-feedback">{rollFeedback}</span>}
          <span className={`sheet-save-state ${saveState}`} role="status" title={saveError||undefined}>
            {saveState==='saving'?'Salvando...':saveState==='error'?`Erro ao salvar${saveError?`: ${saveError}`:''}`:'Salvo'}
          </span>
          <button type="button" className="sheet-export" onClick={()=>downloadTextFile(`${(name||'ficha').replace(/[^\w.-]+/g,'_')}.txt`,sheetToText(name||character.name,draft))} title="Baixar a ficha em texto">Baixar .txt</button>
          {canDelete&&<button type="button" className="sheet-delete" onClick={onDelete}>Excluir</button>}
          <button type="button" className="sheet-close" onClick={()=>void closeSheet()}>Fechar</button>
          <button type="submit" className="sheet-save" disabled={busy}>{busy?'Salvando...':'Salvar ficha'}</button>
        </div>
      </div>

      {tab==='base'&&<div className="sheet-page sheet-base">
        <header className="sheet-header">
          <label className="sheet-name"><span>Nome do personagem</span><input value={name} onChange={e=>setName(e.target.value)} /></label>
          <label><span>Classe</span><input value={draft.header.className||draft.header.classAndLevel||''} onChange={e=>setPath('header.className',e.target.value)} /></label>
          <label><span>Subclasse</span><input value={draft.header.subclass||''} onChange={e=>setPath('header.subclass',e.target.value)} /></label>
          <label><span>Nível</span><input type="number" value={draft.header.level||''} onChange={e=>setPath('header.level',e.target.value)} /></label>
          <label><span>Raça</span><input value={draft.header.race} onChange={e=>setPath('header.race',e.target.value)} /></label>
          <label><span>Sub-raça</span><input value={draft.header.subrace||''} onChange={e=>setPath('header.subrace',e.target.value)} /></label>
          <label><span>Tipo de criatura</span><input value={draft.header.creatureType||''} onChange={e=>setPath('header.creatureType',e.target.value)} /></label>
        </header>

        <div className="sheet-main-grid">
          <div className="left-column">
          <aside className="attribute-column">
            {attributes.map(([key,label,abbr])=>{
              const attribute=draft.attributes[key]||{value:10,aux:''}
              const calculatedAttribute=calculateEffectiveAttribute(draft,key as AttributeKey)
              const modifier=calculateAttributeModifier(calculatedAttribute.effectiveValue)
              return <button type="button" className="attribute-box" key={key} onClick={()=>roll(`${label} (${abbr})`,'d20',modifier,`Modificador de ${label}`,'Atributo',undefined,key)}>
                <span className="attribute-label">{label}</span>
                <input aria-label={`Valor de ${label}`} value={attribute.value} onChange={e=>setPath(`attributes.${key}.value`,e.target.value)} onClick={e=>e.stopPropagation()} />
                <strong className="attribute-modifier" title={calculatedAttribute.breakdown.join('\n')}>{modifier>=0?'+':''}{modifier}</strong>
                <input className="attribute-aux" aria-label={`Referência auxiliar de ${label}`} value={attribute.aux||''} placeholder="Ref." onChange={e=>setPath(`attributes.${key}.aux`,e.target.value)} onClick={e=>e.stopPropagation()} />
              </button>
            })}
          </aside>

          <aside className="skill-column">
            <div className="sheet-inline-stats">
              <label><span>Inspiração</span><input type="checkbox" checked={Boolean(draft.inspiration)} onChange={e=>setPath('inspiration',e.target.checked)} /></label>
              <label title="Metade do bônus de proficiência em testes sem proficiência"><span>Pau para toda obra</span><input type="checkbox" checked={Boolean(draft.jackOfAllTrades)} onChange={e=>setPath('jackOfAllTrades',e.target.checked)} /></label>
              <label onClick={()=>void onRoll(`${name} — Bônus de Proficiência: +${calculateProficiency(draft).effectiveValue}`,undefined,'card')}><span>Bônus de Proficiência</span><input aria-label="Bônus de Proficiência" value={draft.overrides?.proficiencyBonus?.value ?? calculateProficiency(draft).effectiveValue} onClick={e=>e.stopPropagation()} onChange={e=>{
                const value=Number(e.target.value)
                setDraft(current=>({
                  ...current,
                  proficiencyBonus:e.target.value,
                  overrides:{
                    ...(current.overrides||{}),
                    proficiencyBonus: e.target.value.trim()!==''&&Number.isFinite(value)?{value,source:'manual',reason:'Override manual'}:null,
                  },
                }))
              }} title={`Calculado: +${calculateProficiency(draft).computedValue}. Nível ${getCharacterLevel(draft)}.`} /></label>
            </div>
            <section className="ornate-section">
              <h3>Salvaguardas</h3>
              {attributes.map(([key,label])=>{
                const save=draft.savingThrows[key]||{bonus:0,proficient:false}
                const calculated=calculateSavingThrow(draft,key as AttributeKey)
                return <div className="sheet-list-row" key={key}>
                  <input type="checkbox" checked={Boolean(save.proficient)} onChange={e=>setPath(`savingThrows.${key}.proficient`,e.target.checked)} />
                  <button type="button" title={calculated.breakdown.join('\n')} onClick={()=>roll(`Salvaguarda de ${label}`,'d20',calculated.effectiveValue,'Total da salvaguarda','Salvaguarda',calculated.modifiers.map(item=>({label:item.label,value:item.value})),key)}>
                    <strong>{calculated.effectiveValue>=0?'+':''}{calculated.effectiveValue}</strong><span>{label}</span>
                  </button>
                  <input aria-label={`Bônus de salvaguarda de ${label}`} value={save.bonus} onChange={e=>setPath(`savingThrows.${key}.bonus`,e.target.value)} />
                </div>
              })}
            </section>
            <section className="ornate-section skills-section">
              <h3>Perícias</h3>
              {skills.map(([name,abbr,attr])=>{
                const skill=draft.skills[name]||{bonus:0,proficient:false,attribute:attr}
                const calculated=calculateSkill(draft,name,attr)
                return <div className="sheet-list-row" key={name}>
                  <input type="checkbox" checked={Boolean(skill.proficient)} onChange={e=>{
                    setPath(`skills.${name}.proficient`,e.target.checked)
                    if(!e.target.checked)setPath(`skills.${name}.expertise`,false)
                  }} title="Proficiência" aria-label={`Proficiência em ${name}`} />
                  <input type="checkbox" checked={Boolean(skill.expertise)} onChange={e=>{
                    setPath(`skills.${name}.expertise`,e.target.checked)
                    if(e.target.checked)setPath(`skills.${name}.proficient`,true)
                  }} title="Expertise (2× PB)" aria-label={`Expertise em ${name}`} />
                  <button type="button" title={calculated.breakdown.join('\n')} onClick={()=>roll(name,'d20',calculated.effectiveValue,'Total da perícia','Perícia',calculated.modifiers.map(item=>({label:item.label,value:item.value})),attr)}>
                    <strong>{calculated.effectiveValue>=0?'+':''}{calculated.effectiveValue}</strong><span>{name}</span>
                  </button>
                  <small>{abbr.slice(0,3).toUpperCase()}</small>
                  <input aria-label={`Bônus de ${name}`} value={skill.bonus} onChange={e=>setPath(`skills.${name}.bonus`,e.target.value)} />
                </div>
              })}
            </section>
            <section className="ornate-section proficiency-list-section">
              <header><h3>Proficiências com ferramentas & perícias personalizadas</h3><button type="button" onClick={()=>setCustomProficiencyEditor({index:null,entry:{name:'',description:''}})}>+</button></header>
              {customProficiencyEditor&&<EntryEditor label="Proficiência" entry={customProficiencyEditor.entry} onChange={entry=>setCustomProficiencyEditor({...customProficiencyEditor,entry})} onDone={()=>saveEntryEditor('customProficiencyEntries',customProficiencyEditor,setCustomProficiencyEditor)} onCancel={()=>setCustomProficiencyEditor(null)} />}
              {(draft.customProficiencyEntries||[]).map((entry:any,index:number)=><article key={entry.id||index}><ExpandableEntry label="Proficiência" entry={entry} onSend={()=>void onRoll(`${name} — Proficiência: ${entry.name||'Sem nome'}${entry.description?`\n${entry.description}`:''}`,undefined,'card')} onEdit={()=>setCustomProficiencyEditor({index,entry:{...entry}})} onRemove={()=>setDraft(current=>({...current,customProficiencyEntries:current.customProficiencyEntries.filter((_:any,i:number)=>i!==index)}))} /></article>)}
              {!draft.customProficiencyEntries?.length&&draft.narrative.customProficiencies&&<button type="button" className="legacy-list-note" onClick={()=>void onRoll(`${name} — Proficiências com ferramentas & perícias personalizadas:\n${draft.narrative.customProficiencies}`,undefined,'card')}>{draft.narrative.customProficiencies}</button>}
            </section>
            <section className="ornate-section proficiency-list-section">
              <header><h3>Outras Proficiências & Idiomas</h3><button type="button" onClick={()=>setLanguageEditor({index:null,entry:{name:'',description:''}})}>+</button></header>
              {languageEditor&&<EntryEditor label="Proficiência ou idioma" entry={languageEditor.entry} onChange={entry=>setLanguageEditor({...languageEditor,entry})} onDone={()=>saveEntryEditor('languageEntries',languageEditor,setLanguageEditor)} onCancel={()=>setLanguageEditor(null)} />}
              {(draft.languageEntries||[]).map((entry:any,index:number)=><article key={entry.id||index}><ExpandableEntry label="Proficiência ou idioma" entry={entry} onSend={()=>void onRoll(`${name} — Proficiência ou idioma: ${entry.name||'Sem nome'}${entry.description?`\n${entry.description}`:''}`,undefined,'card')} onEdit={()=>setLanguageEditor({index,entry:{...entry}})} onRemove={()=>setDraft(current=>({...current,languageEntries:current.languageEntries.filter((_:any,i:number)=>i!==index)}))} /></article>)}
              {!draft.languageEntries?.length&&[draft.narrative.otherProficiencies,draft.narrative.languages].filter(Boolean).length>0&&<button type="button" className="legacy-list-note" onClick={()=>void onRoll(`${name} — Outras proficiências & idiomas:\n${[draft.narrative.otherProficiencies,draft.narrative.languages].filter(Boolean).join('\n')}`,undefined,'card')}>{[draft.narrative.otherProficiencies,draft.narrative.languages].filter(Boolean).join('\n')}</button>}
            </section>
            <label className="passive-perception" onClick={()=>void onRoll(`${name} — Percepção passiva: ${calculatePassivePerception(draft).effectiveValue}`,undefined,'card')}>
              <span>Percepção passiva</span>
              <input aria-label="Percepção passiva" value={draft.overrides?.passivePerception?.value ?? calculatePassivePerception(draft).effectiveValue} onClick={e=>e.stopPropagation()} onChange={e=>{
                const value=Number(e.target.value)
                setDraft(current=>({
                  ...current,
                  passivePerception:e.target.value,
                  overrides:{
                    ...(current.overrides||{}),
                    passivePerception:e.target.value.trim()!==''&&Number.isFinite(value)?{value,source:'manual',reason:'Override manual'}:null,
                  },
                }))
              }} title={`Calculado: ${calculatePassivePerception(draft).computedValue} (10 + Percepção).`} />
            </label>
          </aside>
          </div>

          <main className="mechanics-column">
            <div className="combat-stats">
              <label onClick={()=>void onRoll(`${name} — Classe de Armadura: ${draft.armorClass||'não definida'}`,undefined,'card')}><span>CA</span><input value={draft.armorClass} onChange={e=>setPath('armorClass',e.target.value)} onClick={e=>e.stopPropagation()} /></label>
              <div className="initiative-box">
                <button type="button" className="initiative-edit-label" onClick={event=>{const input=event.currentTarget.parentElement?.querySelector<HTMLInputElement>('input');input?.focus();input?.select()}}>Iniciativa</button>
                <input aria-label="Valor de iniciativa" value={draft.overrides?.initiative?.value ?? calculateInitiative(draft).effectiveValue} onClick={()=>roll('Iniciativa','d20',calculateInitiative(draft).effectiveValue,'Bônus de iniciativa','Iniciativa',undefined,'dexterity')} onChange={e=>{
                  const value=Number(e.target.value)
                  setDraft(current=>({
                    ...current,
                    overrides:{
                      ...(current.overrides||{}),
                      initiative:e.target.value.trim()!==''&&Number.isFinite(value)?{value,source:'manual',reason:'Override manual'}:null,
                    },
                  }))
                }} />
              </div>
              <label onClick={()=>void onRoll(`${name} — Deslocamento: ${draft.speed||'não definido'}`,undefined,'card')}><span>Deslocamento</span><input value={draft.speed} onChange={e=>setPath('speed',e.target.value)} onClick={e=>e.stopPropagation()} /></label>
            </div>

            <section className="hp-area ornate-section">
              <h3>Pontos de Vida</h3>
              <div className="hp-values-grid">
                <label className="hp-value-field"><span>PV Máximos</span><input value={draft.hp.max} onChange={e=>setPath('hp.max',e.target.value)} /></label>
                <label className="hp-value-field hp-current"><span>Pontos de Vida Atuais</span><input value={draft.hp.current} onChange={e=>setPath('hp.current',e.target.value)} /></label>
                <label className="hp-value-field"><span>PV Temporários</span><input value={draft.hp.temporary} onChange={e=>setPath('hp.temporary',e.target.value)} /></label>
              </div>
              <div className="hit-death-grid">
                <section className="hit-dice">
                  <h4>Dados de Vida</h4>
                  <div className="hit-dice-fields">
                    <label><span>Total</span><input value={draft.hp.hitDiceTotal} onChange={e=>setPath('hp.hitDiceTotal',e.target.value)} /></label>
                    <label><span>Quantidade disponível</span><input value={draft.hp.hitDice} onChange={e=>setPath('hp.hitDice',e.target.value)} /></label>
                    <label><span>Tipo de dado</span><select value={draft.hp.hitDiceType||'d8'} onChange={e=>setPath('hp.hitDiceType',e.target.value)}><option value="d4">D4</option><option value="d6">D6</option><option value="d8">D8</option><option value="d10">D10</option><option value="d12">D12</option></select></label>
                    <button type="button" disabled={hitDiceRolling||Math.max(0,Number(draft.hp.hitDice)||0)<1} onClick={()=>void (async()=>{
                      const rolled=await rollOneHitDie('Dados de Vida')
                      if(rolled?.serverManagedHp)applyServerManagedHp(rolled.serverManagedHp)
                    })()}>{hitDiceRolling?'Rolando...':'Rolar 1 dado'}</button>
                  </div>
                </section>
                <section className="death-saves">
                  <button type="button" className="death-save-roll" onClick={rollDeathSave} title="Rolar Teste Contra a Morte">Testes contra morte</button>
                  <div className="death-save-row"><small>Sucessos</small><div className="death-circles">{[1,2,3].map(n=><input key={n} type="checkbox" checked={draft.hp.deathSuccesses>=n} disabled={!canManageDeathSaves} onChange={()=>setPath('hp.deathSuccesses',draft.hp.deathSuccesses===n?n-1:n)} aria-label={`Sucesso contra morte ${n}`} />)}</div></div>
                  <div className="death-save-row"><small>Falhas</small><div className="death-circles">{[1,2,3].map(n=><input key={n} type="checkbox" checked={draft.hp.deathFailures>=n} disabled={!canManageDeathSaves} onChange={()=>setPath('hp.deathFailures',draft.hp.deathFailures===n?n-1:n)} aria-label={`Falha contra morte ${n}`} />)}</div></div>
                </section>
              </div>
            </section>
            <section className="conditions-area ornate-section">
              <h3>Condições</h3>
              <div className="sheet-conditions">
                {conditions.map(([key,label])=>{
                  const active=Array.isArray(draft.conditions)&&draft.conditions.includes(key)
                  return <button type="button" key={key} className={`condition-chip${active?' active':''}`} aria-pressed={active} onClick={()=>setDraft(current=>{
                    const list=Array.isArray(current.conditions)?current.conditions:[]
                    return {...current,conditions:active?list.filter((item:string)=>item!==key):[...list,key]}
                  })}>{label}</button>
                })}
              </div>
            </section>
            <section className="attacks-area ornate-section">
              <h3>Ataques & Conjuração</h3>
              {attackEditor&&<AttackEditor attack={attackEditor.attack} data={draft} onChange={attack=>setAttackEditor({...attackEditor,attack})} onDone={saveAttackEditor} onCancel={()=>setAttackEditor(null)} />}
              {attackRows.map((attack:any,index:number)=><AttackCard key={attack.id||index} attack={attack} data={draft} onEdit={()=>setAttackEditor({index,attack:{...attack}})} onRemove={()=>removeArray('attacks',index)} onRollDamage={()=>void roll(`Dano: ${attack.name||'Ataque'}`,String(attack.damage),0,'','Dano')} onRoll={async()=>{
                const description=[`Ataque: ${attack.attack||'não definido'}`,attack.range?`Alcance: ${attack.range}`:'',attack.damage?`Dano: ${attack.damage}${attack.damageAttribute?` + ${attack.damageAttribute}`:''}${attack.damageType?` (${attack.damageType})`:''}`:'',attack.critical?`Crítico: ${attack.critical}`:'',attack.save?`Salvaguarda: ${attack.save}${attack.saveEffect?` — ${attack.saveEffect}`:''}`:'',attack.description?`Descrição: ${attack.description}`:''].filter(Boolean).join('\n')
                await roll(`Ataque: ${attack.name||'Ataque'}`,'d20',computeAttackBonus(draft,attack),'Bônus de ataque','Ataque')
                await onRoll(`${character.name} — ${attack.name||'Ataque'}\n${description}`,undefined,'card')
              }} />)}
              <button type="button" className="add-sheet-row" onClick={()=>setAttackEditor({index:null,attack:{name:'',attack:'',attribute:'',proficient:false,range:'',attackBonus:'',damage:'',damageAttribute:'',damageType:'',critical:'',additionalDamage:'',save:'',saveEffect:'',description:''}})}>+ Adicionar ataque</button>
            </section>

            <section className="inventory-area ornate-section">
              <h3>Inventário <button type="button" className="inventory-manager-toggle" aria-label="Gerenciar inventário" title="Gerenciar inventário" onClick={()=>setInventoryManagerOpen(value=>!value)}>⚙</button></h3>
              <div className="coin-row">
                {([['pc','PC'],['pp','PP'],['pe','PE'],['po','PO'],['pl','PL']] as const).map(([key,label])=><label key={key}><span>{label}</span><input type="number" value={draft.coins[key]} onChange={e=>setPath(`coins.${key}`,e.target.value)} /></label>)}
              </div>
              {(()=>{
                const totalWeight=(draft.inventory||[]).reduce((sum:number,item:any)=>sum+(Number(item.weight)||0)*(Number(item.quantity)||0),0)
                const capacity=calculateEffectiveAttribute(draft,'strength').effectiveValue*7.5
                const over=totalWeight>capacity
                return <div className={`carry-summary${over?' over':''}`} title="Carga total transportada × capacidade (Força × 7,5 kg)">
                  <span>Peso total <strong>{totalWeight%1===0?totalWeight:totalWeight.toFixed(1)} kg</strong></span>
                  <span>Capacidade <strong>{capacity%1===0?capacity:capacity.toFixed(1)} kg</strong></span>
                  {over&&<span className="carry-over-note">Sobrecarregado</span>}
                </div>
              })()}
              <div className="inventory-heading"><span>Item</span><span>Qtd.</span><span>Peso</span><span>Categoria / descrição</span></div>
              {(draft.inventory||[]).map((item:any,index:number)=><div className="inventory-row" key={item.id||index}>
                <input aria-label="Nome do item" value={item.name||''} onChange={e=>updateInventory(index,'name',e.target.value)} />
                <input aria-label="Quantidade" type="number" value={item.quantity??''} onChange={e=>updateInventory(index,'quantity',e.target.value)} />
                <input aria-label="Peso" value={item.weight||''} onChange={e=>updateInventory(index,'weight',e.target.value)} />
                <input aria-label="Categoria ou descrição" value={item.description||''} onChange={e=>updateInventory(index,'description',e.target.value)} />
                {inventoryManagerOpen&&<button type="button" className="inventory-delete" aria-label={`Excluir ${item.name||`item ${index+1}`}`} title="Excluir item" onClick={()=>removeInventory(index)}>✕</button>}
              </div>)}
              <button type="button" className="add-sheet-row" onClick={()=>setDraft(current=>({...current,inventory:[...(current.inventory||[]),{id:crypto.randomUUID(),name:'',quantity:1,weight:'',description:''}]}))}>+ Adicionar item</button>
            </section>

          </main>

          <aside className="right-column">
            <label className="writing-box base-notes"><span>Notas</span><textarea value={draft.narrative.notes||''} onChange={e=>setPath('narrative.notes',e.target.value)} /></label>
            <div className="rest-actions">
              <button type="button" onClick={()=>recordRest('short')}>Descanso Curto</button>
              <button type="button" onClick={()=>recordRest('long')}>Descanso Longo</button>
              {restFeedback&&<small role="status">{restFeedback}</small>}
            </div>

            <section className="ornate-section resources-area">
              <header className="resources-heading"><h3>Recursos</h3><div className="resource-heading-actions">
                <button type="button" className={`resource-config-toggle${resourceConfigOpen?' active':''}`} aria-label="Editar configurações dos recursos" title="Editar configurações dos recursos" onClick={()=>setResourceConfigOpen(value=>!value)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4l11-11-4-4L4 16v4Zm9.5-13.5 4 4"/></svg>
                </button>
                <button type="button" className={`resource-gear${resourceDeleteMode?' active':''}`} aria-label={resourceDeleteMode?'Desativar exclusão de recursos':'Ativar exclusão de recursos'} title={resourceDeleteMode?'Desativar exclusão de recursos':'Ativar exclusão de recursos'} aria-pressed={resourceDeleteMode} onClick={()=>setResourceDeleteMode(value=>!value)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/></svg>
                </button>
              </div></header>
              {resourceConfigOpen&&<div className="resource-manager">
                {(draft.resources||[]).map((resource:any,index:number)=><div className="resource-manager-row" key={resource.id||index}>
                  <input aria-label={`Nome do recurso ${index+1}`} placeholder="Nome" value={resource.name||''} onChange={e=>setDraft(current=>({...current,resources:(current.resources||[]).map((item:any,i:number)=>i===index?{...item,name:e.target.value}:item)}))}/>
                  <input aria-label={`Rolagem do recurso ${index+1}`} placeholder="Rolagem" value={resource.roll||''} onChange={e=>setDraft(current=>({...current,resources:(current.resources||[]).map((item:any,i:number)=>i===index?{...item,roll:e.target.value}:item)}))}/>
                  <select aria-label={`Recuperação do recurso ${index+1}`} value={resource.recovery||'none'} onChange={e=>setDraft(current=>({...current,resources:(current.resources||[]).map((item:any,i:number)=>i===index?{...item,recovery:e.target.value}:item)}))}>
                    <option value="none">Sem recuperação</option>
                    <option value="short">Descanso curto</option>
                    <option value="long">Descanso longo</option>
                  </select>
                  <button type="button" disabled={index===0} onClick={()=>setDraft(current=>{const items=[...(current.resources||[])];[items[index-1],items[index]]=[items[index],items[index-1]];return {...current,resources:items}})}>↑</button>
                  <button type="button" disabled={index===draft.resources.length-1} onClick={()=>setDraft(current=>{const items=[...(current.resources||[])];[items[index+1],items[index]]=[items[index],items[index+1]];return {...current,resources:items}})}>↓</button>
                </div>)}
              </div>}
              <div className="resource-grid">
                {(draft.resources||[]).map((resource:any,index:number)=><div className="resource-block" key={resource.id||index}>
                  <div className="resource-title-row">
                    <button type="button" className="resource-name-button" onClick={()=>{
                      const resourceName=resource.name||'Recurso sem nome'
                      if(resource.roll)void roll(`Recurso: ${resourceName}`,resource.roll,0,'','Recurso')
                      else void onRoll(`${name} — Recurso: ${resourceName}\nAtual: ${resource.current||'0'}\nTotal: ${resource.total||'0'}`,undefined,'card')
                    }} title={resource.roll?'Rolar recurso':'Enviar informações do recurso ao chat'}>
                      {resource.name||'Sem nome'}
                    </button>
                    {resourceDeleteMode&&<button type="button" className="resource-delete-button" aria-label={`Excluir ${resource.name||'recurso'}`} onClick={()=>setDraft(current=>({...current,resources:(current.resources||[]).filter((_:any,i:number)=>i!==index)}))}>Excluir</button>}
                  </div>
                  <div className="resource-values">
                    {(['total','current'] as const).map(field=><label className="resource-value-group" key={field}>
                      <span>{field==='total'?'Total':'Atual'}</span>
                      <div className="resource-counter">
                        <button type="button" aria-label={`Diminuir ${field==='total'?'total':'quantidade atual'} de ${resource.name||'recurso'}`} onClick={()=>adjustResource(index,field,-1)}>−</button>
                        <input type="number" min="0" step="1" inputMode="numeric" aria-label={`${field==='total'?'Total':'Atual'} de ${resource.name||'recurso'}`} value={resource[field]??''} onChange={event=>updateResource(index,field,event.target.value)} onBlur={()=>void saveCurrent({name:name.trim()||character.name,description,portraitUrl:portraitUrl.trim()||null,data:draft})}/>
                        <button type="button" aria-label={`Aumentar ${field==='total'?'total':'quantidade atual'} de ${resource.name||'recurso'}`} onClick={()=>adjustResource(index,field,1)}>+</button>
                      </div>
                    </label>)}
                  </div>
                </div>)}
              </div>
              <button type="button" className="add-sheet-row" onClick={()=>setDraft(current=>({...current,resources:[...(current.resources||[]),{id:crypto.randomUUID(),total:'',current:'',name:''}]}))}>+ Adicionar recurso</button>
            </section>

            <section className="feature-list-section base-feature-list">
              <header><h3>Características & Traços</h3><div className="feature-heading-actions"><button type="button" onClick={()=>setFeatureEditor({index:null,entry:{name:'',type:'',description:''}})}>+ Adicionar</button><button type="button" className="feature-gear" aria-label="Gerenciar características" title="Gerenciar características" onClick={()=>setFeatureManagerOpen(value=>!value)}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/></svg></button></div></header>
              {featureEditor&&<div className="feature-editor">
                <label><span>Nome</span><input value={featureEditor.entry.name} onChange={e=>setFeatureEditor({...featureEditor,entry:{...featureEditor.entry,name:e.target.value}})} /></label>
                <label><span>Tipo</span><input value={featureEditor.entry.type} onChange={e=>setFeatureEditor({...featureEditor,entry:{...featureEditor.entry,type:e.target.value}})} /></label>
                <label className="feature-editor-description"><span>Descrição</span><textarea value={featureEditor.entry.description} onChange={e=>setFeatureEditor({...featureEditor,entry:{...featureEditor.entry,description:e.target.value}})} /></label>
                <div className="saved-spell-actions"><button type="button" onClick={()=>setFeatureEditor(null)}>Cancelar</button><button type="button" onClick={saveFeatureEditor}>Pronto</button></div>
              </div>}
              {(draft.featureEntries||[]).map((entry:any,index:number)=><article key={entry.id||index}><ExpandableFeature
                entry={entry}
                managementOpen={featureManagerOpen}
                onSend={()=>void onRoll(`${name} — Característica & Traço: ${entry.name||'Sem nome'}${entry.type?` (${entry.type})`:''}${entry.description?`\n${entry.description}`:''}`,undefined,'card')}
                onEdit={()=>setFeatureEditor({index,entry:{...entry}})}
                onRemove={()=>setDraft(current=>({...current,featureEntries:current.featureEntries.filter((_:any,i:number)=>i!==index)}))}
              /></article>)}
            </section>
          </aside>
        </div>
      </div>}

      {tab==='bio'&&<div className="sheet-page sheet-bio">
        <header className="bio-title"><p>Histórico do personagem</p><h2>{name}</h2></header>
        <div className="bio-grid">
          <div className="bio-portrait-block">
            {portraitUrl?<div className="bio-portrait"><img src={portraitUrl} alt={`Retrato de ${name}`} /></div>:<div className="bio-portrait bio-portrait-empty">Retrato do personagem</div>}
            <label className="portrait-url-field"><span>URL do retrato</span><input value={portraitUrl} onChange={e=>setPortraitUrl(e.target.value)} /></label>
          </div>
          <label className="writing-box bio-appearance"><span>Aparência do personagem</span><textarea value={draft.bio.appearance} onChange={e=>setPath('bio.appearance',e.target.value)} /></label>
          <label className="writing-box"><span>Aliados & organizações</span><textarea value={draft.bio.allies} onChange={e=>setPath('bio.allies',e.target.value)} /></label>
          <label className="writing-box bio-history"><span>História do personagem</span><textarea value={draft.bio.history} onChange={e=>setPath('bio.history',e.target.value)} /></label>
          <label className="writing-box"><span>Informações complementares</span><textarea value={draft.bio.additional} onChange={e=>setPath('bio.additional',e.target.value)} /></label>
        </div>
        <div className="bio-personality">
          {([
            ['traits','Traços de personalidade'],
            ['ideals','Ideais'],
            ['bonds','Vínculos'],
            ['flaws','Defeitos'],
          ] as const).map(([key,label])=><label className="writing-box" key={key}><span>{label}</span><textarea value={draft.narrative[key]} onChange={e=>setPath(`narrative.${key}`,e.target.value)} /></label>)}
        </div>
        {draft.narrative.features&&<label className="writing-box legacy-feature-notes"><span>Notas de características existentes</span><textarea value={draft.narrative.features} onChange={e=>setPath('narrative.features',e.target.value)} /></label>}
        <label className="writing-box bio-description"><span>Descrição básica</span><textarea value={description} onChange={e=>setDescription(e.target.value)} /></label>
      </div>}

      {tab==='spells'&&<div className="sheet-page sheet-spells">
        <header className="bio-title"><p>Grimório</p><h2>{name}</h2></header>
        <div className="spell-header-grid">
          <label><span>Atributo de conjuração</span><select value={draft.spells.spellcastingAbility||''} onChange={e=>setPath('spells.spellcastingAbility',e.target.value)}><option value="">Nenhum</option><option value="FOR">Força</option><option value="DES">Destreza</option><option value="CON">Constituição</option><option value="INT">Inteligência</option><option value="SAB">Sabedoria</option><option value="CAR">Carisma</option></select></label>
          <label><span>CD da magia</span><input aria-label="CD da magia" value={String(draft.spells.spellSaveDC||'').trim()!==''?draft.spells.spellSaveDC:(computeSpellSaveDc(draft)??'')} onChange={e=>setPath('spells.spellSaveDC',e.target.value)} title={spellcastingAbilityKey(draft)?`Automático: 8 + proficiência + modificador (${computeSpellSaveDc(draft)}). Digite para sobrescrever.`:'Selecione o atributo de conjuração para calcular.'} /></label>
          <label><span>Bônus de ataque mágico</span><input aria-label="Bônus de ataque mágico" value={String(draft.spells.spellAttackBonus||'').trim()!==''?draft.spells.spellAttackBonus:(computeSpellAttackBonus(draft)!=null?formatSigned(computeSpellAttackBonus(draft)!):'')} onChange={e=>setPath('spells.spellAttackBonus',e.target.value)} title={spellcastingAbilityKey(draft)?`Automático: proficiência + modificador (${formatSigned(computeSpellAttackBonus(draft)!)}). Digite para sobrescrever.`:'Selecione o atributo de conjuração para calcular.'} /></label>
        </div>
        <section className="ornate-section cantrip-section">
          <header className="spell-section-heading"><h3>Truques</h3><button type="button" onClick={()=>openSpellEditor('cantrips',null,null)}>+ Adicionar truque</button></header>
          {spellEditor?.collection==='cantrips'&&<SpellEditor spell={spellEditor.spell} onChange={spell=>setSpellEditor({...spellEditor,spell})} onDone={saveSpellEditor} onCancel={()=>setSpellEditor(null)} />}
          {(draft.spells.cantrips||[]).map((spell:any,index:number)=><SpellCard key={spell.id||`cantrip-${index}`} spell={normalizeSpell(typeof spell==='string'?{name:spell}:spell)} onEdit={()=>openSpellEditor('cantrips',null,index,spell)} onRemove={()=>setDraft(current=>{const next=structuredClone(current);const removed=next.spells.cantrips[index];next.spells.cantrips.splice(index,1);if(removed?.id)next.attacks=(next.attacks||[]).filter((attack:any)=>attack.sourceSpellId!==removed.id);return next})} onRoll={()=>{const normalized=normalizeSpell(typeof spell==='string'?{name:spell}:spell);if(normalized.roll)void roll(`Magia: ${normalized.name||'Truque'}`,normalized.roll,0,'','Magia');else void onRoll(formatSpellDescription(name,normalized,0,effectiveSpellSaveDc),undefined,'card')}} onSend={()=>{const normalized=normalizeSpell(typeof spell==='string'?{name:spell}:spell);void onRoll(formatSpellDescription(name,normalized,0,effectiveSpellSaveDc),undefined,'card')}} />)}
        </section>
        <div className="spell-level-grid">
          {spellLevels.map((level:any,levelIndex:number)=><section className="ornate-section spell-level" key={`spell-level-${level.level}-${levelIndex}`}>
            <header className="spell-level-heading"><h3>{level.level}º nível</h3><div><label><span>Espaços</span><input value={level.total||''} onChange={e=>setPath(`spells.levels.${levelIndex}.total`,e.target.value)} /></label><label><span>Usados</span><input value={level.used||''} onChange={e=>setPath(`spells.levels.${levelIndex}.used`,e.target.value)} /></label></div></header>
            {spellEditor?.collection==='level'&&spellEditor.levelIndex===levelIndex&&<SpellEditor spell={spellEditor.spell} onChange={spell=>setSpellEditor({...spellEditor,spell})} onDone={saveSpellEditor} onCancel={()=>setSpellEditor(null)} />}
            {(level.spells||[]).map((spell:any,index:number)=><SpellCard key={spell.id||`spell-${level.level}-${index}`} spell={normalizeSpell(typeof spell==='string'?{name:spell}:spell)} onEdit={()=>openSpellEditor('level',levelIndex,index,spell)} onRemove={()=>removeSpell(levelIndex,index)} onRoll={()=>{const normalized=normalizeSpell(typeof spell==='string'?{name:spell}:spell);if(normalized.roll)void roll(`Magia: ${normalized.name||'Magia'}`,normalized.damageDice||normalized.roll,0,'','Magia');else void onRoll(formatSpellDescription(name,normalized,level.level,effectiveSpellSaveDc),undefined,'card')}} onSend={()=>{const normalized=normalizeSpell(typeof spell==='string'?{name:spell}:spell);void onRoll(formatSpellDescription(name,normalized,level.level,effectiveSpellSaveDc),undefined,'card')}} />)}
            <button type="button" className="add-sheet-row" onClick={()=>openSpellEditor('level',levelIndex,null)}>+ Adicionar magia</button>
          </section>)}
        </div>
      </div>}
      {floating&&<>
        <button type="button" className="sheet-resize-edge sheet-resize-n" aria-label="Redimensionar pela borda superior" onPointerDown={event=>startSheetResize(event,'n')} onPointerMove={moveSheetResize} onPointerUp={()=>{resizeRef.current=null}} />
        <button type="button" className="sheet-resize-edge sheet-resize-s" aria-label="Redimensionar pela borda inferior" onPointerDown={event=>startSheetResize(event,'s')} onPointerMove={moveSheetResize} onPointerUp={()=>{resizeRef.current=null}} />
        <button type="button" className="sheet-resize-edge sheet-resize-w" aria-label="Redimensionar pela borda esquerda" onPointerDown={event=>startSheetResize(event,'w')} onPointerMove={moveSheetResize} onPointerUp={()=>{resizeRef.current=null}} />
        <button type="button" className="sheet-resize-edge sheet-resize-e" aria-label="Redimensionar pela borda direita" onPointerDown={event=>startSheetResize(event,'e')} onPointerMove={moveSheetResize} onPointerUp={()=>{resizeRef.current=null}} />
        <button type="button" className="sheet-resize-corner sheet-resize-nw" aria-label="Redimensionar canto superior esquerdo" onPointerDown={event=>startSheetResize(event,'nw')} onPointerMove={moveSheetResize} onPointerUp={()=>{resizeRef.current=null}} />
        <button type="button" className="sheet-resize-corner sheet-resize-ne" aria-label="Redimensionar canto superior direito" onPointerDown={event=>startSheetResize(event,'ne')} onPointerMove={moveSheetResize} onPointerUp={()=>{resizeRef.current=null}} />
        <button type="button" className="sheet-resize-corner sheet-resize-sw" aria-label="Redimensionar canto inferior esquerdo" onPointerDown={event=>startSheetResize(event,'sw')} onPointerMove={moveSheetResize} onPointerUp={()=>{resizeRef.current=null}} />
        <button type="button" className="sheet-resize-corner sheet-resize-se" aria-label="Redimensionar canto inferior direito" onPointerDown={event=>startSheetResize(event,'se')} onPointerMove={moveSheetResize} onPointerUp={()=>{resizeRef.current=null}} />
      </>}
    </form>
  </div>
}

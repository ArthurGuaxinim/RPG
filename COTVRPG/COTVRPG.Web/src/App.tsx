import { useEffect, useId, useRef, useState } from 'react'
import type { CSSProperties, FormEvent, PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { createCampaignChannel } from './lib/realtime'
import type { CampaignChannel } from './lib/realtime'
import { supaApi, uploadMapImage as uploadMapImageApi, uploadTokenAsset as uploadTokenAssetApi } from './lib/supaApi'
import { CanvasMap } from './canvas/CanvasMap'
import type { MapData, MapTokenData } from './canvas/CanvasMap'
import type { MapLightData, MapWallData, MapFogAreaData } from './canvas/CanvasMap'
import type { CameraState } from './canvas/camera'
import { CharacterSheetModal, createDefaultSheetData } from './CharacterSheetModal'
import { CallOfCthulhuSheetModal, createCocDefaultData } from './CallOfCthulhuSheetModal'
import { StandaloneCharacterSheet } from './StandaloneCharacterSheet'
import type { CharacterRollDetails, CharacterSheetData, ServerManagedHp } from './CharacterSheetModal'
import { supabase } from './lib/supabase'
import * as authApi from './lib/authApi'
import './App.css'

type View = 'login' | 'register' | 'forgot' | 'reset' | 'lobby' | 'campaign' | 'table' | 'friends' | 'invites' | 'notifications' | 'profile'
type Profile = { id:string; username:string; displayName:string; email:string; avatarUrl?:string; createdAt:string; preferences:{theme:'dark'|'light';language:'pt-BR'|'en-US';notificationsEnabled:boolean} }
type Campaign = { id:string; name:string; description:string; systemName:string; coverUrl?:string; privacy:string; status:string; owner:{id:string;username:string;displayName:string;avatarUrl?:string}; memberCount:number; role?:string; favorite:boolean; lastAccessedAt?:string; updatedAt:string }
type Invite = { id:string; campaignId:string; campaignName:string; coverUrl?:string; inviter:string; expiresAt:string }
type Friend = { id:string; username:string; displayName:string; avatarUrl?:string }
type FriendRequest = { id:string; direction:'sent'|'received'; user:Friend; createdAt:string }
type Notification = { id:string; type:string; title:string; message:string; referenceType?:string; referenceId?:string; isRead:boolean; createdAt:string }
type TokenAsset = { id:string; campaignId:string; fileName:string; imageUrl:string; contentType:string; width:number; height:number; length:number; createdAt:string }
type SheetTemplate = {
  id:string; name:string; systemName:string; description:string; isBuiltIn:boolean;
  sections:Array<{id:string;title:string;fields:Array<{key:string;label:string;type:string;defaultValue?:any;required?:boolean;min?:number;max?:number;options?:string[]}>}>
}
type CharacterSheet = {
  id:string; campaignId:string; ownerUserId:string; templateId?:string;
  name:string; description:string; portraitUrl?:string; data:Record<string,any>;
  createdAt:string; updatedAt:string; template?:SheetTemplate
}

// Decide qual ficha renderizar. Prioriza o marcador salvo na própria ficha
// (data.system), depois o sistema do modelo/template e, por fim, o sistema da
// campanha — assim fichas antigas de campanhas de CoC passam a abrir na ficha
// de Call of Cthulhu.
function detectSheetSystem(character:{data?:CharacterSheetData;template?:{systemName?:string}}|null,campaign:{systemName?:string}|null):'coc'|'dnd5e' {
  const explicit=String(character?.data?.system||'').toLowerCase()
  if(explicit==='coc'||explicit==='dnd5e')return explicit
  const label=`${character?.template?.systemName||''} ${campaign?.systemName||''}`.toLowerCase()
  return /cthulhu|\bcoc\b/.test(label)?'coc':'dnd5e'
}

function mergeServerManagedHp(character:CharacterSheet,snapshot:ServerManagedHp):CharacterSheet {
  if(character.id!==snapshot.characterSheetId)return character
  const currentUpdatedAt=Date.parse(character.updatedAt)
  const incomingUpdatedAt=Date.parse(snapshot.updatedAt)
  if(Number.isFinite(currentUpdatedAt)&&Number.isFinite(incomingUpdatedAt)&&currentUpdatedAt>incomingUpdatedAt)return character
  const hpUpdate:Record<string,any>={}
  if(snapshot.currentHp!=null)hpUpdate.current=String(snapshot.currentHp)
  if(snapshot.hitDice!=null)hpUpdate.hitDice=String(snapshot.hitDice)
  if(snapshot.deathSuccesses!=null)hpUpdate.deathSuccesses=snapshot.deathSuccesses
  if(snapshot.deathFailures!=null)hpUpdate.deathFailures=snapshot.deathFailures
  if(snapshot.deathState!=null)hpUpdate.deathState=snapshot.deathState
  return {
    ...character,
    updatedAt:snapshot.updatedAt,
    data:{...character.data,hp:{...(character.data.hp||{}),...hpUpdate}},
  }
}

// Roteia para o Supabase (substitui o antigo fetch('/api'+path) do backend .NET).
// supaApi devolve as mesmas formas de DTO e lança Error com {status,data} em falha.
async function api(path:string, method='GET', body?:unknown) {
  return supaApi(path, method, body)
}

function Field({label,...props}:React.InputHTMLAttributes<HTMLInputElement>&{label:string}) {
  return <label className="field"><span>{label}</span><input {...props}/></label>
}

function Empty({title,body,action}:{title:string;body:string;action?:()=>void}) {
  return <div className="empty"><div className="empty-mark">◇</div><h3>{title}</h3><p>{body}</p>{action&&<button onClick={action}>Começar</button>}</div>
}

function ChatSpellCard({content}:{content:string}) {
  const lines=content.split('\n')
  if(lines[0]!=='FICHA DE MAGIA') return null
  const read=(label:string)=>lines.find(line=>line.startsWith(`${label}:`))?.slice(label.length+1).trim()
  const legacyTitle=lines[1]||'Magia'
  const legacyParts=legacyTitle.split(' — ')
  const title=read('Nome')||legacyParts[1]||legacyTitle
  const character=read('Personagem')||legacyParts[0]
  const pairs=[
    ['Nível',read('Nível')||legacyParts[2]],
    ['Escola',read('Escola')],
    ['Tempo de conjuração',lines.find(line=>line.startsWith('Tempo de conjuração:'))],
    ['Alcance',lines.find(line=>line.startsWith('Alcance:'))],
    ['Alvo',read('Alvo')],
    ['Componentes',lines.find(line=>line.startsWith('Componentes:'))],
    ['Duração',lines.find(line=>line.startsWith('Duração:'))],
    ['Concentração',read('Concentração')],
    ['Ritual',read('Ritual')],
    ['Atributo de conjuração',read('Atributo de conjuração')],
    ['Inato',read('Inato')],
    ['Classe',read('Classe')],
    ['Tipo',read('Tipo')],
    ['Ataque',read('Ataque')],
    ['Atributo do ataque',read('Atributo do ataque')],
    ['Proficiência',read('Proficiência')],
    ['Bônus de ataque',read('Bônus de ataque')],
    ['Dano',read('Dano')],
    ['Crítico',read('Crítico')],
    ['Dano adicional',read('Dano adicional')],
    ['Rolagem',read('Rolagem')],
  ] as const
  const cd=read('CD/salvaguarda')
  const descriptionIndex=lines.findIndex(line=>line==='Descrição:')
  const description=descriptionIndex>=0
    ? lines.slice(descriptionIndex+1).join('\n')
    : lines.slice(2).filter(line=>!pairs.some(([label])=>line.startsWith(`${label}:`))&&!line.startsWith('CD/salvaguarda:')).join('\n')
  return <div className="chat-structured-card chat-spell-card">
    <div className="chat-card-banner">Descrição da magia:</div>
    <h4>{title}</h4>
    {character&&<div className="chat-spell-character">{character}</div>}
    <div className="chat-spell-fields">
      {pairs.map(([label,value])=>value&&<div className="chat-spell-field" key={label}><strong>{label}:</strong><span>{value.replace(/^[^:]+:\s*/, '')}</span></div>)}
      {cd&&<div className="chat-spell-field chat-spell-save"><strong>CD/salvaguarda:</strong><span>{cd}</span></div>}
    </div>
    {description&&<div className="chat-spell-description">{description}</div>}
  </div>
}

function ChatDescriptionCard({content}:{content:string}) {
  const [title,...body]=content.split('\n')
  return <div className="chat-structured-card chat-description-card">
    <div className="chat-card-banner">Informação da ficha</div>
    <strong className="chat-card-title">{title||'Informações'}</strong>
    {body.length>0&&<div className="chat-card-body">{body.join('\n')}</div>}
  </div>
}

function ChatRollResult({content,details}:{content:string;details:CharacterRollDetails}) {
  const [open,setOpen]=useState(false)
  const [position,setPosition]=useState({left:8,top:8})
  const triggerRef=useRef<HTMLButtonElement|null>(null)
  const tooltipRef=useRef<HTMLDivElement|null>(null)
  const descriptionId=useId()
  const match=content.match(/^(.*?=\s*)(-?\d+(?:\.\d+)?)(?:\.\s*(.*))?$/)
  const positionTooltip=()=>{
    const rect=triggerRef.current?.getBoundingClientRect()
    if(!rect)return
    const width=Math.min(320,window.innerWidth-16)
    const height=tooltipRef.current?.offsetHeight||210
    const left=Math.max(8,Math.min(window.innerWidth-width-8,rect.left))
    const top=rect.bottom+8+height<=window.innerHeight-8
      ? rect.bottom+8
      : Math.max(8,rect.top-height-8)
    setPosition({left,top})
  }
  useEffect(()=>{
    if(!open)return
    const frame=requestAnimationFrame(positionTooltip)
    window.addEventListener('resize',positionTooltip)
    return ()=>{cancelAnimationFrame(frame);window.removeEventListener('resize',positionTooltip)}
  },[open])
  const rolls=details.rolls||[]
  const modifiers=details.modifiers||[]
  const modifierSum=modifiers.reduce((sum,item)=>sum+item.value,0)
  const resultLine=`${rolls.join(' + ')}${modifierSum?` ${modifierSum<0?'−':'+'} ${Math.abs(modifierSum)}`:''} = ${details.total}`
  const prefix=match?.[1]||`${details.name}: `
  const displayedTotal=match?.[2]||String(details.total)
  const consequence=match?.[3]
  return <span className="chat-roll-result-wrap"
    onMouseEnter={()=>{positionTooltip();setOpen(true)}}
    onMouseLeave={()=>{if(document.activeElement!==triggerRef.current)setOpen(false)}}>
    <span>{prefix}</span>
    <button ref={triggerRef} type="button" className="chat-roll-result"
      aria-label={`Resultado ${details.total} de ${details.name}. Ver detalhes da rolagem`}
      aria-describedby={descriptionId} aria-expanded={open}
      onFocus={event=>{if(event.currentTarget.matches(':focus-visible')){positionTooltip();setOpen(true)}}}
      onBlur={()=>setOpen(false)} onClick={()=>open?setOpen(false):(positionTooltip(),setOpen(true))}>
      {displayedTotal}
    </button>
    {consequence&&<span className="chat-roll-consequence">{consequence}</span>}
    {open&&createPortal(<div ref={tooltipRef} id={descriptionId} className="roll-details-tooltip" role="tooltip"
      style={{left:position.left,top:position.top}}>
      <strong>{details.name}</strong>
      <span className="roll-detail-type">{details.rollType}{details.mode&&details.mode!=='normal'?` · ${details.mode==='advantage'?'Vantagem':'Desvantagem'}`:''}</span>
      <div><b>Dados:</b> {details.diceExpression}</div>
      <div><b>Resultados:</b> {rolls.join(' + ')||'—'}{details.alternateRolls?.length?` (alternativo: ${details.alternateRolls.join(', ')})`:''}</div>
      {(details.discardedRolls?.length||0)>0&&<div><b>Dados descartados:</b> {(details.discardedRolls||[]).join(', ')}</div>}
      {details.attribute&&<div><b>Atributo:</b> {details.attribute}</div>}
      {details.proficiencyBonus!=null&&<div><b>Bônus de proficiência:</b> +{details.proficiencyBonus}</div>}
      {details.naturalRoll!=null&&<div><b>Resultado natural:</b> {details.naturalRoll}</div>}
      {modifiers.length>0&&<div className="roll-detail-modifiers"><b>Modificadores:</b>{modifiers.map((item,index)=><span key={`${item.label}-${index}`}>{item.label}: {item.value<0?'−':'+'}{Math.abs(item.value)}</span>)}</div>}
      <div className="roll-detail-equation">{resultLine}</div>
      <strong className="roll-detail-total">Total: {details.total}</strong>
    </div>,document.body)}
  </span>
}

function App() {
  const [view,setView]=useState<View>('login')
  const [profile,setProfile]=useState<Profile|null>(null)
  const [campaigns,setCampaigns]=useState<Campaign[]>([])
  const [campaign,setCampaign]=useState<any|null>(null)
  const [invites,setInvites]=useState<Invite[]>([])
  const [friends,setFriends]=useState<Friend[]>([])
  const [friendRequests,setFriendRequests]=useState<FriendRequest[]>([])
  const [notifications,setNotifications]=useState<{unreadCount:number;items:Notification[]}>({unreadCount:0,items:[]})
  const [loading,setLoading]=useState(true)
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [error,setError]=useState('')
  // (recuperação de senha agora é via link de e-mail do Supabase; sem token manual)
  const [createOpen,setCreateOpen]=useState(false)
  const [inviteOpen,setInviteOpen]=useState(false)
  const [search,setSearch]=useState('')
  const [searchResults,setSearchResults]=useState<Friend[]>([])
  const [hub,setHub]=useState<CampaignChannel|null>(null)
  const profileCacheRef=useRef(new Map<string,{displayName:string;username:string;avatarUrl:string|null}>())
  const [connectionStatus,setConnectionStatus]=useState<'disconnected'|'connecting'|'connected'|'reconnecting'>('disconnected')
  const [presence,setPresence]=useState<any[]>([])
  const [chatMessages,setChatMessages]=useState<any[]>([])
  const [chatText,setChatText]=useState('')
  const [initiativeEntries,setInitiativeEntries]=useState<any[]>([])
  const [chatWidth,setChatWidth]=useState(()=>Math.max(260,Math.min(520,Number(localStorage.getItem('cotvrpg-chat-width')||360))))
  const rightPanelResizeRef=useRef<{pointerId:number;startX:number;width:number}|null>(null)
  const [sessionAudioUrl,setSessionAudioUrl]=useState('')
  const [sessionAudioVolume,setSessionAudioVolume]=useState(()=>Number(localStorage.getItem('cotvrpg-audio-volume')||70)/100)
  const [sessionAudioPlaying,setSessionAudioPlaying]=useState(false)
  const sessionAudioRef=useRef<HTMLAudioElement|null>(null)
  const [maps,setMaps]=useState<MapData[]>([])
  const [activeMap,setActiveMap]=useState<MapData|null>(null)
  const [tokenAssets,setTokenAssets]=useState<TokenAsset[]>([])
  const [mapTokens,setMapTokens]=useState<MapTokenData[]>([])
  const [selectedTokenId,setSelectedTokenId]=useState<string|null>(null)
  const activeMapIdRef=useRef<string|null>(null)
  activeMapIdRef.current=activeMap?.id||null
  const [mapManagerOpen,setMapManagerOpen]=useState(false)
  const [mapCreateOpen,setMapCreateOpen]=useState(false)
  const [toolRailCollapsed,setToolRailCollapsed]=useState(false)
  const [rightPanelOpen,setRightPanelOpen]=useState(true)
  const [rightTab,setRightTab]=useState<'chat'|'players'|'characters'|'library'|'turns'|'settings'>('chat')
  const [canvasTool,setCanvasTool]=useState<'select'|'pan'|'light'|'wall'|'fog-reveal'|'fog-hide'>('select')
  const [campaignEditOpen,setCampaignEditOpen]=useState(false)
  const [agendaOpen,setAgendaOpen]=useState(false)
  const [agendaEvents,setAgendaEvents]=useState<any[]>([])
  const [mapLights,setMapLights]=useState<MapLightData[]>([])
  const [mapWalls,setMapWalls]=useState<MapWallData[]>([])
  const [mapFog,setMapFog]=useState<MapFogAreaData[]>([])
  const [sheetTemplates,setSheetTemplates]=useState<SheetTemplate[]>([])
  const [characterSheets,setCharacterSheets]=useState<CharacterSheet[]>([])
  const [characterCreateOpen,setCharacterCreateOpen]=useState(false)
  const [selectedCharacter,setSelectedCharacter]=useState<CharacterSheet|null>(null)
  const [sheetDisplayMode]=useState<'modal'|'floating'|'separate'>(
    ()=>((localStorage.getItem('cotvrpg-sheet-display') as 'modal'|'floating'|'separate')||'modal')
  )
  const [isSheetPopup]=useState(()=>new URLSearchParams(window.location.search).get('sheetPopup')==='1')

  useEffect(()=>{
    const theme=profile?.preferences?.theme||'dark'
    document.documentElement.dataset.theme=theme
  },[profile?.preferences?.theme])

  useEffect(()=>{
    if(view!=='table')setCanvasTool('select')
  },[view])

  useEffect(()=>{
    const audio=sessionAudioRef.current
    if(!audio)return
    audio.volume=sessionAudioVolume
    if(sessionAudioPlaying)void audio.play().catch(()=>{})
    else audio.pause()
  },[sessionAudioPlaying,sessionAudioVolume,sessionAudioUrl])

  useEffect(()=>{
    if(!campaign || (view!=='campaign' && view!=='table'))return
    let cancelled=false
    Promise.all([
      api(`/campaigns/${campaign.id}/characters`).catch(()=>[]),
      api(`/campaigns/${campaign.id}/characters/templates`).catch(()=>[])
    ]).then(([characters,templates])=>{
      if(cancelled)return
      setCharacterSheets(characters)
      setSheetTemplates(templates)
    })
    return ()=>{cancelled=true}
  },[campaign?.id,view])

  async function refreshLobby() {
    try {
      const [c,i,n]=await Promise.all([api('/campaigns'),api('/invites'),api('/notifications')])
      setCampaigns(c);setInvites(i);setNotifications(n)
    } catch(e){setError(e instanceof Error?e.message:'Erro ao carregar o lobby')}
  }
  async function refreshSocial() {
    try { const [f,r]=await Promise.all([api('/friends'),api('/friends/requests')]);setFriends(f);setFriendRequests(r) }
    catch(e){setError(e instanceof Error?e.message:'Erro ao carregar amigos')}
  }
  useEffect(()=>{
    authApi.loadProfile()
      .then(p=>{
        if(p){
          setProfile(p as Profile)
          if(!isSheetPopup){setView('lobby');refreshLobby();refreshSocial()}
        }else setView('login')
      })
      .catch(()=>setView('login'))
      .finally(()=>setLoading(false))
    const {data:sub}=supabase.auth.onAuthStateChange((event)=>{
      if(event==='PASSWORD_RECOVERY')setView('reset')
      if(event==='SIGNED_OUT'){setProfile(null);setCampaigns([]);setView('login')}
    })
    return ()=>sub.subscription.unsubscribe()
  },[])

  useEffect(()=>{
    if(isSheetPopup || typeof BroadcastChannel==='undefined')return
    const channel=new BroadcastChannel('cotvrpg-sheet-sync')
    channel.onmessage=event=>{
      const payload=event.data||{}
      const incoming=payload.character as CharacterSheet|undefined
      if(payload.type==='saved'&&incoming){
        setCharacterSheets(items=>items.map(item=>item.id===incoming.id?incoming:item))
        setSelectedCharacter(current=>{
          if(!current||current.id!==incoming.id)return current
          return Date.parse(incoming.updatedAt)>Date.parse(current.updatedAt)?incoming:current
        })
      }
      if(payload.type==='deleted'&&payload.characterId){
        setCharacterSheets(items=>items.filter(item=>item.id!==payload.characterId))
        setSelectedCharacter(current=>current?.id===payload.characterId?null:current)
      }
    }
    return ()=>channel.close()
  },[isSheetPopup])



  // Envolve uma ação de auth do Supabase com os estados de busy/erro/mensagem.
  async function runAuth(action:()=>Promise<void>) {
    setBusy(true);setError('');setMessage('')
    try{await action()}
    catch(e){setError(e instanceof Error?e.message:'Erro inesperado')}
    finally{setBusy(false)}
  }
  function handleLoginEvent(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form=new FormData(event.currentTarget)
    void runAuth(async()=>{
      await authApi.signIn(String(form.get('identifier')||''),String(form.get('password')||''))
      const p=await authApi.loadProfile()
      if(p){setProfile(p as Profile);setView('lobby');refreshLobby();refreshSocial();setMessage('Login realizado')}
    })
  }
  function handleRegister(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form=new FormData(event.currentTarget)
    void runAuth(async()=>{
      const {needsConfirmation}=await authApi.register({
        username:String(form.get('username')||''),
        displayName:String(form.get('displayName')||''),
        email:String(form.get('email')||''),
        password:String(form.get('password')||''),
        confirmPassword:String(form.get('confirmPassword')||''),
      })
      if(needsConfirmation){setView('login');setMessage('Conta criada! Confirme o e-mail para entrar.');return}
      const p=await authApi.loadProfile()
      if(p){setProfile(p as Profile);setView('lobby');refreshLobby();refreshSocial();setMessage('Conta criada')}
    })
  }
  function handleForgot(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();const form=new FormData(event.currentTarget)
    void runAuth(async()=>{
      await authApi.requestPasswordReset(String(form.get('email')||''))
      setMessage('Se o e-mail existir, enviamos um link de recuperação.')
    })
  }
  function handleReset(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();const form=new FormData(event.currentTarget)
    void runAuth(async()=>{
      await authApi.applyNewPassword(String(form.get('password')||''),String(form.get('confirmPassword')||''))
      setView('login');setMessage('Senha redefinida. Entre com a nova senha.')
    })
  }
  async function logout() {
    setBusy(true)
    try{await authApi.signOut();setProfile(null);setCampaigns([]);setView('login');setMessage('Você saiu da conta')}
    catch(e){setError(e instanceof Error?e.message:'Erro ao sair')}
    finally{setBusy(false)}
  }
  async function saveProfile(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();const form=new FormData(event.currentTarget);setBusy(true);setError('');setMessage('')
    try{const data=await authApi.saveProfile({displayName:String(form.get('displayName')||''),avatarUrl:String(form.get('avatarUrl')||'')||null,theme:String(form.get('theme')||'dark'),language:String(form.get('language')||'pt-BR'),notificationsEnabled:form.get('notifications')==='on'});setProfile(data as Profile);document.documentElement.dataset.theme=String(form.get('theme'));setMessage('Perfil salvo')}
    catch(e){setError(e instanceof Error?e.message:'Erro ao salvar')}finally{setBusy(false)}
  }
  async function changePassword(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();const form=new FormData(event.currentTarget);setBusy(true);setError('');setMessage('')
    try{await authApi.changePassword(profile?.email||'',String(form.get('currentPassword')||''),String(form.get('newPassword')||''),String(form.get('confirmNewPassword')||''));setMessage('Senha alterada com sucesso');event.currentTarget.reset()}
    catch(e){setError(e instanceof Error?e.message:'Erro ao alterar senha')}finally{setBusy(false)}
  }
  async function saveCampaign(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if(!campaign)return
    const form=new FormData(event.currentTarget)
    setBusy(true);setError('');setMessage('')
    try{
      const updated=await api(`/campaigns/${campaign.id}`,'PUT',{
        name:form.get('name'),description:form.get('description')||'',systemName:form.get('systemName'),
        coverUrl:form.get('coverUrl')||null,privacy:form.get('privacy')
      })
      setCampaign(updated);setCampaignEditOpen(false);setMessage('Campanha atualizada')
    }catch(e){setError(e instanceof Error?e.message:'Erro ao editar campanha')}
    finally{setBusy(false)}
  }
  async function saveScheduleEvent(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if(!campaign)return
    const form=new FormData(event.currentTarget)
    setBusy(true);setError('');setMessage('')
    try{
      const eventId=String(form.get('eventId')||'')
      const startsAt=new Date(String(form.get('startsAt'))).toISOString()
      const endsValue=String(form.get('endsAt')||'')
      const body={title:form.get('title')||'',startsAt,endsAt:endsValue?new Date(endsValue).toISOString():null,description:form.get('description')||''}
      const saved=eventId
        ? await api(`/campaigns/${campaign.id}/schedule/${eventId}`,'PUT',body)
        : await api(`/campaigns/${campaign.id}/schedule`,'POST',body)
      setAgendaEvents(items=>eventId?items.map(item=>item.id===eventId?saved:item):[saved,...items].sort((a,b)=>new Date(a.startsAt).getTime()-new Date(b.startsAt).getTime()))
      setAgendaOpen(false);setMessage(eventId?'Evento atualizado':'Evento criado')
    }catch(e){setError(e instanceof Error?e.message:'Erro ao salvar evento')}
    finally{setBusy(false)}
  }
  async function deleteScheduleEvent(eventId:string) {
    if(!campaign||!confirm('Remover este evento da agenda?'))return
    try{
      await api(`/campaigns/${campaign.id}/schedule/${eventId}`,'DELETE')
      setAgendaEvents(items=>items.filter(item=>item.id!==eventId));setMessage('Evento removido')
    }catch(e){setError(e instanceof Error?e.message:'Erro ao remover evento')}
  }

  async function openCampaign(id:string) {
    setBusy(true);setError('')
    try{
      const data=await api(`/campaigns/${id}`)
      setCampaign(data)
      setView('campaign')
      setCanvasTool('select')
      const [sheets,templates]=await Promise.all([
        api(`/campaigns/${id}/characters`).catch(()=>[]),
        api(`/campaigns/${id}/characters/templates`).catch(()=>[])
      ])
      setCharacterSheets(sheets)
      setSheetTemplates(templates)
      setSelectedCharacter(null)
      const agenda=await api(`/campaigns/${id}/schedule`).catch(()=>[])
      setAgendaEvents(agenda)
      const campaignMaps=await api(`/campaigns/${id}/maps`).catch(()=>[])
      setMaps(campaignMaps)
      setActiveMap(campaignMaps[0]||null)
      setMapTokens([])
      setSelectedTokenId(null)
    }catch(e){
      setError(e instanceof Error?e.message:'Erro ao abrir campanha')
    }finally{
      setBusy(false)
    }
  }
  async function enterTable() {
    if(!campaign)return
    setView('table')
    setCanvasTool('select')
    setMapManagerOpen(false)
    await connectToCampaign(campaign.id)
  }
  async function leaveTable() {
    if(!campaign)return
    setSelectedCharacter(null)
    if(hub){await hub.invoke('LeaveCampaign',campaign.id).catch(()=>{});await hub.stop()}
    setView('campaign')
    setRightPanelOpen(true)
  }
    async function createMap(event:FormEvent<HTMLFormElement>) {
      event.preventDefault()
      if(!campaign)return
      const form=new FormData(event.currentTarget)
      setBusy(true);setError('')
      try{
        const map=await api(`/campaigns/${campaign.id}/maps`,'POST',{
          name:form.get('mapName'),description:form.get('mapDescription')||null,
          width:Number(form.get('mapWidth')||3000),height:Number(form.get('mapHeight')||2000),
          imageUrl:null,unit:form.get('mapUnit')||'m',scaleSize:Number(form.get('scaleSize')||1.5),
          gridEnabled:true,gridSize:Number(form.get('gridSize')||50),
          gridColor:'#8f98aa',gridOpacity:0.55,gridThickness:1,
          gridOffsetX:0,gridOffsetY:0,backgroundColor:'#171b28',fogEnabled:false
        })
        setMapCreateOpen(false)
        setMaps(items=>[map,...items])
        setActiveMap(map)
        setMessage('Mapa criado')
      }catch(e){setError(e instanceof Error?e.message:'Erro ao criar mapa')}
      finally{setBusy(false)}
    }

    async function updateMap(patch:Partial<MapData>) {
      if(!campaign||!activeMap)return
      const next={...activeMap,...patch}
      try{
        const updated=await api(`/campaigns/${campaign.id}/maps/${activeMap.id}`,'PUT',{
          name:next.name,description:next.description||null,width:next.width,height:next.height,
          imageUrl:next.imageUrl||null,unit:next.unit,scaleSize:next.scaleSize,
          gridEnabled:next.gridEnabled,gridSize:next.gridSize,gridColor:next.gridColor,
          gridOpacity:next.gridOpacity,gridThickness:next.gridThickness,
          gridOffsetX:next.gridOffsetX,gridOffsetY:next.gridOffsetY,
          backgroundColor:next.backgroundColor,fogEnabled:next.fogEnabled
        })
        setActiveMap(updated)
        setMaps(items=>items.map(item=>item.id===updated.id?updated:item))
      }catch(e){setError(e instanceof Error?e.message:'Erro ao salvar mapa')}
    }

    async function saveCamera(camera:CameraState) {
      if(!campaign||!activeMap)return
      try{
        await api(`/campaigns/${campaign.id}/maps/${activeMap.id}/camera`,'POST',{
          cameraX:camera.x,cameraY:camera.y,zoom:camera.zoom
        })
      }catch(e){setError(e instanceof Error?e.message:'Erro ao salvar visualização')}
    }

    async function uploadMapImage(event:FormEvent<HTMLFormElement>) {
      event.preventDefault()
      if(!campaign||!activeMap)return
      const input=(event.currentTarget.elements.namedItem('mapFile') as HTMLInputElement)
      const file=input.files?.[0]
      if(!file)return
      setBusy(true);setError('')
      try{
        const data=await uploadMapImageApi(campaign.id,activeMap.id,file)
        setActiveMap(data)
        setMaps(items=>items.map(item=>item.id===data.id?data:item))
        setMessage('Imagem do mapa importada')
      }catch(e){setError(e instanceof Error?e.message:'Erro ao importar mapa')}
      finally{setBusy(false)}
    }

    async function importAtlasPackage(event:FormEvent<HTMLFormElement>) {
      event.preventDefault()
      if(!campaign)return
      const input=event.currentTarget.elements.namedItem('atlasFile') as HTMLInputElement
      const file=input.files?.[0]
      if(!file)return
      setBusy(true);setError('')
      try{
        // TODO: a importação de pacotes .atlas-map.zip (descompactar + validar manifesto)
        // ainda não foi portada para o Supabase. Crie o mapa e importe a imagem (PNG/JPG).
        void file
        throw new Error('A importação de pacotes ATLAS ainda não está disponível. Crie um mapa e use "Importar imagem".')
      }catch(e){setError(e instanceof Error?e.message:'Erro ao importar pacote ATLAS')}
      finally{setBusy(false)}
    }

    async function deleteActiveMap() {
      if(!campaign||!activeMap)return
      if(!confirm('Excluir este mapa?'))return
      try{
        await api(`/campaigns/${campaign.id}/maps/${activeMap.id}`,'DELETE')
        const remaining=maps.filter(item=>item.id!==activeMap.id)
        setMaps(remaining)
        setActiveMap(remaining[0]||null)
        setMapManagerOpen(false)
        setMessage('Mapa excluído')
      }catch(e){setError(e instanceof Error?e.message:'Erro ao excluir mapa')}
    }

  async function connectToCampaign(id:string) {
    if(hub?.state==='connected'){
      await hub.invoke('LeaveCampaign',campaign?.id||id).catch(()=>{})
      await hub.stop()
    }
    setConnectionStatus('connecting')
    const resolveProfile=async(uid:string)=>{
      const member=(campaign?.members||[]).find((x:any)=>x.id===uid)
      if(member)return {displayName:member.displayName,username:member.username,avatarUrl:member.avatarUrl??null}
      const cached=profileCacheRef.current.get(uid)
      if(cached)return cached
      const {data}=await supabase.from('profiles').select('username,display_name,avatar_url').eq('id',uid).maybeSingle()
      const resolved={displayName:data?.display_name||'',username:data?.username||'',avatarUrl:data?.avatar_url??null}
      profileCacheRef.current.set(uid,resolved)
      return resolved
    }
    const connection=createCampaignChannel({
      campaignId:id,
      me:{userId:profile?.id||'',displayName:profile?.displayName||'',username:profile?.username||'',avatarUrl:profile?.avatarUrl??null,role:campaign?.role||'player'},
      resolveProfile,
    })
    connection.onreconnecting(()=>setConnectionStatus('reconnecting'))
    connection.onreconnected(async()=>{setConnectionStatus('connected');await connection.invoke('JoinCampaign',id)})
    connection.onclose(()=>setConnectionStatus('disconnected'))
    connection.on('presenceUpdated',(event:any)=>{
      setPresence(event.users||[])
    })
    connection.on('chatMessage',(event:any)=>{
      setChatMessages(items=>{
        if(items.some(x=>x.id===event.id))return items
        return [...items,event]
      })
      if(event.serverManagedHp){
        const snapshot=event.serverManagedHp as ServerManagedHp
        setCharacterSheets(items=>items.map(item=>mergeServerManagedHp(item,snapshot)))
        setSelectedCharacter((current:CharacterSheet|null)=>current?mergeServerManagedHp(current,snapshot):current)
      }
    })
    connection.on('sessionAudioUpdated',(event:any)=>{
      if(event.url)setSessionAudioUrl(event.url)
      setSessionAudioVolume(event.volume??sessionAudioVolume)
      setSessionAudioPlaying(Boolean(event.playing))
    })
    connection.on('characterSheetUpdated',(updated:any)=>{
      setCharacterSheets(items=>items.map(item=>{
        if(item.id!==updated.id)return item
        const currentTime=Date.parse(item.updatedAt)
        const incomingTime=Date.parse(updated.updatedAt)
        if(Number.isFinite(currentTime)&&Number.isFinite(incomingTime)&&currentTime>incomingTime)return item
        return updated
      }))
      setSelectedCharacter(current=>{
        if(!current||current.id!==updated.id)return current
        const currentTime=Date.parse(current.updatedAt)
        const incomingTime=Date.parse(updated.updatedAt)
        if(Number.isFinite(currentTime)&&Number.isFinite(incomingTime)&&currentTime>incomingTime)return current
        return updated
      })
    })
    connection.on('initiativeUpdated',(entry:any)=>{
      setInitiativeEntries(items=>{
        const others=items.filter(item=>item.characterId!==entry.characterId)
        return [...others,entry].sort((left,right)=>{
          if(left.result!==right.result)return right.result-left.result
          const leftName=left.name||''
          const rightName=right.name||''
          return leftName.localeCompare(rightName,'pt-BR',{sensitivity:'base'})
        })
      })
    })
    connection.on('mapTokenCreated',(token:MapTokenData)=>applyTokenUpdate(token))
    connection.on('mapTokenUpdated',(token:MapTokenData)=>applyTokenUpdate(token))
    connection.on('mapTokenRemoved',(event:{mapId:string;id:string})=>{
      if(event.mapId!==activeMapIdRef.current)return
      setMapTokens(items=>items.filter(token=>token.id!==event.id))
      setSelectedTokenId(current=>current===event.id?null:current)
    })
    connection.on('mapTokenDeleted',(event:{mapId:string;id:string})=>{
      if(event.mapId!==activeMapIdRef.current)return
      setMapTokens(items=>items.filter(token=>token.id!==event.id))
      setSelectedTokenId(current=>current===event.id?null:current)
    })
    connection.on('mapLightCreated',(light:MapLightData)=>{if(light.mapId===activeMapIdRef.current)setMapLights(items=>[...items,light])})
    connection.on('mapLightUpdated',(light:MapLightData)=>{if(light.mapId===activeMapIdRef.current)setMapLights(items=>items.map(item=>item.id===light.id?light:item))})
    connection.on('mapLightDeleted',(event:{mapId:string;id:string})=>{if(event.mapId===activeMapIdRef.current)setMapLights(items=>items.filter(item=>item.id!==event.id))})
    connection.on('mapWallCreated',(wall:MapWallData)=>{if(wall.mapId===activeMapIdRef.current)setMapWalls(items=>[...items,wall])})
    connection.on('mapWallUpdated',(wall:MapWallData)=>{if(wall.mapId===activeMapIdRef.current)setMapWalls(items=>items.map(item=>item.id===wall.id?wall:item))})
    connection.on('mapWallDeleted',(event:{mapId:string;id:string})=>{if(event.mapId===activeMapIdRef.current)setMapWalls(items=>items.filter(item=>item.id!==event.id))})
    connection.on('mapFogUpdated',(area:MapFogAreaData)=>{if(area.mapId===activeMapIdRef.current)setMapFog(items=>[...items,area])})
    connection.on('mapFogDeleted',(event:{mapId:string;id:string})=>{if(event.mapId===activeMapIdRef.current)setMapFog(items=>items.filter(item=>item.id!==event.id))})
    setHub(connection)
    try{
      await connection.start()
      setConnectionStatus('connected')
      await connection.invoke('JoinCampaign',id)
      const history=await api(`/campaigns/${id}/chat?take=50`)
      setChatMessages(history)
      const initiative=await api(`/campaigns/${id}/characters/initiative`).catch(()=>[])
      setInitiativeEntries(Array.isArray(initiative)?initiative.sort((left:any,right:any)=>{
        if(left.result!==right.result)return right.result-left.result
        return String(left.name||'').localeCompare(String(right.name||''),'pt-BR',{sensitivity:'base'})
      }):[])
    }catch(e){
      setConnectionStatus('disconnected')
      setError(e instanceof Error?e.message:'Falha ao conectar à sala.')
    }
  }

  function applyTokenUpdate(token:MapTokenData) {
    if(token.mapId!==activeMapIdRef.current)return
    setMapTokens(items=>{
      const current=items.find(item=>item.id===token.id)
      if(current&&current.version>=token.version)return items
      return current?items.map(item=>item.id===token.id?token:item):[...items,token]
    })
  }

  useEffect(()=>{
    if(view!=='table'||!campaign||!activeMap){
      setMapTokens([])
      setTokenAssets([])
      setSelectedTokenId(null)
      return
    }
    let cancelled=false
    Promise.all([
      api(`/campaigns/${campaign.id}/maps/${activeMap.id}/tokens`),
      api(`/campaigns/${campaign.id}/maps/${activeMap.id}/vision-state`).catch(()=>({lights:[],walls:[],fog:[]})),
      campaign.role==='owner'?api(`/campaigns/${campaign.id}/token-assets`):Promise.resolve([])
    ]).then(([tokens,vision,assets])=>{
      if(cancelled)return
      setMapTokens(tokens)
      setMapLights(vision.lights||[])
      setMapWalls(vision.walls||[])
      setMapFog(vision.fog||[])
      setTokenAssets(assets)
      setSelectedTokenId(current=>tokens.some((token:MapTokenData)=>token.id===current)?current:null)
    }).catch(e=>{
      if(!cancelled)setError(e instanceof Error?e.message:'Erro ao carregar tokens')
    })
    return ()=>{cancelled=true}
  },[view,campaign?.id,campaign?.role,activeMap?.id])

  async function uploadTokenAsset(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if(!campaign)return
    const form=event.currentTarget
    const input=form.elements.namedItem('tokenFile') as HTMLInputElement
    const file=input.files?.[0]
    if(!file)return
    setBusy(true);setError('')
    try{
      const data=await uploadTokenAssetApi(campaign.id,file)
      setTokenAssets(items=>items.some(asset=>asset.id===data.id)?items:[data,...items])
      form.reset()
      setMessage('Imagem adicionada à biblioteca da campanha')
    }catch(e){setError(e instanceof Error?e.message:'Erro ao importar imagem')}
    finally{setBusy(false)}
  }

  async function createToken(asset:TokenAsset, source?:MapTokenData) {
    if(!campaign||!activeMap)return
    setBusy(true);setError('')
    try{
      const token=await api(`/campaigns/${campaign.id}/maps/${activeMap.id}/tokens`,'POST',{
        assetId:source?.assetId||asset.id,
        name:source?`${source.name} (cópia)`:asset.fileName.replace(/\.[^.]+$/,''),
        type:source?.type||'decorative',
        x:source?source.x+activeMap.gridSize:activeMap.width/2,
        y:source?source.y+activeMap.gridSize:activeMap.height/2,
        size:source?.size||(activeMap.gridEnabled?activeMap.gridSize:50),
        rotation:source?.rotation||0,
        ownerUserId:source?.ownerUserId||null,
        controllerUserId:source?.controllerUserId||null
      })
      applyTokenUpdate(token)
      setSelectedTokenId(token.id)
      setMessage(source?'Token duplicado':'Token adicionado ao mapa')
    }catch(e){setError(e instanceof Error?e.message:'Erro ao criar token')}
    finally{setBusy(false)}
  }

  async function saveToken(token:MapTokenData) {
    if(!campaign||!activeMap)return
    try{
      const updated=await api(`/campaigns/${campaign.id}/maps/${activeMap.id}/tokens/${token.id}`,'PUT',{
        expectedVersion:token.version,assetId:token.assetId,name:token.name,type:token.type,
        x:token.x,y:token.y,size:token.size,rotation:token.rotation,locked:token.locked,
        visible:token.visible,ownerUserId:token.ownerUserId||null,
        controllerUserId:token.controllerUserId||null
      })
      applyTokenUpdate(updated)
    }catch(e){
      setError(e instanceof Error?e.message:'Erro ao salvar token')
      if(campaign&&activeMap){
        try{setMapTokens(await api(`/campaigns/${campaign.id}/maps/${activeMap.id}/tokens`))}
        catch(refreshError){setError(refreshError instanceof Error?refreshError.message:'Erro ao atualizar tokens')}
      }
    }
  }

  async function deleteSelectedToken() {
    if(!campaign||!activeMap)return
    const selected=mapTokens.find(token=>token.id===selectedTokenId)
    if(!selected||!confirm(`Excluir o token "${selected.name}"?`))return
    try{
      await api(`/campaigns/${campaign.id}/maps/${activeMap.id}/tokens/${selected.id}`,'DELETE')
      setMapTokens(items=>items.filter(token=>token.id!==selected.id))
      setSelectedTokenId(null)
    }catch(e){setError(e instanceof Error?e.message:'Erro ao excluir token')}
  }

  async function createMapLight(x:number,y:number) {
    if(!campaign||!activeMap||campaign.role!=='owner')return
    try{
      await api(`/campaigns/${campaign.id}/maps/${activeMap.id}/lights`,'POST',{
        expectedVersion:0,x,y,radius:300,intensity:1,color:'#ffcc88',opacity:0.65,type:'normal',enabled:true
      })
    }catch(e){setError(e instanceof Error?e.message:'Erro ao criar luz')}
  }
  async function createMapWall(x1:number,y1:number,x2:number,y2:number) {
    if(!campaign||!activeMap||campaign.role!=='owner')return
    if(Math.hypot(x2-x1,y2-y1)<4)return
    try{
      await api(`/campaigns/${campaign.id}/maps/${activeMap.id}/walls`,'POST',{
        expectedVersion:0,x1,y1,x2,y2,thickness:8,blocksVision:true,blocksLight:true
      })
    }catch(e){setError(e instanceof Error?e.message:'Erro ao criar parede')}
  }
  async function createMapFog(mode:'revealed'|'hidden',x:number,y:number) {
    if(!campaign||!activeMap||campaign.role!=='owner')return
    try{
      await api(`/campaigns/${campaign.id}/maps/${activeMap.id}/fog`,'POST',{
        expectedVersion:0,mode,x,y,radius:200
      })
    }catch(e){setError(e instanceof Error?e.message:'Erro ao atualizar névoa')}
  }

  async function duplicateSelectedToken() {
    const asset=tokenAssets.find(item=>item.id===selectedToken?.assetId)
    if(selectedToken&&asset)await createToken(asset,selectedToken)
  }

  const selectedToken=mapTokens.find(token=>token.id===selectedTokenId)||null
  const canEditSelected=Boolean(selectedToken&&(
    campaign?.role==='owner'||
    (!selectedToken.locked&&selectedToken.controllerUserId===profile?.id)
  ))

  async function sendChat(event:FormEvent) {
    event.preventDefault()
    if(!campaign||!chatText.trim())return
    const content=chatText.trim()
    setChatText('')
    try{
      await api(`/campaigns/${campaign.id}/chat`,'POST',{content})
    }catch(e){
      setChatText(content)
      setError(e instanceof Error?e.message:'Erro ao enviar mensagem')
    }
  }

  async function rollInitiative(characterId:string) {
    if(!campaign)return
    try{
      await api(`/campaigns/${campaign.id}/characters/initiative/${characterId}/roll`,'POST',{})
    }catch(e){
      setError(e instanceof Error?e.message:'Erro ao rolar iniciativa')
    }
  }

  async function sendRollToChat(message:string,rollDetails?:CharacterRollDetails,messageType?:'card') {
    if(!campaign)return undefined
    try{
      const response:{rollDetails?:CharacterRollDetails|null;serverManagedHp?:ServerManagedHp|null}=await api(`/campaigns/${campaign.id}/chat`,'POST',{content:message,rollDetails,messageType})
      const serverManagedHp=response.serverManagedHp||undefined
      if(serverManagedHp){
        setCharacterSheets(items=>items.map(item=>mergeServerManagedHp(item,serverManagedHp)))
        setSelectedCharacter((current:CharacterSheet|null)=>current?mergeServerManagedHp(current,serverManagedHp):current)
      }
      return response.rollDetails
        ? {...response.rollDetails,serverManagedHp}
        : undefined
    }catch(e){
      setError(e instanceof Error?e.message:'Erro ao enviar rolagem ao chat')
      return undefined
    }
  }
  function resizeRightPanelBy(delta:number) {
    const maximum=Math.min(520,Math.floor(window.innerWidth*.45))
    const minimum=Math.min(260,maximum)
    const width=Math.max(minimum,Math.min(maximum,chatWidth+delta))
    setChatWidth(width)
    localStorage.setItem('cotvrpg-chat-width',String(width))
  }
  function startRightPanelResize(event:ReactPointerEvent<HTMLDivElement>) {
    if(!rightPanelOpen||window.innerWidth<=760)return
    event.preventDefault()
    rightPanelResizeRef.current={pointerId:event.pointerId,startX:event.clientX,width:chatWidth}
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function moveRightPanelResize(event:ReactPointerEvent<HTMLDivElement>) {
    const drag=rightPanelResizeRef.current
    if(!drag||drag.pointerId!==event.pointerId)return
    const maximum=Math.min(520,Math.floor(window.innerWidth*.45))
    const minimum=Math.min(260,maximum)
    setChatWidth(Math.max(minimum,Math.min(maximum,drag.width+drag.startX-event.clientX)))
  }
  function finishRightPanelResize(event:ReactPointerEvent<HTMLDivElement>) {
    const drag=rightPanelResizeRef.current
    if(!drag||drag.pointerId!==event.pointerId)return
    const maximum=Math.min(520,Math.floor(window.innerWidth*.45))
    const minimum=Math.min(260,maximum)
    const width=Math.max(minimum,Math.min(maximum,drag.width+drag.startX-event.clientX))
    rightPanelResizeRef.current=null
    setChatWidth(width)
    localStorage.setItem('cotvrpg-chat-width',String(width))
  }
  async function createCampaign(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();const form=new FormData(event.currentTarget)
    setBusy(true);setError('')
    try{const data=await api('/campaigns','POST',{name:form.get('name'),description:form.get('description'),systemName:form.get('system'),coverUrl:form.get('coverUrl')||null,privacy:form.get('privacy')});setCreateOpen(false);setCampaign(data);setView('campaign');await refreshLobby();setMessage('Campanha criada')}
    catch(e){setError(e instanceof Error?e.message:'Erro ao criar campanha')}finally{setBusy(false)}
  }
  async function respondInvite(invite:Invite,action:'accept'|'decline') {
    setBusy(true)
    try{await api(`/invites/${invite.id}/respond`,'POST',{action});await refreshLobby();if(action==='accept')await openCampaign(invite.campaignId)}
    catch(e){setError(e instanceof Error?e.message:'Erro ao responder convite')}finally{setBusy(false)}
  }
  async function createInvite(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();if(!campaign)return;const form=new FormData(event.currentTarget)
    setBusy(true)
    try{const data=await api(`/campaigns/${campaign.id}/invites`,'POST',{username:form.get('username')||null,expirationDays:7});setInviteOpen(false);setMessage(`Convite criado${data.code?'':' para o usuário'}`)}
    catch(e){setError(e instanceof Error?e.message:'Erro ao convidar')}finally{setBusy(false)}
  }
  async function joinByCode(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();const form=new FormData(event.currentTarget)
    const code=String(form.get('code')||'').trim()
    if(!code)return
    setBusy(true)
    try{
      const data=await api('/campaigns/join','POST',{code})
      event.currentTarget.reset()
      await refreshLobby()
      await openCampaign(data.campaignId)
      setMessage(data.alreadyMember?'Você já participa desta campanha.':`Você entrou em ${data.name}!`)
    }
    catch(e){setError(e instanceof Error?e.message:'Erro ao entrar na campanha')}finally{setBusy(false)}
  }
  async function regenerateInviteCode() {
    if(!campaign)return
    if(!confirm('Gerar um novo código? O código atual deixará de funcionar.'))return
    setBusy(true)
    try{const data=await api(`/campaigns/${campaign.id}/invite-code`,'POST');setCampaign((current:any)=>current?{...current,inviteCode:data.inviteCode}:current);setMessage('Novo código de convite gerado')}
    catch(e){setError(e instanceof Error?e.message:'Erro ao gerar código')}finally{setBusy(false)}
  }
  async function copyInviteCode() {
    if(!campaign?.inviteCode)return
    try{await navigator.clipboard.writeText(campaign.inviteCode);setMessage('Código copiado')}
    catch{setMessage(`Código: ${campaign.inviteCode}`)}
  }
  async function searchUsers(value:string) {
    setSearch(value)
    if(value.trim().length<2){setSearchResults([]);return}
    try{setSearchResults(await api(`/friends/search?query=${encodeURIComponent(value.trim())}`))}catch(e){setSearchResults([])}
  }
  async function sendFriend(userId:string) {
    setBusy(true)
    try{await api('/friends/requests','POST',{recipientId:userId});await refreshSocial();setMessage('Solicitação enviada')}
    catch(e){setError(e instanceof Error?e.message:'Erro ao enviar solicitação')}finally{setBusy(false)}
  }
  async function respondFriend(request:FriendRequest,action:'accept'|'decline'|'cancel') {
    setBusy(true)
    try{await api(`/friends/requests/${request.id}/respond`,'POST',{action});await refreshSocial();setMessage(action==='accept'?'Amizade aceita':'Solicitação atualizada')}
    catch(e){setError(e instanceof Error?e.message:'Erro ao atualizar solicitação')}finally{setBusy(false)}
  }
  async function leaveCampaign() {
    if(!campaign)return
    setBusy(true)
    try{
      if(hub){await hub.invoke('LeaveCampaign',campaign.id).catch(()=>{});await hub.stop()}
      await api(`/campaigns/${campaign.id}/members/${profile?.id}`,'DELETE')
      setCampaign(null);setView('lobby');await refreshLobby();setMessage('Você saiu da campanha')
    }
    catch(e){setError(e instanceof Error?e.message:'Erro ao sair da campanha')}finally{setBusy(false)}
  }

  async function archiveCampaign() {
    if(!campaign || !confirm('Arquivar esta campanha? Ela poderá ser restaurada depois.'))return
    setBusy(true)
    try{
      await api(`/campaigns/${campaign.id}/archive`,'POST',{})
      setCampaign((current:any)=>current?{...current,status:'ended'}:current)
      await refreshLobby()
      setMessage('Campanha arquivada. Você poderá restaurá-la quando quiser.')
    }catch(e){setError(e instanceof Error?e.message:'Erro ao arquivar campanha')}
    finally{setBusy(false)}
  }
  async function restoreCampaign() {
    if(!campaign)return
    setBusy(true)
    try{
      await api(`/campaigns/${campaign.id}/restore`,'POST',{})
      const updated=await api(`/campaigns/${campaign.id}`)
      setCampaign(updated)
      await refreshLobby()
      setMessage('Campanha restaurada.')
    }catch(e){setError(e instanceof Error?e.message:'Erro ao restaurar campanha')}
    finally{setBusy(false)}
  }
  async function permanentlyDeleteCampaign() {
    if(!campaign || !confirm(`Excluir DEFINITIVAMENTE a campanha "${campaign.name}"? Todos os dados relacionados serão removidos. Esta ação não pode ser desfeita.`))return
    if(!confirm('Última confirmação: deseja realmente apagar esta campanha e seus dados?'))return
    setBusy(true)
    try{
      const result=await api(`/campaigns/${campaign.id}`,'DELETE')
      setCampaign(null);setSelectedCharacter(null);setView('lobby')
      await refreshLobby()
      setMessage(result?.storageCleanupPending
        ? 'Campanha excluída, mas alguns arquivos de mídia não puderam ser removidos do armazenamento.'
        : 'Campanha excluída definitivamente.')
    }catch(e){setError(e instanceof Error?e.message:'Erro ao excluir campanha')}
    finally{setBusy(false)}
  }
  async function createCharacter(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if(!campaign)return
    const form=new FormData(event.currentTarget)
    const templateId=String(form.get('templateId')||'')
    const template=sheetTemplates.find(item=>item.id===templateId)
    const systemLabel=`${template?.systemName||''} ${campaign.systemName||''}`.toLowerCase()
    const isCoc=/cthulhu|\bcoc\b/.test(systemLabel)
    const data:Record<string,any>=isCoc?createCocDefaultData():createDefaultSheetData()
    for(const section of template?.sections||[]) {
      for(const field of section.fields||[]) {
        data[field.key]=field.defaultValue??(field.type==='resource'?{current:0,max:0}:field.type==='boolean'?false:field.type==='integer'||field.type==='decimal'||field.type==='attribute'?Number(field.defaultValue||0):'')
      }
    }
    setBusy(true);setError('');setMessage('')
    try{
      const character=await api(`/campaigns/${campaign.id}/characters`,'POST',{
        name:form.get('name'),description:form.get('description')||'',portraitUrl:form.get('portraitUrl')||null,
        templateId:templateId||null,data
      })
      setCharacterSheets(items=>[character,...items])
      setSelectedCharacter(character)
      setCharacterCreateOpen(false)
      setMessage('Personagem criado')
    }catch(e){setError(e instanceof Error?e.message:'Erro ao criar personagem')}
    finally{setBusy(false)}
  }

  async function saveCharacter(payload:{name:string;description:string;portraitUrl:string|null;data:CharacterSheetData}) {
    if(!campaign||!selectedCharacter)return {ok:false,message:'Ficha não está aberta.'}
    const data={...(selectedCharacter.data||{}),...payload.data}
    setBusy(true);setError('');setMessage('')
    try{
      const updated=await api(`/campaigns/${campaign.id}/characters/${selectedCharacter.id}`,'PUT',{
        name:payload.name,description:payload.description,portraitUrl:payload.portraitUrl,
        templateId:selectedCharacter.templateId||null,data,
        expectedUpdatedAt:selectedCharacter.updatedAt
      })
      setCharacterSheets(items=>items.map(item=>item.id===updated.id?updated:item))
      setSelectedCharacter(updated)
      if(typeof BroadcastChannel!=='undefined'){
        const channel=new BroadcastChannel('cotvrpg-sheet-sync')
        channel.postMessage({type:'saved',character:updated})
        channel.close()
      }
      setMessage('Ficha salva')
      return {ok:true,updatedAt:updated.updatedAt}
    }catch(e){
      const status=(e as any)?.status
      if(status===409){
        const latest=(e as any)?.data?.character
        if(latest){
          setCharacterSheets(items=>items.map(item=>item.id===latest.id?latest:item))
          setSelectedCharacter(latest)
        }
        const message='Conflito: outra aba alterou a ficha. Os dados mais recentes foram carregados.'
        setError(message)
        return {ok:false,conflict:true,message}
      }
      const message=e instanceof Error?e.message:'Erro ao salvar ficha'
      setError(message)
      return {ok:false,message}
    }
    finally{setBusy(false)}
  }

  async function deleteCharacter(character:CharacterSheet) {
    if(!campaign||!confirm(`Excluir o personagem "${character.name}"?`))return
    try{
      await api(`/campaigns/${campaign.id}/characters/${character.id}`,'DELETE')
      setCharacterSheets(items=>items.filter(item=>item.id!==character.id))
      setSelectedCharacter(current=>current?.id===character.id?null:current)
      if(typeof BroadcastChannel!=='undefined'){
        const channel=new BroadcastChannel('cotvrpg-sheet-sync')
        channel.postMessage({type:'deleted',characterId:character.id})
        channel.close()
      }
      setMessage('Personagem excluído')
    }catch(e){setError(e instanceof Error?e.message:'Erro ao excluir personagem')}
  }

  async function markNotification(id:string) {
    try{await api(`/notifications/${id}/read`,'POST');await refreshLobby()}catch(e){setError('Erro ao marcar notificação')}
  }

  if(loading)return <main className="app"><div className="loading-card">Recuperando sessão...</div></main>
  if(isSheetPopup){
    const params=new URLSearchParams(window.location.search)
    const campaignId=params.get('campaignId')||''
    const characterId=params.get('characterId')||''
    if(!profile)return <main className="app"><section className="auth-card"><div className="notice error">Entre na plataforma na janela principal antes de abrir uma ficha separada.</div><button onClick={()=>window.close()}>Fechar janela</button></section></main>
    if(!campaignId||!characterId)return <main className="app"><section className="auth-card"><div className="notice error">Link da ficha inválido.</div><button onClick={()=>window.close()}>Fechar janela</button></section></main>
    return <StandaloneCharacterSheet campaignId={campaignId} characterId={characterId}/>
  }
  if(!profile)return (
    <main className="app">
      <section className="brand"><div className="sigil">C</div><div><strong>COTV RPG</strong><span>Plataforma de mesa</span></div></section>
      <section className="auth-card">
        {message&&<div className="notice success">{message}</div>}{error&&<div className="notice error">{error}</div>}
        {view==='login'&&<form onSubmit={handleLoginEvent}><header><p>Bem-vindo de volta</p><h1>Entre na plataforma</h1></header><Field label="E-mail" name="identifier" type="email" required/><Field label="Senha" name="password" type="password" required/><button disabled={busy}>{busy?'Entrando...':'Entrar'}</button><nav><button type="button" className="link" onClick={()=>setView('forgot')}>Esqueci minha senha</button><button type="button" className="link" onClick={()=>setView('register')}>Criar conta</button></nav></form>}
        {view==='register'&&<form onSubmit={handleRegister}><header><p>Nova conta</p><h1>Crie seu aventureiro</h1></header><div className="grid auth-grid"><Field label="Nome de usuário" name="username" required/><Field label="Nome de exibição" name="displayName" required/><Field label="E-mail" name="email" type="email" required/><Field label="Senha" name="password" type="password" required/><Field label="Confirmar senha" name="confirmPassword" type="password" required/></div><button disabled={busy}>{busy?'Criando...':'Criar conta'}</button><nav><button type="button" className="link" onClick={()=>setView('login')}>Já tenho uma conta</button></nav></form>}
        {view==='forgot'&&<form onSubmit={handleForgot}><header><p>Recuperação</p><h1>Encontre sua conta</h1></header><Field label="E-mail" name="email" type="email" required/><button disabled={busy}>{busy?'Solicitando...':'Solicitar recuperação'}</button><nav><button type="button" className="link" onClick={()=>setView('login')}>Voltar</button></nav></form>}
        {view==='reset'&&<form onSubmit={handleReset}><header><p>Nova senha</p><h1>Recupere o acesso</h1></header><Field label="Nova senha" name="password" type="password" required/><Field label="Confirmar nova senha" name="confirmPassword" type="password" required/><button disabled={busy}>{busy?'Redefinindo...':'Redefinir senha'}</button></form>}
      </section>
    </main>
  )

  return (
    <main className={`app lobby-app ${view==='table'?'table-mode':''}`}>
      <aside className="sidebar">
        <div className="brand rail-brand"><div className="sigil">C</div><div><strong>COTV RPG</strong><span>Campanhas</span></div></div>
        <nav className="main-nav">
          <button className={view==='lobby'?'active':''} onClick={()=>setView('lobby')}>Painel</button>
          <button className={view==='friends'?'active':''} onClick={()=>{setView('friends');refreshSocial()}}>Amigos</button>
          <button className={view==='invites'?'active':''} onClick={()=>{setView('invites');refreshLobby()}}>Convites {invites.length>0&&<b>{invites.length}</b>}</button>
          <button className={view==='notifications'?'active':''} onClick={()=>{setView('notifications');refreshLobby()}}>Notificações {notifications.unreadCount>0&&<b>{notifications.unreadCount}</b>}</button>
        </nav>
        <button className="profile-button" onClick={()=>setView('profile')}><span className="mini-avatar">{profile.displayName.slice(0,1).toUpperCase()}</span><span><strong>{profile.displayName}</strong><small>@{profile.username}</small></span></button>
      </aside>
      <section className="lobby-content">
        {message&&<div className="notice success">{message}</div>}{error&&<div className="notice error">{error}</div>}
        {view==='lobby'&&<>
          <header className="lobby-header"><div><p>Área do aventureiro</p><h1>Boas-vindas, {profile.displayName}</h1></div></header>
          <div className="lobby-actions"><button onClick={()=>setCreateOpen(true)}>Nova campanha</button><button className="secondary" onClick={()=>setView('invites')}>Ver convites</button><form className="join-code-form" onSubmit={joinByCode}><input name="code" placeholder="Código de convite" aria-label="Código de convite" maxLength={16}/><button className="secondary" disabled={busy}>Entrar com código</button></form></div>
          <section><div className="section-heading"><div><p>Jogos</p><h2>Minhas campanhas</h2></div></div>
            {campaigns.length?<div className="campaign-grid">{campaigns.map(c=>(
              <article className="campaign-card" key={c.id} onClick={()=>openCampaign(c.id)}>
                <div className="cover">{c.coverUrl?<img src={c.coverUrl} alt=""/>:<div className="cover-placeholder">RPG</div>}</div>
                <div className="campaign-info"><div className="status-line"><span>{c.status==='ended'?'Arquivada':c.role==='owner'?'Mestre':c.role==='player'?'Jogador':'Membro'}</span><span>{c.memberCount} participantes</span></div><h3>{c.name}</h3><p>{c.systemName}</p><small>{c.owner?.displayName||'Mestre'} · {c.privacy==='public'?'Pública':'Privada'}</small></div>
              </article>
            ))}</div>:<Empty title="Nenhuma campanha ainda" body="Crie sua primeira campanha ou aceite um convite recebido." action={()=>setCreateOpen(true)}/>}
          </section>
          <section className="lower-grid">
            <div>
              <div className="section-heading"><div><p>Personagens</p><h2>Fichas</h2></div></div>
              <Empty title="Personagens por campanha" body="Abra uma campanha para criar e editar personagens e suas fichas."/>
            </div>
            <div>
              <div className="section-heading"><div><p>Atividade</p><h2>Convites recebidos</h2></div></div>
              {invites.length?<div className="mini-list">{invites.map(i=><div className="mini-row" key={i.id}>
                <div><strong>{i.campaignName}</strong><small>Convidado por {i.inviter}</small></div>
                <button onClick={()=>respondInvite(i,'accept')}>Aceitar</button>
              </div>)}</div>:<Empty title="Nenhum convite" body="Convites de campanhas aparecerão aqui."/>}
            </div>
          </section>
        </>}
        {view==='campaign'&&campaign&&<>
          <button className="back" onClick={()=>setView('lobby')}>← Lobby</button>
          <header className="campaign-header overview-header"><div className="campaign-cover-large">{campaign.coverUrl?<img src={campaign.coverUrl} alt=""/>:<div>RPG</div>}</div><div><p>{campaign.systemName}</p><h1>{campaign.name}</h1><span>{campaign.memberCount} participantes · {campaign.privacy==='public'?'Pública':'Privada'} · {campaign.role==='owner'?'Você é o mestre':'Participante'}</span></div><div className="campaign-header-actions"><button className="enter-table" onClick={enterTable}>{campaign.role==='owner'?'Iniciar sessão':'Entrar na mesa'}</button>{campaign.role==='owner'&&<button className="secondary" onClick={()=>setCampaignEditOpen(true)}>Editar campanha</button>}</div></header>
          <section className="campaign-body">
            <div className="panel campaign-description"><h3>Sobre a campanha</h3><p>{campaign.description||'Nenhuma descrição adicionada.'}</p></div>
            <div className="panel">
              <div className="section-heading"><div><p>Mesa</p><h3>Participantes</h3></div>{campaign.role==='owner'&&<button onClick={()=>setInviteOpen(true)}>Convidar jogador</button>}</div>
              {campaign.role==='owner'&&campaign.inviteCode&&<div className="invite-code-box">
                <div><small>Código de convite</small><strong className="invite-code-value">{campaign.inviteCode}</strong></div>
                <div className="invite-code-actions">
                  <button type="button" className="secondary" onClick={copyInviteCode}>Copiar</button>
                  <button type="button" className="secondary" onClick={regenerateInviteCode} disabled={busy}>Gerar novo</button>
                </div>
                <small className="invite-code-hint">Compartilhe este código: quem tiver ele entra pela opção “Entrar com código” no lobby.</small>
              </div>}
              <div className="member-list">
                {campaign.members?.map((m:any)=><div className="member" key={m.id}>
                  <span className="mini-avatar">{m.displayName.slice(0,1).toUpperCase()}</span>
                  <div><strong>{m.displayName}</strong><small>@{m.username} · {m.role==='owner'?'Mestre':'Jogador'}</small></div>
                  {campaign.role==='owner' && m.role !== 'owner' && <button className="remove" onClick={async()=>{
                    try{await api(`/campaigns/${campaign.id}/members/${m.id}`,'DELETE');await openCampaign(campaign.id)}
                    catch(e){setError(e instanceof Error?e.message:'Erro ao remover')}
                  }}>Remover</button>}
                </div>)}
              </div>
            </div>
          </section>
          <section className="panel campaign-characters">
            <div className="section-heading"><div><p>Fichas persistentes</p><h2>Personagens da campanha</h2></div><button onClick={()=>setCharacterCreateOpen(true)}>Novo personagem</button></div>
            {characterSheets.length?<div className="character-grid">{characterSheets.map(character=><button className="character-card" key={character.id} onClick={()=>setSelectedCharacter(character)}>
              {character.portraitUrl?<img src={character.portraitUrl} alt=""/>:<span className="character-avatar">{character.name.slice(0,1).toUpperCase()}</span>}
              <div><strong>{character.name}</strong><small>{character.template?.name||'Ficha personalizada'}</small></div>
            </button>)}</div>:<p className="muted">Nenhum personagem criado nesta campanha.</p>}
          </section>
          <section className="panel campaign-schedule">
            <div className="section-heading"><div><p>Próximas sessões</p><h2>Agenda da campanha</h2></div>{campaign.role==='owner'&&<button onClick={()=>setAgendaOpen(true)}>Novo evento</button>}</div>
            {agendaEvents.length?<div className="schedule-list">{agendaEvents.filter((item:any)=>new Date(item.startsAt).getTime()>=Date.now()).map((item:any)=><article className="schedule-event" key={item.id}>
              <div><strong>{item.title||'Sessão agendada'}</strong><span>{new Date(item.startsAt).toLocaleString('pt-BR')}{item.endsAt?` — ${new Date(item.endsAt).toLocaleString('pt-BR')}`:''}</span>{item.description&&<p>{item.description}</p>}</div>
              {campaign.role==='owner'&&<div className="schedule-actions"><button className="secondary" onClick={()=>{setAgendaOpen(true);setTimeout(()=>{const form=document.querySelector<HTMLFormElement>('.schedule-modal');if(form){(form.elements.namedItem('eventId') as HTMLInputElement).value=item.id;(form.elements.namedItem('title') as HTMLInputElement).value=item.title||'';(form.elements.namedItem('startsAt') as HTMLInputElement).value=new Date(item.startsAt).toISOString().slice(0,16);if(item.endsAt)(form.elements.namedItem('endsAt') as HTMLInputElement).value=new Date(item.endsAt).toISOString().slice(0,16);(form.elements.namedItem('description') as HTMLTextAreaElement).value=item.description||''}},0)}}>Editar</button><button className="danger" onClick={()=>deleteScheduleEvent(item.id)}>Remover</button></div>}
            </article>)}</div>:<p className="muted">Nenhum próximo evento agendado.</p>}
          </section>
          {campaign.role==='player'&&<div className="danger-row"><button className="danger" onClick={leaveCampaign} disabled={busy}>Sair da campanha</button></div>}
          {campaign.role==='owner'&&<div className="danger-row">
            {campaign.status==='ended'
              ? <button className="secondary" onClick={restoreCampaign} disabled={busy}>{busy?'Restaurando...':'Restaurar campanha'}</button>
              : <button className="secondary" onClick={archiveCampaign} disabled={busy}>{busy?'Arquivando...':'Arquivar campanha'}</button>}
            <button className="danger" onClick={permanentlyDeleteCampaign} disabled={busy}>{busy?'Processando...':'Excluir definitivamente'}</button>
          </div>}
        </>}
        {view==='table'&&campaign&&<>
          <div className={`table-app ${toolRailCollapsed?'tools-collapsed':'tools-expanded'} ${rightPanelOpen?'panel-open':'panel-collapsed'}`} style={{'--chat-width':`${chatWidth}px`} as CSSProperties}>
            <aside className={`table-toolrail ${toolRailCollapsed?'collapsed':''}`}>
              <button className="rail-toggle" onClick={()=>setToolRailCollapsed(value=>!value)} title={toolRailCollapsed?'Expandir ferramentas':'Minimizar ferramentas'}>{toolRailCollapsed?'›':'‹'}</button>
              <div className="tool-group">
                <button className={`tool ${canvasTool==='select'?'active':''}`} title="Selecionar" onClick={()=>setCanvasTool('select')}><span>⌖</span>{!toolRailCollapsed&&<small>Selecionar</small>}</button>
                <button className={`tool ${canvasTool==='pan'?'active':''}`} title="Mover canvas" onClick={()=>setCanvasTool('pan')}>
                  <span className="hand-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 11V5.5a1.5 1.5 0 0 1 3 0V10m0-5.5a1.5 1.5 0 0 1 3 0V10m0-4.5a1.5 1.5 0 0 1 3 0V12m0-3.5a1.5 1.5 0 0 1 3 0V15c0 4-2.5 7-7 7h-1c-2.5 0-4.2-1.1-5.5-3L3.8 14.7a1.5 1.5 0 0 1 2.4-1.8L8 15Z"/></svg></span>
                  {!toolRailCollapsed&&<small>Mover canvas</small>}
                </button>
                <button className="tool" title="Medir — em breve" disabled><span>⌗</span>{!toolRailCollapsed&&<small>Medir</small>}</button>
                <button className="tool" title="Biblioteca e tokens" onClick={()=>setRightTab('library')}><span>●</span>{!toolRailCollapsed&&<small>Tokens</small>}</button>
                <button className="tool" title="Desenho — em breve" disabled><span>✎</span>{!toolRailCollapsed&&<small>Desenho</small>}</button>
                <button className="tool" title="Mapas" onClick={()=>setMapManagerOpen(true)}><span>▦</span>{!toolRailCollapsed&&<small>Mapas</small>}</button>
                {campaign.role==='owner'&&<>
                  <button className={`tool ${canvasTool==='light'?'active':''}`} title="Criar luz" onClick={()=>setCanvasTool('light')}><span>◐</span>{!toolRailCollapsed&&<small>Luz</small>}</button>
                  <button className={`tool ${canvasTool==='wall'?'active':''}`} title="Criar parede" onClick={()=>setCanvasTool('wall')}><span>╱</span>{!toolRailCollapsed&&<small>Paredes</small>}</button>
                  <button className={`tool ${canvasTool==='fog-reveal'?'active':''}`} title="Revelar névoa" onClick={()=>setCanvasTool('fog-reveal')}><span>○</span>{!toolRailCollapsed&&<small>Revelar</small>}</button>
                  <button className={`tool ${canvasTool==='fog-hide'?'active':''}`} title="Ocultar névoa" onClick={()=>setCanvasTool('fog-hide')}><span>●</span>{!toolRailCollapsed&&<small>Ocultar</small>}</button>
                </>}
              </div>
            </aside>
            <main className="table-center">
              <header className="table-topbar">
                <div><strong>{campaign.name}</strong><small>{connectionStatus==='connected'?'Conectado':connectionStatus==='reconnecting'?'Reconectando':'Desconectado'} · {presence.length} jogador(es)</small></div>
                <button className="table-manager" onClick={()=>setMapManagerOpen(true)}>Mapas</button>
                <button className="table-manager" onClick={leaveTable} title="Sair da sessão">Sair da sessão</button>
              </header>
              <div className="table-canvas">
                {activeMap?<CanvasMap
                  map={activeMap}
                  readOnlyControls={campaign.role==='owner'}
                  currentUserId={profile.id}
                  tokens={mapTokens}
                  selectedTokenId={selectedTokenId}
                  onSelectToken={setSelectedTokenId}
                  onTokenMove={(id,x,y,patch)=>setMapTokens(items=>items.map(token=>token.id===id?{...token,x,y,...patch}:token))}
                  onTokenCommit={saveToken}
                  onCameraSave={saveCamera}
                  onGridChange={patch=>updateMap(patch)}
                  onOpenManager={()=>setMapManagerOpen(true)}
                  panToolActive={canvasTool==='pan'}
                  lights={mapLights}
                  walls={mapWalls}
                  fogAreas={mapFog}
                  fogEnabled={activeMap.fogEnabled}
                  canvasTool={canvasTool}
                  onCreateLight={createMapLight}
                  onCreateWall={createMapWall}
                  onCreateFog={createMapFog}
                />:<div className="table-placeholder">
                  <span>MESA VIRTUAL</span>
                  <h2>Nenhum mapa criado</h2>
                  <p>{campaign.role==='owner'?'Use o gerenciador para criar o primeiro mapa.':'O mestre ainda não criou um mapa.'}</p>
                  {campaign.role==='owner'&&<button onClick={()=>setMapManagerOpen(true)}>Abrir mapas</button>}
                </div>}
              </div>
              <audio ref={sessionAudioRef} src={sessionAudioUrl||undefined} loop/>
            </main>
            <aside className="table-right">
              <div className="table-right-resize" role="separator" aria-label="Redimensionar barra lateral"
                aria-orientation="vertical" aria-valuemin={260} aria-valuemax={520} aria-valuenow={chatWidth}
                tabIndex={0} onPointerDown={startRightPanelResize} onPointerMove={moveRightPanelResize}
                onPointerUp={finishRightPanelResize} onPointerCancel={finishRightPanelResize}
                onKeyDown={event=>{if(event.key==='ArrowLeft')resizeRightPanelBy(20);if(event.key==='ArrowRight')resizeRightPanelBy(-20)}} />
              <button className="table-panel-toggle" onClick={()=>setRightPanelOpen(value=>!value)}
                title={rightPanelOpen?'Ocultar painel lateral':'Mostrar painel lateral'}
                aria-label={rightPanelOpen?'Ocultar painel lateral':'Mostrar painel lateral'}>
                {rightPanelOpen?'›':'‹'}
              </button>
              <nav className="right-tabs">
                <button className={rightTab==='chat'?'active':''} onClick={()=>setRightTab('chat')} title="Chat">◧</button>
                <button className={rightTab==='players'?'active':''} onClick={()=>setRightTab('players')} title="Jogadores">♟</button>
                <button className={rightTab==='characters'?'active':''} onClick={()=>setRightTab('characters')} title="Personagens">◉</button>
                <button className={rightTab==='library'?'active':''} onClick={()=>setRightTab('library')} title="Recursos">▤</button>
                <button className={rightTab==='turns'?'active':''} onClick={()=>setRightTab('turns')} title="Turnos">↻</button>
                <button className={rightTab==='settings'?'active':''} onClick={()=>setRightTab('settings')} title="Configurações">⚙</button>
              </nav>
              <div className="right-content">
                {rightTab==='chat'&&<>
                  <header><p>Campanha</p><h3>Chat</h3><div className="chat-size-actions"><button type="button" onClick={()=>resizeRightPanelBy(-40)} title="Diminuir chat">−</button><button type="button" onClick={()=>resizeRightPanelBy(40)} title="Aumentar chat">+</button></div></header>
                  <div className="chat-history">
                    {chatMessages.length?chatMessages.map((message:any)=><div className="chat-message" key={message.id}>
                      <span className="mini-avatar">{(message.authorName||'?').slice(0,1).toUpperCase()}</span>
                      <div><div className="chat-meta"><strong>{message.authorName}</strong><small>{new Date(message.createdAt).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}</small></div>
                        {message.rollDetails
                          ?<div className="chat-roll"><ChatRollResult content={message.content} details={message.rollDetails}/></div>
                          :message.content.startsWith('FICHA DE MAGIA')
                            ?<ChatSpellCard content={message.content}/>
                            :message.messageType==='card'
                              ?<ChatDescriptionCard content={message.content}/>
                              :<p className="chat-text">{message.content}</p>}
                      </div>
                    </div>):<div className="chat-empty">Nenhuma mensagem ainda. Inicie a conversa.</div>}
                  </div>
                  <form className="chat-compose" onSubmit={sendChat}>
                    <input value={chatText} onChange={event=>setChatText(event.target.value)} maxLength={2000} placeholder="Escrever mensagem..." />
                    <button type="submit" disabled={!chatText.trim()||connectionStatus==='disconnected'}>Enviar</button>
                  </form>
                </>}
                {rightTab==='players'&&<>
                  <header><p>Sessão</p><h3>Jogadores</h3></header>
                  {presence.length?presence.map((user:any)=><div className="presence-user" key={user.id}>
                    <span className="mini-avatar">{user.displayName.slice(0,1).toUpperCase()}</span>
                    <div><strong>{user.displayName}</strong><small>@{user.username} · {user.role==='owner'?'Mestre':'Jogador'}</small></div>
                    <span className="connected-badge">Online</span>
                  </div>):<p className="muted">Nenhum jogador conectado.</p>}
                </>}
                {rightTab==='characters'&&<section className="character-panel">
                  <header><p>Campanha</p><h3>Personagens</h3></header>
                  <button className="character-new" onClick={()=>setCharacterCreateOpen(true)}>Novo personagem</button>
                  {characterSheets.length?<div className="character-grid compact">{characterSheets.map(character=><button className="character-card" key={character.id} onClick={()=>setSelectedCharacter(character)}>
                    {character.portraitUrl?<img src={character.portraitUrl} alt=""/>:<span className="character-avatar">{character.name.slice(0,1).toUpperCase()}</span>}
                    <div><strong>{character.name}</strong><small>{character.template?.name||'Ficha personalizada'}</small></div>
                  </button>)}</div>:<p className="muted">Nenhum personagem criado nesta campanha.</p>}
                </section>}
                {rightTab==='library'&&<section className="token-library">
                  <header><p>Mesa virtual</p><h3>Tokens e assets</h3></header>
                  {campaign.role==='owner'&&<>
                    <form className="token-upload" onSubmit={uploadTokenAsset}>
                      <input type="file" name="tokenFile" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp" required/>
                      <button disabled={busy}>{busy?'Importando...':'Importar imagem'}</button>
                    </form>
                    <div className="token-assets">
                      {tokenAssets.map(asset=><div className="token-asset" key={asset.id}>
                        <img src={asset.imageUrl} alt=""/>
                        <div><strong>{asset.fileName}</strong><small>{asset.width} × {asset.height}</small></div>
                        <button disabled={busy} onClick={()=>createToken(asset)}>Adicionar</button>
                      </div>)}
                      {!tokenAssets.length&&<p className="muted">Importe uma imagem para criar o primeiro token reutilizável.</p>}
                    </div>
                  </>}
                  {selectedToken&&<form className="token-inspector" key={selectedToken.id} onSubmit={event=>{
                    event.preventDefault()
                    const form=new FormData(event.currentTarget)
                    void saveToken({
                      ...selectedToken,
                      name:String(form.get('tokenName')||selectedToken.name),
                      type:String(form.get('tokenType')||selectedToken.type),
                      size:Number(form.get('tokenSize')||selectedToken.size),
                      rotation:Number(form.get('tokenRotation')||0),
                      ownerUserId:campaign.role==='owner'?String(form.get('tokenOwner')||'')||undefined:selectedToken.ownerUserId,
                      controllerUserId:campaign.role==='owner'?String(form.get('tokenController')||'')||undefined:selectedToken.controllerUserId,
                      visionEnabled:campaign.role==='owner'?form.get('tokenVisionEnabled')==='on':selectedToken.visionEnabled,
                      visionRange:campaign.role==='owner'?Number(form.get('tokenVisionRange')||0):selectedToken.visionRange
                    })
                  }}>
                    <h4>{selectedToken.name}{selectedToken.locked?' · Travado':''}</h4>
                    <label className="field"><span>Nome</span><input name="tokenName" defaultValue={selectedToken.name} maxLength={80} disabled={campaign.role!=='owner'}/></label>
                    <div className="token-fields">
                      <label className="field"><span>Tamanho</span><input name="tokenSize" type="number" min={1} max={2000} defaultValue={selectedToken.size} disabled={!canEditSelected}/></label>
                      <label className="field"><span>Rotação</span><input name="tokenRotation" type="number" min={-36000} max={36000} defaultValue={selectedToken.rotation} disabled={!canEditSelected}/></label>
                    </div>
                    {campaign.role==='owner'&&<>
                      <label className="field"><span>Tipo</span><select name="tokenType" defaultValue={selectedToken.type}>
                        {['player-character','npc','enemy','creature','object','interactive','decorative'].map(type=><option key={type} value={type}>{type}</option>)}
                      </select></label>
                      <label className="field"><span>Proprietário</span><select name="tokenOwner" defaultValue={selectedToken.ownerUserId||''}>
                        <option value="">Não atribuído</option>{campaign.members?.map((member:any)=><option key={member.id} value={member.id}>{member.displayName}</option>)}
                      </select></label>
                      <label className="field"><span>Quem pode controlar</span><select name="tokenController" defaultValue={selectedToken.controllerUserId||''}>
                        <option value="">Somente mestre</option>{campaign.members?.filter((member:any)=>member.role!=='owner').map((member:any)=><option key={member.id} value={member.id}>{member.displayName}</option>)}
                      </select></label>
                      <label className="token-check"><input type="checkbox" checked={selectedToken.visible} onChange={event=>void saveToken({...selectedToken,visible:event.target.checked})}/> Visível aos jogadores</label>
                      <label className="token-check"><input type="checkbox" checked={selectedToken.locked} onChange={event=>void saveToken({...selectedToken,locked:event.target.checked})}/> Bloquear movimentação dos jogadores</label>
                      <label className="token-check"><input type="checkbox" name="tokenVisionEnabled" defaultChecked={selectedToken.visionEnabled}/> Ativar visão do token</label>
                      <label className="field"><span>Alcance da visão</span><input name="tokenVisionRange" type="number" min={0} max={5000} defaultValue={selectedToken.visionRange||0}/></label>
                    </>}
                    {canEditSelected&&<button>Salvar propriedades</button>}
                    {campaign.role==='owner'&&<div className="token-actions">
                      <button type="button" className="secondary" onClick={()=>void duplicateSelectedToken()} disabled={!tokenAssets.some(asset=>asset.id===selectedToken.assetId)}>Duplicar</button>
                      <button type="button" className="danger" onClick={()=>void deleteSelectedToken()}>Excluir</button>
                    </div>}
                  </form>}
                  {!selectedToken&&<p className="muted">Selecione um token no mapa para editar suas propriedades.</p>}
                </section>}
                {rightTab==='turns'&&<section className="turn-manager">
                  <header><p>Sessão</p><h3>Ordem de iniciativa</h3></header>
                  {characterSheets.length?<div className="turn-list">
                    {[...characterSheets]
                      .map(character=>{
                        const tracked=initiativeEntries.find(entry=>entry.characterId===character.id)
                        return {character,tracked}
                      })
                      .sort((left,right)=>{
                        const leftResult=left.tracked?.result
                        const rightResult=right.tracked?.result
                        if(leftResult!=null&&rightResult!=null&&leftResult!==rightResult)return rightResult-leftResult
                        if(leftResult!=null&&rightResult==null)return -1
                        if(leftResult==null&&rightResult!=null)return 1
                        return left.character.name.localeCompare(right.character.name,'pt-BR',{sensitivity:'base'})
                      })
                      .map(({character,tracked})=>{
                        const canRoll=campaign.role==='owner'||character.ownerUserId===profile.id
                        return <article className="turn-entry" key={character.id}>
                          {character.portraitUrl?<img src={character.portraitUrl} alt="" />:<span className="turn-avatar">{character.name.slice(0,1).toUpperCase()}</span>}
                          <div className="turn-name"><strong>{character.name}</strong><small>{tracked?.rolledAt?'Rolada pelo servidor':'Sem iniciativa'}</small></div>
                          <b className="turn-result">{tracked?.result!=null?tracked.result:'—'}</b>
                          {canRoll&&<button type="button" onClick={()=>void rollInitiative(character.id)} title={`Rolar iniciativa de ${character.name}`}>
                            {tracked?.result!=null?'Rolar novamente':'Rolar'}
                          </button>}
                        </article>
                      })}
                  </div>:<p className="muted">Nenhum personagem disponível nesta campanha.</p>}
                </section>}
                {rightTab==='settings'&&<div className="future-panel audio-panel">
                  <span>⚙</span><h3>Configurações da mesa</h3>
                  {campaign.role==='owner'?<>
                    <h4>Áudio da sessão</h4>
                    <label className="field"><span>Arquivo ou URL de áudio</span><input value={sessionAudioUrl} onChange={event=>setSessionAudioUrl(event.target.value)} placeholder="https://.../musica.mp3"/></label>
                    <input type="file" accept="audio/*" onChange={event=>{
                      const file=event.target.files?.[0]
                      if(file)setSessionAudioUrl(URL.createObjectURL(file))
                    }}/>
                    <label className="field"><span>Volume</span><input type="range" min="0" max="100" value={Math.round(sessionAudioVolume*100)} onChange={event=>{
                      const volume=Number(event.target.value)/100
                      setSessionAudioVolume(volume)
                      localStorage.setItem('cotvrpg-audio-volume',String(event.target.value))
                      void hub?.invoke('SetSessionAudio',campaign.id,sessionAudioUrl,true,volume).catch(()=>{})
                    }}/></label>
                    <div className="audio-actions">
                      <button type="button" onClick={()=>{setSessionAudioPlaying(true);void hub?.invoke('SetSessionAudio',campaign.id,sessionAudioUrl,true,sessionAudioVolume)}}>Reproduzir</button>
                      <button type="button" onClick={()=>{setSessionAudioPlaying(false);void hub?.invoke('SetSessionAudio',campaign.id,sessionAudioUrl,false,sessionAudioVolume)}}>Pausar</button>
                      <button type="button" onClick={()=>{setSessionAudioPlaying(false);if(sessionAudioRef.current){sessionAudioRef.current.pause();sessionAudioRef.current.currentTime=0};void hub?.invoke('SetSessionAudio',campaign.id,'',false,sessionAudioVolume)}}>Parar</button>
                    </div>
                    <p className="muted">Arquivos locais ficam disponíveis apenas nesta sessão/navegador. URLs públicas podem ser sincronizadas aos participantes.</p>
                  </>:<p className="muted">Somente o mestre pode controlar o áudio compartilhado.</p>}
                  <button onClick={()=>setMapManagerOpen(true)}>Gerenciar mapas</button>
                </div>}
              </div>
            </aside>
          </div>
        </>}
        {view==='friends'&&<>
          <header className="lobby-header"><p>Comunidade</p><h1>Amigos</h1></header>
          <div className="panel friend-search"><Field label="Buscar usuário" value={search} onChange={e=>searchUsers(e.target.value)} placeholder="Nome ou usuário"/>{searchResults.length>0&&<div className="search-results">{searchResults.map(u=><div className="member" key={u.id}><span className="mini-avatar">{u.displayName.slice(0,1).toUpperCase()}</span><div><strong>{u.displayName}</strong><small>@{u.username}</small></div><button onClick={()=>sendFriend(u.id)} disabled={busy}>Adicionar</button></div>)}</div>}</div>
          <div className="social-grid">
            <section className="panel">
              <h3>Solicitações</h3>
              {friendRequests.length?<div>{friendRequests.map(r=><div className="member" key={r.id}>
                <span className="mini-avatar">{r.user.displayName.slice(0,1).toUpperCase()}</span>
                <div><strong>{r.user.displayName}</strong><small>{r.direction==='sent'?'Solicitação enviada':'Solicitação recebida'}</small></div>
                {r.direction==='received'&&<button onClick={()=>respondFriend(r,'accept')}>Aceitar</button>}
                <button className="remove" onClick={()=>respondFriend(r,r.direction==='sent'?'cancel':'decline')}>{r.direction==='sent'?'Cancelar':'Recusar'}</button>
              </div>)}</div>:<Empty title="Nenhuma solicitação" body="Solicitações de amizade pendentes aparecerão aqui."/>}
            </section>
            <section className="panel">
              <h3>Meus amigos</h3>
              {friends.length?<div>{friends.map(f=><div className="member" key={f.id}>
                <span className="mini-avatar">{f.displayName.slice(0,1).toUpperCase()}</span>
                <div><strong>{f.displayName}</strong><small>@{f.username}</small></div>
              </div>)}</div>:<Empty title="Você ainda não adicionou amigos" body="Busque usuários pelo nome de usuário."/>}
            </section>
          </div>
        </>}
        {view==='invites'&&<>
          <header className="lobby-header"><p>Campanhas</p><h1>Convites recebidos</h1></header>
          {invites.length?<div className="invite-grid">{invites.map(i=><article className="invite-card" key={i.id}><h3>{i.campaignName}</h3><p>Convidado por {i.inviter}</p><small>Expira em {new Date(i.expiresAt).toLocaleDateString('pt-BR')}</small><div><button onClick={()=>respondInvite(i,'accept')}>Aceitar</button><button className="secondary" onClick={()=>respondInvite(i,'decline')}>Recusar</button></div></article>)}</div>:<Empty title="Nenhum convite recebido" body="Convites pendentes de campanhas aparecerão aqui."/>}
        </>}
        {view==='notifications'&&<>
          <header className="lobby-header"><p>Atualizações</p><h1>Notificações</h1><button onClick={async()=>{await api('/notifications/read-all','POST');await refreshLobby()}}>Marcar todas como lidas</button></header>
          {notifications.items.length?<div className="notification-list">{notifications.items.map(n=><button className={n.isRead?'notification read':'notification'} key={n.id} onClick={()=>markNotification(n.id)}><div><strong>{n.title}</strong><p>{n.message}</p><small>{new Date(n.createdAt).toLocaleString('pt-BR')}</small></div>{!n.isRead&&<span>Nova</span>}</button>)}</div>:<Empty title="Nenhuma notificação" body="Eventos das suas campanhas e amizades aparecerão aqui."/>}
        </>}
        {view==='profile'&&<>
          <header className="lobby-header"><p>Conta</p><h1>Perfil e configurações</h1></header>
          <form className="panel profile-form" onSubmit={saveProfile}>
            <h3>Informações públicas</h3><div className="grid"><Field label="Nome de exibição" name="displayName" defaultValue={profile.displayName} required/><Field label="Nome de usuário" value={profile.username} disabled/><Field label="E-mail" value={profile.email} disabled/><Field label="URL do avatar" name="avatarUrl" defaultValue={profile.avatarUrl||''}/><label className="field"><span>Tema</span><select name="theme" defaultValue={profile.preferences.theme}><option value="dark">Escuro</option><option value="light">Claro</option></select></label><label className="field"><span>Idioma</span><select name="language" defaultValue={profile.preferences.language}><option value="pt-BR">Português</option><option value="en-US">English</option></select></label></div><label className="check"><input type="checkbox" name="notifications" defaultChecked={profile.preferences.notificationsEnabled}/> Receber notificações</label><div className="actions"><span>Conta criada em {new Date(profile.createdAt).toLocaleDateString('pt-BR')}</span><button disabled={busy}>{busy?'Salvando...':'Salvar perfil'}</button></div>
          </form>
          <form className="panel profile-form" onSubmit={changePassword}><h3>Segurança</h3><div className="grid"><Field label="Senha atual" name="currentPassword" type="password" required/><Field label="Nova senha" name="newPassword" type="password" required/><Field label="Confirmar nova senha" name="confirmNewPassword" type="password" required/></div><div className="actions end"><button disabled={busy}>Alterar senha</button></div></form>
          <button className="danger logout" onClick={logout} disabled={busy}>Sair da conta</button>
        </>}
      </section>
      {createOpen&&<div className="modal-backdrop" onMouseDown={()=>setCreateOpen(false)}><form className="modal" onMouseDown={e=>e.stopPropagation()} onSubmit={createCampaign}><header><p>Nova aventura</p><h2>Criar campanha</h2></header><div className="grid"><Field label="Nome da campanha" name="name" required/><label className="field"><span>Sistema de RPG</span><select name="system"><option>D&D 5e</option><option>Call of Cthulhu</option><option>Tormenta20</option><option>Vampire</option><option>Personalizado</option></select></label><label className="field full"><span>Descrição</span><textarea name="description" maxLength={4000}/></label><Field label="URL da capa" name="coverUrl"/><label className="field"><span>Privacidade</span><select name="privacy"><option value="private">Privada</option><option value="public">Pública</option></select></label></div><div className="modal-actions"><button type="button" className="secondary" onClick={()=>setCreateOpen(false)}>Cancelar</button><button disabled={busy}>{busy?'Criando...':'Criar campanha'}</button></div></form></div>}
      {inviteOpen&&campaign&&<div className="modal-backdrop" onMouseDown={()=>setInviteOpen(false)}><form className="modal small" onMouseDown={e=>e.stopPropagation()} onSubmit={createInvite}><header><p>Participantes</p><h2>Convidar jogador</h2></header><Field label="Nome de usuário registrado" name="username" placeholder="Ex: mestre1"/><div className="modal-actions"><button type="button" className="secondary" onClick={()=>setInviteOpen(false)}>Cancelar</button><button disabled={busy}>Enviar convite</button></div></form></div>}
      {campaignEditOpen&&campaign&&<div className="modal-backdrop" onMouseDown={()=>setCampaignEditOpen(false)}><form className="modal" onMouseDown={event=>event.stopPropagation()} onSubmit={saveCampaign}><header><p>Campanha</p><h2>Editar campanha</h2></header><div className="grid"><Field label="Nome da campanha" name="name" defaultValue={campaign.name} required/><label className="field"><span>Sistema de RPG</span><select name="systemName" defaultValue={campaign.systemName}><option>D&D 5e</option><option>Call of Cthulhu</option><option>Tormenta20</option><option>Vampire</option><option>Personalizado</option></select></label><label className="field full"><span>Descrição</span><textarea name="description" defaultValue={campaign.description||''} maxLength={4000}/></label><Field label="URL da capa" name="coverUrl" defaultValue={campaign.coverUrl||''}/><label className="field"><span>Visibilidade</span><select name="privacy" defaultValue={campaign.privacy}><option value="private">Privada</option><option value="public">Pública</option></select></label></div><div className="modal-actions"><button type="button" className="secondary" onClick={()=>setCampaignEditOpen(false)}>Cancelar</button><button disabled={busy}>{busy?'Salvando...':'Salvar alterações'}</button></div></form></div>}
      {agendaOpen&&campaign&&<div className="modal-backdrop" onMouseDown={()=>setAgendaOpen(false)}><form className="modal schedule-modal" onMouseDown={event=>event.stopPropagation()} onSubmit={saveScheduleEvent}><input type="hidden" name="eventId" defaultValue=""/><header><p>Agenda</p><h2>Agendar sessão</h2></header><div className="grid"><Field label="Título opcional" name="title"/><Field label="Data e horário inicial" name="startsAt" type="datetime-local" required/><Field label="Data e horário de término" name="endsAt" type="datetime-local"/><label className="field full"><span>Descrição opcional</span><textarea name="description" maxLength={4000}/></label></div><div className="modal-actions"><button type="button" className="secondary" onClick={()=>setAgendaOpen(false)}>Cancelar</button><button disabled={busy}>{busy?'Salvando...':'Salvar evento'}</button></div></form></div>}
      {characterCreateOpen&&campaign&&<div className="modal-backdrop" onMouseDown={()=>setCharacterCreateOpen(false)}><form className="modal" onMouseDown={event=>event.stopPropagation()} onSubmit={createCharacter}><header><p>Campanha</p><h2>Novo personagem</h2></header><div className="grid"><Field label="Nome do personagem" name="name" required/><label className="field"><span>Modelo de ficha</span><select name="templateId" defaultValue={sheetTemplates[0]?.id||''}><option value="">Ficha personalizada</option>{sheetTemplates.map(template=><option key={template.id} value={template.id}>{template.systemName} — {template.name}</option>)}</select></label><Field label="URL do retrato" name="portraitUrl"/><label className="field full"><span>Descrição básica</span><textarea name="description" maxLength={4000}/></label></div><div className="modal-actions"><button type="button" className="secondary" onClick={()=>setCharacterCreateOpen(false)}>Cancelar</button><button disabled={busy}>{busy?'Criando...':'Criar personagem'}</button></div></form></div>}
      {selectedCharacter&&campaign&&(detectSheetSystem(selectedCharacter,campaign)==='coc'
        ?<CallOfCthulhuSheetModal
          character={selectedCharacter}
          busy={busy}
          canDelete={campaign.role==='owner'||selectedCharacter.ownerUserId===profile.id}
          onClose={()=>setSelectedCharacter(null)}
          onDelete={()=>deleteCharacter(selectedCharacter)}
          onSave={saveCharacter}
          onRoll={sendRollToChat}
          floating={(view==='table'||isSheetPopup)&&sheetDisplayMode==='floating'}
          campaignId={campaign.id}
        />
        :<CharacterSheetModal
          character={selectedCharacter}
          busy={busy}
          canDelete={campaign.role==='owner'||selectedCharacter.ownerUserId===profile.id}
          canManageDeathSaves={campaign.role==='owner'}
          onClose={()=>setSelectedCharacter(null)}
          onDelete={()=>deleteCharacter(selectedCharacter)}
          onSave={saveCharacter}
          onRoll={sendRollToChat}
          floating={(view==='table'||isSheetPopup)&&sheetDisplayMode==='floating'}
          campaignId={campaign.id}
        />)}
      {mapManagerOpen&&campaign&&<div className="modal-backdrop" onMouseDown={()=>setMapManagerOpen(false)}>
        <div className="modal map-modal" onMouseDown={event=>event.stopPropagation()}>
          <header><p>Campanha</p><h2>Mapas</h2></header>
          <div className="map-manager">
            <aside className="map-list">
              {maps.map(map=><button key={map.id} className={activeMap?.id===map.id?'active':''} onClick={()=>setActiveMap(map)}>
                <strong>{map.name}</strong><small>{map.width} × {map.height} · {map.gridEnabled?'Grid ativo':'Sem grid'}</small>
              </button>)}
              {campaign.role==='owner'&&<button className="new-map" onClick={()=>setMapCreateOpen(true)}>+ Criar mapa vazio</button>}
              {campaign.role==='owner'&&<form onSubmit={importAtlasPackage} className="atlas-upload-list">
                <input type="file" name="atlasFile" accept=".atlas-map.zip,application/zip"/>
                <button disabled={busy}>{busy?'Importando ATLAS...':'Importar pacote ATLAS'}</button>
              </form>}
              {!maps.length&&<p className="muted">Nenhum mapa criado.</p>}
            </aside>
            {activeMap?<div className="map-settings">
              {campaign.role==='owner'&&<form onSubmit={importAtlasPackage} className="upload-form atlas-upload">
                <input type="file" name="atlasFile" accept=".atlas-map.zip,application/zip"/>
                <button disabled={busy}>{busy?'Importando ATLAS...':'Importar pacote ATLAS'}</button>
              </form>}
              {campaign.role==='owner'&&<form onSubmit={uploadMapImage} className="upload-form">
                <input type="file" name="mapFile" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"/>
                <button disabled={busy}>{busy?'Importando...':'Importar imagem'}</button>
              </form>}
              <div className="grid"><label className="field"><span>Tamanho do grid</span><input type="number" min={8} max={500} value={activeMap.gridSize} onChange={event=>updateMap({gridSize:Number(event.target.value)})}/></label>
                <label className="field"><span>Cor do grid</span><input type="color" value={activeMap.gridColor} onChange={event=>updateMap({gridColor:event.target.value})}/></label>
                <label className="field"><span>Opacidade</span><input type="range" min={0} max={1} step={0.05} value={activeMap.gridOpacity} onChange={event=>updateMap({gridOpacity:Number(event.target.value)})}/></label>
                <label className="field"><span>Espessura</span><input type="number" min={0.5} max={10} step={0.5} value={activeMap.gridThickness} onChange={event=>updateMap({gridThickness:Number(event.target.value)})}/></label>
                <label className="field"><span>Offset X</span><input type="number" value={activeMap.gridOffsetX} onChange={event=>updateMap({gridOffsetX:Number(event.target.value)})}/></label>
                <label className="field"><span>Offset Y</span><input type="number" value={activeMap.gridOffsetY} onChange={event=>updateMap({gridOffsetY:Number(event.target.value)})}/></label>
                <label className="field"><span>Fog of War</span><select value={activeMap.fogEnabled?'on':'off'} onChange={event=>updateMap({fogEnabled:event.target.value==='on'})}><option value="off">Desativada</option><option value="on">Ativada</option></select></label>
              </div>
              {campaign.role==='owner'&&<button className="danger delete-map" onClick={deleteActiveMap}>Excluir mapa</button>}
            </div>:<p className="muted">Selecione ou crie um mapa.</p>}
          </div>
          <div className="modal-actions"><button type="button" className="secondary" onClick={()=>setMapManagerOpen(false)}>Fechar</button></div>
        </div>
      </div>}
      {mapCreateOpen&&campaign&&<div className="modal-backdrop" onMouseDown={()=>setMapCreateOpen(false)}>
        <form className="modal small" onMouseDown={event=>event.stopPropagation()} onSubmit={createMap}>
          <header><p>Novo mapa</p><h2>Criar mapa vazio</h2></header>
          <div className="grid"><Field label="Nome" name="mapName" required/><label className="field"><span>Unidade</span><select name="mapUnit"><option value="m">Metros</option><option value="ft">Pés</option><option value="hex">Hex</option><option value="sq">Quadrados</option></select></label><Field label="Largura" name="mapWidth" type="number" min={64} max={20000} defaultValue={3000}/><Field label="Altura" name="mapHeight" type="number" min={64} max={20000} defaultValue={2000}/><Field label="Tamanho do grid" name="gridSize" type="number" min={8} max={500} defaultValue={50}/><Field label="Escala da unidade" name="scaleSize" type="number" min={0.1} max={100} step={0.1} defaultValue={1.5}/><label className="field full"><span>Descrição</span><textarea name="mapDescription" maxLength={2000}/></label></div>
          <div className="modal-actions"><button type="button" className="secondary" onClick={()=>setMapCreateOpen(false)}>Cancelar</button><button disabled={busy}>{busy?'Criando...':'Criar mapa'}</button></div>
        </form>
      </div>}
    </main>
  )
}

export default App

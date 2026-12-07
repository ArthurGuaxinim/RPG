// ============================================================================
// supaApi — roteador que substitui o backend .NET (/api/*) por Supabase.
//
// Devolve EXATAMENTE as mesmas formas de DTO que a API .NET devolvia, para que
// os ~49 pontos de chamada em App.tsx continuem iguais: App.tsx só troca o
// corpo de `api()` para chamar `supaApi()` em vez de `fetch('/api'+path)`.
//
// Leituras: SELECTs diretos (o RLS cuida da visibilidade).
// Escritas que cruzam o RLS (criar campanha+membro, convites, amizades, sair):
//   via RPCs SECURITY DEFINER (ver migração 20261206120500_phase2.sql).
// Rolagens e iniciativa: via Edge Functions (server-authoritative).
// Imagens de mapa/token: Storage privado -> URLs assinadas.
// ============================================================================
import { supabase } from './supabase'

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string
const ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string
const SIGNED_TTL = 60 * 60 * 12 // 12h: dura uma sessão de jogo

// ---------------------------------------------------------------------------
// Infra
// ---------------------------------------------------------------------------
function fail(message: string, extra?: Record<string, unknown>): never {
  throw Object.assign(new Error(message), extra || {})
}

async function uid(): Promise<string> {
  const { data } = await supabase.auth.getSession()
  const id = data.session?.user?.id
  if (!id) fail('Sessão expirada.', { status: 401 })
  return id!
}

const ownerCache = new Map<string, string>()
async function campaignOwnerId(campaignId: string): Promise<string | null> {
  if (ownerCache.has(campaignId)) return ownerCache.get(campaignId)!
  const { data } = await supabase.from('campaigns').select('owner_id').eq('id', campaignId).maybeSingle()
  if (data?.owner_id) ownerCache.set(campaignId, data.owner_id)
  return data?.owner_id ?? null
}
async function isOwner(campaignId: string): Promise<boolean> {
  return (await campaignOwnerId(campaignId)) === (await uid())
}

// --- URLs assinadas do Storage (buckets privados) --------------------------
const signCache = new Map<string, { url: string; exp: number }>()
function cacheKey(bucket: string, path: string) { return `${bucket}::${path}` }

async function signMany(bucket: string, paths: (string | null | undefined)[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const now = Date.now()
  const missing: string[] = []
  for (const p of paths) {
    if (!p) continue
    const hit = signCache.get(cacheKey(bucket, p))
    if (hit && hit.exp > now) out.set(p, hit.url)
    else if (!missing.includes(p)) missing.push(p)
  }
  if (missing.length) {
    const { data } = await supabase.storage.from(bucket).createSignedUrls(missing, SIGNED_TTL)
    for (const row of data || []) {
      if (row.path && row.signedUrl) {
        signCache.set(cacheKey(bucket, row.path), { url: row.signedUrl, exp: now + SIGNED_TTL * 1000 - 60000 })
        out.set(row.path, row.signedUrl)
      }
    }
  }
  return out
}
async function signOne(bucket: string, path: string | null | undefined): Promise<string | null> {
  if (!path) return null
  return (await signMany(bucket, [path])).get(path) ?? null
}

// --- chamada a Edge Function (rolagens / iniciativa) -----------------------
async function callFunction(name: string, body: unknown): Promise<any> {
  const { data } = await supabase.auth.getSession()
  const res = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: ANON_KEY,
      Authorization: `Bearer ${data.session?.access_token ?? ANON_KEY}`,
    },
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) fail(json.message || 'Não foi possível concluir a ação.', { status: res.status, data: json })
  return json
}

// ---------------------------------------------------------------------------
// Mappers (snake_case -> camelCase dos DTOs .NET)
// ---------------------------------------------------------------------------
type Row = Record<string, any>
const profileMini = (p: Row | null) => p && {
  id: p.id, username: p.username, displayName: p.display_name, avatarUrl: p.avatar_url ?? null,
}

function campaignListObject(m: Row) {
  const c = m.campaign
  const activeMembers = (c.members || []).filter((x: Row) => x.status === 'active').length
  return {
    id: c.id, name: c.name, description: c.description, systemName: c.system_name,
    coverUrl: c.cover_url ?? null, privacy: c.privacy, status: c.status,
    owner: profileMini(c.owner), memberCount: activeMembers,
    role: m.role, favorite: m.favorite, lastAccessedAt: m.last_accessed_at,
    updatedAt: c.updated_at, createdAt: c.created_at,
  }
}

function campaignDetailObject(c: Row, userId: string) {
  const members = (c.members || []).filter((x: Row) => x.status === 'active')
  const me = members.find((x: Row) => x.user_id === userId)
  return {
    id: c.id, name: c.name, description: c.description, systemName: c.system_name,
    coverUrl: c.cover_url ?? null, privacy: c.privacy, status: c.status,
    createdAt: c.created_at, updatedAt: c.updated_at,
    owner: profileMini(c.owner),
    inviteCode: c.owner_id === userId ? (c.invite_code ?? null) : null,
    role: me?.role ?? null, favorite: me?.favorite ?? false, memberCount: members.length,
    members: members.map((x: Row) => ({
      id: x.user_id, username: x.user?.username, displayName: x.user?.display_name,
      avatarUrl: x.user?.avatar_url ?? null, role: x.role, joinedAt: x.joined_at,
    })),
  }
}

const templateObject = (t: Row | null) => t && ({
  id: t.id, name: t.name, systemName: t.system_name, description: t.description,
  isBuiltIn: t.is_built_in, sections: t.sections_json, createdAt: t.created_at, updatedAt: t.updated_at,
})
const characterObject = (c: Row) => ({
  id: c.id, campaignId: c.campaign_id, ownerUserId: c.owner_user_id, templateId: c.template_id,
  name: c.name, description: c.description, portraitUrl: c.portrait_url ?? null,
  data: c.data_json ?? {}, createdAt: c.created_at, updatedAt: c.updated_at,
  template: templateObject(c.template ?? null),
})
const scheduleObject = (e: Row) => ({
  id: e.id, campaignId: e.campaign_id, title: e.title, startsAt: e.starts_at,
  endsAt: e.ends_at, description: e.description, createdAt: e.created_at, updatedAt: e.updated_at,
})
const mapObject = (m: Row, imageUrl: string | null) => ({
  id: m.id, campaignId: m.campaign_id, name: m.name, description: m.description,
  width: m.width, height: m.height, imageUrl,
  unit: m.unit, scaleSize: m.scale_size, gridEnabled: m.grid_enabled, gridSize: m.grid_size,
  gridColor: m.grid_color, gridOpacity: m.grid_opacity, gridThickness: m.grid_thickness,
  gridOffsetX: m.grid_offset_x, gridOffsetY: m.grid_offset_y,
  backgroundColor: m.background_color, fogEnabled: m.fog_enabled,
  createdAt: m.created_at, updatedAt: m.updated_at,
})
const tokenObject = (t: Row, imageUrl: string | null) => ({
  id: t.id, campaignId: t.campaign_id, mapId: t.map_id, assetId: t.asset_id, imageUrl: imageUrl ?? '',
  name: t.name, type: t.type, x: t.x, y: t.y, size: t.size, rotation: t.rotation,
  locked: t.locked, visible: t.visible, ownerUserId: t.owner_user_id ?? null,
  controllerUserId: t.controller_user_id ?? null, visionEnabled: t.vision_enabled,
  visionRange: t.vision_range, version: t.version, updatedAt: t.updated_at,
})
const assetObject = (a: Row, imageUrl: string | null) => ({
  id: a.id, campaignId: a.campaign_id, fileName: a.file_name, imageUrl: imageUrl ?? '',
  contentType: a.content_type, width: a.width, height: a.height, length: a.length, createdAt: a.created_at,
})
const lightObject = (l: Row) => ({
  id: l.id, campaignId: l.campaign_id, mapId: l.map_id, x: l.x, y: l.y, radius: l.radius,
  intensity: l.intensity, color: l.color, opacity: l.opacity, type: l.type,
  enabled: l.enabled, version: l.version, updatedAt: l.updated_at,
})
const wallObject = (w: Row) => ({
  id: w.id, campaignId: w.campaign_id, mapId: w.map_id, x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2,
  thickness: w.thickness, blocksVision: w.blocks_vision, blocksLight: w.blocks_light,
  version: w.version, updatedAt: w.updated_at,
})
const fogObject = (f: Row) => ({
  id: f.id, campaignId: f.campaign_id, mapId: f.map_id, mode: f.mode, x: f.x, y: f.y,
  radius: f.radius, version: f.version, updatedAt: f.updated_at,
})
const messageObject = (m: Row) => ({
  id: m.id, campaignId: m.campaign_id, authorId: m.author_id,
  authorName: m.author?.display_name ?? '', authorUsername: m.author?.username ?? '',
  avatarUrl: m.author?.avatar_url ?? null, content: m.content,
  rollDetails: m.roll_details ?? null, messageType: m.message_type, createdAt: m.created_at,
})

function check<T>(res: { data: T; error: any }, msg: string): T {
  if (res.error) fail(res.error.message || msg)
  return res.data
}

// ---------------------------------------------------------------------------
// Builders de tokens/assets com assinatura em lote
// ---------------------------------------------------------------------------
async function mapTokensWithUrls(rows: Row[]) {
  const urls = await signMany('campaign-tokens', rows.map(t => t.asset?.image_url))
  return rows.map(t => tokenObject(t, t.asset?.image_url ? urls.get(t.asset.image_url) ?? null : null))
}

// ---------------------------------------------------------------------------
// Roteador
// ---------------------------------------------------------------------------
export async function supaApi(path: string, method = 'GET', body?: any): Promise<any> {
  const url = new URL(path, 'http://x')
  const seg = url.pathname.split('/').filter(Boolean)
  const q = url.searchParams
  const m = method.toUpperCase()
  const userId = await uid()

  // ---- lobby / campanhas --------------------------------------------------
  if (seg[0] === 'campaigns' && seg.length === 1) {
    if (m === 'GET') {
      const data = check(await supabase.from('campaign_members')
        .select(`role, favorite, last_accessed_at, joined_at,
          campaign:campaigns!inner ( *,
            owner:profiles!owner_id ( id, username, display_name, avatar_url ),
            members:campaign_members ( status ) )`)
        .eq('user_id', userId).eq('status', 'active'), 'Erro ao carregar campanhas') as Row[]
      return data
        .map(campaignListObject)
        .sort((a, b) => new Date(b.lastAccessedAt || b.updatedAt).getTime() - new Date(a.lastAccessedAt || a.updatedAt).getTime())
    }
    if (m === 'POST') {
      const id = check(await supabase.rpc('create_campaign', {
        p_name: body.name, p_description: body.description || '',
        p_system_name: body.systemName, p_cover_url: body.coverUrl || null, p_privacy: body.privacy,
      }), 'Erro ao criar campanha') as string
      ownerCache.set(id, userId)
      return getCampaignDetail(id, userId)
    }
  }

  // ---- entrar por código de convite --------------------------------------
  if (seg[0] === 'campaigns' && seg[1] === 'join' && seg.length === 2 && m === 'POST') {
    const res = check(await supabase.rpc('join_campaign_by_code', {
      p_code: body?.code || body?.inviteCode || '',
    }), 'Erro ao entrar na campanha') as Row
    return { campaignId: res.campaignId, name: res.name, alreadyMember: res.alreadyMember }
  }

  if (seg[0] === 'campaigns' && seg.length >= 2) {
    const id = seg[1]
    if (m === 'GET' && seg.length === 2) return getCampaignDetail(id, userId)
    if (m === 'PUT' && seg.length === 2) {
      check(await supabase.from('campaigns').update({
        name: body.name, description: body.description || '', system_name: body.systemName,
        cover_url: body.coverUrl || null, privacy: body.privacy,
      }).eq('id', id), 'Erro ao editar campanha')
      return getCampaignDetail(id, userId)
    }
    if (m === 'POST' && seg[2] === 'archive') {
      const archived = check(await supabase.from('campaigns').update({
        status: 'ended', ended_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }).eq('id', id).select('id').maybeSingle(), 'Erro ao arquivar campanha')
      if (!archived) fail('Campanha não encontrada ou você não tem permissão para arquivá-la.')
      return { message: 'Campanha arquivada.' }
    }
    if (m === 'POST' && seg[2] === 'restore') {
      const restored = check(await supabase.from('campaigns').update({
        status: 'active', ended_at: null, updated_at: new Date().toISOString(),
      }).eq('id', id).select('id').maybeSingle(), 'Erro ao restaurar campanha')
      if (!restored) fail('Campanha não encontrada ou você não tem permissão para restaurá-la.')
      return { message: 'Campanha restaurada.' }
    }
    if (m === 'DELETE' && seg.length === 2) {
      const maps = check(await supabase.from('campaign_maps').select('image_url').eq('campaign_id', id), 'Erro ao localizar imagens dos mapas') as Row[]
      const assets = check(await supabase.from('campaign_token_assets').select('image_url').eq('campaign_id', id), 'Erro ao localizar imagens dos tokens') as Row[]
      const deleted = check(await supabase.from('campaigns').delete().eq('id', id).select('id').maybeSingle(), 'Erro ao excluir campanha')
      if (!deleted) fail('Campanha não encontrada ou você não tem permissão para excluí-la.')
      // O banco remove os registros dependentes por ON DELETE CASCADE.
      // Os objetos do Storage não participam de cascatas SQL e são limpos separadamente.
      const mapPaths = maps.map(row => row.image_url).filter((value): value is string => Boolean(value))
      const tokenPaths = assets.map(row => row.image_url).filter((value): value is string => Boolean(value))
      const cleanup = await Promise.all([
        mapPaths.length ? supabase.storage.from('campaign-maps').remove(mapPaths) : Promise.resolve({ error: null }),
        tokenPaths.length ? supabase.storage.from('campaign-tokens').remove(tokenPaths) : Promise.resolve({ error: null }),
      ])
      const storageCleanupPending = cleanup.some(result => Boolean(result.error))
      if (storageCleanupPending) console.warn('Campanha excluída, mas alguns arquivos do Storage não puderam ser removidos.')
      ownerCache.delete(id)
      return { message: 'Campanha excluída definitivamente.', storageCleanupPending }
    }
  }

  // ---- agenda -------------------------------------------------------------
  if (seg[0] === 'campaigns' && seg[2] === 'schedule') {
    const campaignId = seg[1]
    if (seg.length === 3 && m === 'GET') {
      const rows = check(await supabase.from('campaign_schedule_events').select('*')
        .eq('campaign_id', campaignId).order('starts_at'), 'Erro na agenda') as Row[]
      return rows.map(scheduleObject)
    }
    if (seg.length === 3 && m === 'POST') {
      const row = check(await supabase.from('campaign_schedule_events').insert({
        campaign_id: campaignId, title: body.title || '', starts_at: body.startsAt,
        ends_at: body.endsAt || null, description: body.description || null,
      }).select('*').single(), 'Erro ao criar evento') as Row
      return scheduleObject(row)
    }
    if (seg.length === 4 && m === 'PUT') {
      const row = check(await supabase.from('campaign_schedule_events').update({
        title: body.title || '', starts_at: body.startsAt, ends_at: body.endsAt || null,
        description: body.description || null,
      }).eq('id', seg[3]).eq('campaign_id', campaignId).select('*').single(), 'Erro ao salvar evento') as Row
      return scheduleObject(row)
    }
    if (seg.length === 4 && m === 'DELETE') {
      check(await supabase.from('campaign_schedule_events').delete().eq('id', seg[3]).eq('campaign_id', campaignId), 'Erro ao remover evento')
      return { message: 'Evento removido.' }
    }
  }

  // ---- convites -----------------------------------------------------------
  if (seg[0] === 'campaigns' && seg[2] === 'invites' && m === 'POST') {
    return check(await supabase.rpc('create_campaign_invite', {
      p_campaign_id: seg[1], p_username: body.username || null, p_expiration_days: body.expirationDays || 7,
    }), 'Erro ao convidar')
  }
  if (seg[0] === 'campaigns' && seg[2] === 'invite-code' && seg.length === 3 && m === 'POST') {
    const code = check(await supabase.rpc('regenerate_campaign_invite_code', {
      p_campaign_id: seg[1],
    }), 'Erro ao gerar código') as string
    return { inviteCode: code }
  }
  if (seg[0] === 'invites' && seg.length === 1 && m === 'GET') {
    const rows = check(await supabase.from('campaign_invites')
      .select(`id, campaign_id, expires_at, created_at,
        campaign:campaigns!inner ( name, cover_url ),
        inviter:profiles!invited_by_id ( display_name )`)
      .eq('recipient_id', userId).eq('status', 'pending')
      .order('created_at', { ascending: false }), 'Erro nos convites') as Row[]
    return rows.map(x => ({
      id: x.id, campaignId: x.campaign_id, campaignName: x.campaign?.name,
      coverUrl: x.campaign?.cover_url ?? null, inviter: x.inviter?.display_name ?? '', expiresAt: x.expires_at,
    }))
  }
  if (seg[0] === 'invites' && seg[2] === 'respond' && m === 'POST') {
    const status = check(await supabase.rpc('respond_campaign_invite', {
      p_invite_id: seg[1], p_action: body.action,
    }), 'Erro ao responder convite') as string
    return { status }
  }

  // ---- amigos -------------------------------------------------------------
  if (seg[0] === 'friends') {
    if (seg.length === 1 && m === 'GET') {
      const rows = check(await supabase.from('friendships')
        .select(`requester_id, recipient_id,
          requester:profiles!requester_id ( id, username, display_name, avatar_url ),
          recipient:profiles!recipient_id ( id, username, display_name, avatar_url )`)
        .eq('status', 'accepted').or(`requester_id.eq.${userId},recipient_id.eq.${userId}`), 'Erro nos amigos') as Row[]
      return rows.map(r => profileMini(r.requester_id === userId ? r.recipient : r.requester))
    }
    if (seg[1] === 'requests' && seg.length === 2 && m === 'GET') {
      const rows = check(await supabase.from('friendships')
        .select(`id, requester_id, recipient_id, created_at,
          requester:profiles!requester_id ( id, username, display_name, avatar_url ),
          recipient:profiles!recipient_id ( id, username, display_name, avatar_url )`)
        .eq('status', 'pending').or(`requester_id.eq.${userId},recipient_id.eq.${userId}`), 'Erro nas solicitações') as Row[]
      return rows.map(r => ({
        id: r.id, direction: r.requester_id === userId ? 'sent' : 'received',
        user: profileMini(r.requester_id === userId ? r.recipient : r.requester), createdAt: r.created_at,
      }))
    }
    if (seg[1] === 'requests' && seg.length === 2 && m === 'POST') {
      return check(await supabase.rpc('send_friend_request', { p_recipient_id: body.recipientId }), 'Erro ao enviar solicitação')
    }
    if (seg[1] === 'requests' && seg[3] === 'respond' && m === 'POST') {
      const status = check(await supabase.rpc('respond_friend_request', { p_friendship_id: seg[2], p_action: body.action }), 'Erro ao responder') as string
      return { status }
    }
    if (seg[1] === 'search' && m === 'GET') {
      const raw = (q.get('query') || '').trim()
      if (raw.length < 2) return []
      // Remove caracteres com significado no filtro PostgREST (vírgula/parênteses/curinga).
      const term = raw.replace(/[,()%_*]/g, ' ').trim()
      if (term.length < 2) return []
      const rows = check(await supabase.from('profiles')
        .select('id, username, display_name, avatar_url')
        .neq('id', userId).or(`username.ilike.%${term}%,display_name.ilike.%${term}%`)
        .order('username').limit(20), 'Erro na busca') as Row[]
      return rows.map(profileMini)
    }
  }

  // ---- notificações -------------------------------------------------------
  if (seg[0] === 'notifications') {
    if (seg.length === 1 && m === 'GET') {
      const rows = check(await supabase.from('platform_notifications').select('*')
        .eq('recipient_id', userId).order('created_at', { ascending: false }).limit(100), 'Erro nas notificações') as Row[]
      return {
        unreadCount: rows.filter(x => !x.is_read).length,
        items: rows.map(x => ({
          id: x.id, type: x.type, title: x.title, message: x.message,
          referenceType: x.reference_type, referenceId: x.reference_id, isRead: x.is_read, createdAt: x.created_at,
        })),
      }
    }
    if (seg[2] === 'read' && m === 'POST') {
      check(await supabase.from('platform_notifications').update({ is_read: true }).eq('id', seg[1]).eq('recipient_id', userId), 'Erro ao marcar')
      return { isRead: true }
    }
    if (seg[1] === 'read-all' && m === 'POST') {
      check(await supabase.from('platform_notifications').update({ is_read: true }).eq('recipient_id', userId).eq('is_read', false), 'Erro ao marcar todas')
      return { message: 'Notificações marcadas como lidas.' }
    }
  }

  // ---- membros ------------------------------------------------------------
  if (seg[0] === 'campaigns' && seg[2] === 'members' && seg.length === 4 && m === 'DELETE') {
    check(await supabase.rpc('remove_campaign_member', { p_campaign_id: seg[1], p_member_id: seg[3] }), 'Erro ao remover participante')
    return { message: 'Participante removido.' }
  }

  // ---- personagens / fichas ----------------------------------------------
  if (seg[0] === 'campaigns' && seg[2] === 'characters') {
    const campaignId = seg[1]
    if (seg.length === 3 && m === 'GET') {
      const rows = check(await supabase.from('character_sheets')
        .select('*, template:character_sheet_templates(*)').eq('campaign_id', campaignId)
        .order('updated_at', { ascending: false }), 'Erro nos personagens') as Row[]
      return rows.map(characterObject)
    }
    if (seg[3] === 'templates' && m === 'GET') {
      const rows = check(await supabase.from('character_sheet_templates').select('*')
        .order('system_name').order('name'), 'Erro nos modelos') as Row[]
      return rows.map(templateObject)
    }
    if (seg[3] === 'initiative' && seg.length === 4 && m === 'GET') {
      const rows = check(await supabase.from('character_sheets')
        .select('id, name, portrait_url, data_json').eq('campaign_id', campaignId), 'Erro na iniciativa') as Row[]
      return rows.map(initiativeEntry).filter((e): e is NonNullable<typeof e> => e != null)
    }
    if (seg[3] === 'initiative' && seg[5] === 'roll' && m === 'POST') {
      return callFunction('post-initiative', { campaignId, characterId: seg[4] })
    }
    if (seg.length === 3 && m === 'POST') {
      const row = check(await supabase.from('character_sheets').insert({
        campaign_id: campaignId, owner_user_id: userId, template_id: body.templateId || null,
        name: body.name, description: body.description || '', portrait_url: body.portraitUrl || null,
        data_json: body.data ?? {},
      }).select('*, template:character_sheet_templates(*)').single(), 'Erro ao criar personagem') as Row
      return characterObject(row)
    }
    if (seg.length === 4 && m === 'PUT') {
      return updateCharacter(campaignId, seg[3], body)
    }
    if (seg.length === 4 && m === 'DELETE') {
      check(await supabase.from('character_sheets').delete().eq('id', seg[3]).eq('campaign_id', campaignId), 'Erro ao excluir personagem')
      return { message: 'Personagem excluído.' }
    }
  }

  // ---- mapas --------------------------------------------------------------
  if (seg[0] === 'campaigns' && seg[2] === 'maps') {
    const campaignId = seg[1]
    if (seg.length === 3 && m === 'GET') {
      const rows = check(await supabase.from('campaign_maps').select('*').eq('campaign_id', campaignId)
        .order('updated_at', { ascending: false }), 'Erro nos mapas') as Row[]
      const urls = await signMany('campaign-maps', rows.map(r => r.image_url))
      return rows.map(r => mapObject(r, r.image_url ? urls.get(r.image_url) ?? null : null))
    }
    if (seg.length === 3 && m === 'POST') {
      const row = check(await supabase.from('campaign_maps').insert({
        campaign_id: campaignId, name: (body.name || '').trim(), description: body.description || null,
        width: body.width, height: body.height, unit: body.unit, scale_size: body.scaleSize,
        grid_enabled: body.gridEnabled, grid_size: body.gridSize, grid_color: body.gridColor,
        grid_opacity: body.gridOpacity, grid_thickness: body.gridThickness,
        grid_offset_x: body.gridOffsetX, grid_offset_y: body.gridOffsetY,
        background_color: body.backgroundColor, fog_enabled: body.fogEnabled,
      }).select('*').single(), 'Erro ao criar mapa') as Row
      return mapObject(row, null)
    }
    const mapId = seg[3]
    if (seg.length === 4 && m === 'PUT') {
      // NÃO escreve image_url: a imagem só muda pelo upload (Storage).
      const row = check(await supabase.from('campaign_maps').update({
        name: (body.name || '').trim(), description: body.description || null,
        width: body.width, height: body.height, unit: body.unit, scale_size: body.scaleSize,
        grid_enabled: body.gridEnabled, grid_size: body.gridSize, grid_color: body.gridColor,
        grid_opacity: body.gridOpacity, grid_thickness: body.gridThickness,
        grid_offset_x: body.gridOffsetX, grid_offset_y: body.gridOffsetY,
        background_color: body.backgroundColor, fog_enabled: body.fogEnabled,
      }).eq('id', mapId).eq('campaign_id', campaignId).select('*').single(), 'Erro ao salvar mapa') as Row
      return mapObject(row, await signOne('campaign-maps', row.image_url))
    }
    if (seg.length === 4 && m === 'DELETE') {
      const { data: old } = await supabase.from('campaign_maps').select('image_url').eq('id', mapId).maybeSingle()
      check(await supabase.from('campaign_maps').delete().eq('id', mapId).eq('campaign_id', campaignId), 'Erro ao excluir mapa')
      if (old?.image_url) await supabase.storage.from('campaign-maps').remove([old.image_url]).catch(() => {})
      return { message: 'Mapa excluído.' }
    }
    if (seg.length === 5 && seg[4] === 'camera' && m === 'POST') {
      check(await supabase.from('map_cameras').upsert({
        map_id: mapId, user_id: userId, camera_x: body.cameraX, camera_y: body.cameraY,
        zoom: body.zoom, updated_at: new Date().toISOString(),
      }, { onConflict: 'map_id,user_id' }), 'Erro ao salvar visualização')
      return { cameraX: body.cameraX, cameraY: body.cameraY, zoom: body.zoom }
    }
    if (seg.length === 5 && seg[4] === 'camera' && m === 'GET') {
      const { data } = await supabase.from('map_cameras').select('*').eq('map_id', mapId).eq('user_id', userId).maybeSingle()
      return data ? { cameraX: data.camera_x, cameraY: data.camera_y, zoom: data.zoom, hasSaved: true }
        : { cameraX: 0, cameraY: 0, zoom: 1, hasSaved: false }
    }
    // ---- tokens -----------------------------------------------------------
    if (seg[4] === 'tokens') {
      if (seg.length === 5 && m === 'GET') {
        const rows = check(await supabase.from('map_tokens').select('*, asset:campaign_token_assets(image_url)')
          .eq('campaign_id', campaignId).eq('map_id', mapId).order('created_at'), 'Erro nos tokens') as Row[]
        return mapTokensWithUrls(rows)
      }
      if (seg.length === 5 && m === 'POST') {
        const row = check(await supabase.from('map_tokens').insert({
          campaign_id: campaignId, map_id: mapId, asset_id: body.assetId,
          name: (body.name || '').trim(), type: (body.type || 'decorative').trim().toLowerCase(),
          x: body.x, y: body.y, size: body.size, rotation: ((body.rotation % 360) + 360) % 360,
          owner_user_id: body.ownerUserId || null, controller_user_id: body.controllerUserId || null,
          vision_enabled: body.visionEnabled ?? false, vision_range: body.visionRange ?? 0,
        }).select('*, asset:campaign_token_assets(image_url)').single(), 'Erro ao criar token') as Row
        return (await mapTokensWithUrls([row]))[0]
      }
      if (seg.length === 6 && m === 'PUT') {
        const tokenId = seg[5]
        const { data: current } = await supabase.from('map_tokens').select('version').eq('id', tokenId).maybeSingle()
        if (!current) fail('Token não encontrado.', { status: 404 })
        if (current!.version !== body.expectedVersion)
          fail('O token foi alterado por outra pessoa. Atualize o mapa e tente novamente.', { status: 409, data: { code: 'token_version_conflict' } })
        const row = check(await supabase.from('map_tokens').update({
          asset_id: body.assetId, name: (body.name || '').trim(),
          type: (body.type || 'decorative').trim().toLowerCase(), x: body.x, y: body.y,
          size: body.size, rotation: ((body.rotation % 360) + 360) % 360, locked: body.locked,
          visible: body.visible, owner_user_id: body.ownerUserId || null,
          controller_user_id: body.controllerUserId || null, vision_enabled: body.visionEnabled ?? false,
          vision_range: body.visionRange ?? 0, version: current!.version + 1, updated_at: new Date().toISOString(),
        }).eq('id', tokenId).eq('version', current!.version)
          .select('*, asset:campaign_token_assets(image_url)').single(), 'Erro ao salvar token') as Row
        return (await mapTokensWithUrls([row]))[0]
      }
      if (seg.length === 6 && m === 'DELETE') {
        check(await supabase.from('map_tokens').delete().eq('id', seg[5]).eq('campaign_id', campaignId), 'Erro ao excluir token')
        return { message: 'Token excluído.' }
      }
    }
    // ---- visão (vision-state / lights / walls / fog) ----------------------
    if (seg[4] === 'vision-state' && m === 'GET') {
      const [lights, walls, fog, map] = await Promise.all([
        supabase.from('map_lights').select('*').eq('campaign_id', campaignId).eq('map_id', mapId),
        supabase.from('map_walls').select('*').eq('campaign_id', campaignId).eq('map_id', mapId),
        supabase.from('map_fog_areas').select('*').eq('campaign_id', campaignId).eq('map_id', mapId),
        supabase.from('campaign_maps').select('fog_enabled').eq('id', mapId).maybeSingle(),
      ])
      return {
        mapId, fogEnabled: map.data?.fog_enabled ?? false,
        lights: ((lights.data || []) as Row[]).map(lightObject),
        walls: ((walls.data || []) as Row[]).map(wallObject),
        fog: ((fog.data || []) as Row[]).map(fogObject),
      }
    }
    if (seg[4] === 'lights' && seg.length === 5 && m === 'POST') {
      const row = check(await supabase.from('map_lights').insert({
        campaign_id: campaignId, map_id: mapId, x: body.x, y: body.y, radius: body.radius,
        intensity: body.intensity, color: body.color, opacity: body.opacity,
        type: (body.type || 'normal').toLowerCase(), enabled: body.enabled,
      }).select('*').single(), 'Erro ao criar luz') as Row
      return lightObject(row)
    }
    if (seg[4] === 'walls' && seg.length === 5 && m === 'POST') {
      const row = check(await supabase.from('map_walls').insert({
        campaign_id: campaignId, map_id: mapId, x1: body.x1, y1: body.y1, x2: body.x2, y2: body.y2,
        thickness: body.thickness, blocks_vision: body.blocksVision, blocks_light: body.blocksLight,
      }).select('*').single(), 'Erro ao criar parede') as Row
      return wallObject(row)
    }
    if (seg[4] === 'fog' && seg.length === 5 && m === 'POST') {
      const row = check(await supabase.from('map_fog_areas').insert({
        campaign_id: campaignId, map_id: mapId, mode: body.mode, x: body.x, y: body.y, radius: body.radius,
      }).select('*').single(), 'Erro ao atualizar névoa') as Row
      return fogObject(row)
    }
  }

  // ---- biblioteca de tokens (assets) --------------------------------------
  if (seg[0] === 'campaigns' && seg[2] === 'token-assets' && seg.length === 3 && m === 'GET') {
    const rows = check(await supabase.from('campaign_token_assets').select('*')
      .eq('campaign_id', seg[1]).order('created_at', { ascending: false }), 'Erro na biblioteca') as Row[]
    const urls = await signMany('campaign-tokens', rows.map(r => r.image_url))
    return rows.map(r => assetObject(r, r.image_url ? urls.get(r.image_url) ?? null : null))
  }

  // ---- chat ---------------------------------------------------------------
  if (seg[0] === 'campaigns' && seg[2] === 'chat') {
    const campaignId = seg[1]
    if (m === 'GET') {
      const take = Math.min(100, Math.max(1, Number(q.get('take')) || 50))
      const rows = check(await supabase.from('campaign_messages')
        .select('*, author:profiles!author_id(display_name, username, avatar_url)')
        .eq('campaign_id', campaignId).eq('is_deleted', false)
        .order('created_at', { ascending: false }).limit(take), 'Erro no histórico') as Row[]
      return rows.reverse().map(messageObject)
    }
    if (m === 'POST') {
      if (body?.rollDetails) {
        return callFunction('post-roll', { campaignId, ...body })
      }
      const content = (body?.content || '').trim()
      if (content.length < 1 || content.length > 2000) fail('A mensagem deve ter entre 1 e 2000 caracteres.')
      const row = check(await supabase.from('campaign_messages').insert({
        campaign_id: campaignId, author_id: userId, content,
        message_type: body?.messageType === 'card' ? 'card' : 'chat',
      }).select('*, author:profiles!author_id(display_name, username, avatar_url)').single(), 'Erro ao enviar mensagem') as Row
      return messageObject(row)
    }
  }

  fail(`Rota não suportada: ${method} ${path}`, { status: 404 })
}

// ---------------------------------------------------------------------------
// Auxiliares que precisam de várias chamadas
// ---------------------------------------------------------------------------
async function getCampaignDetail(id: string, userId: string) {
  const c = check(await supabase.from('campaigns')
    .select(`*, owner:profiles!owner_id ( id, username, display_name, avatar_url ),
      members:campaign_members ( user_id, role, status, favorite, joined_at,
        user:profiles!user_id ( id, username, display_name, avatar_url ) )`)
    .eq('id', id).single(), 'Campanha não encontrada') as Row
  // Atualiza o último acesso (best-effort).
  void supabase.from('campaign_members').update({ last_accessed_at: new Date().toISOString() })
    .eq('campaign_id', id).eq('user_id', userId)
  if (c.owner_id) ownerCache.set(id, c.owner_id)
  return campaignDetailObject(c, userId)
}

function initiativeEntry(c: Row) {
  const tracker = (c.data_json && typeof c.data_json === 'object') ? c.data_json.initiativeTracker : null
  if (!tracker || tracker.result == null) return null
  return {
    characterId: c.id, name: c.name, portraitUrl: c.portrait_url ?? null,
    result: tracker.result, rolledAt: tracker.rolledAt ?? null,
    rolls: Array.isArray(tracker.rolls) ? tracker.rolls : [],
    modifiers: Array.isArray(tracker.modifiers) ? tracker.modifiers : [],
  }
}

// ---------------------------------------------------------------------------
// Uploads para o Storage privado (substituem os endpoints multipart do .NET)
// ---------------------------------------------------------------------------
function extFor(type: string): string {
  if (type === 'image/png') return 'png'
  if (type === 'image/jpeg') return 'jpg'
  if (type === 'image/webp') return 'webp'
  return 'png'
}
async function imageSize(file: File | Blob): Promise<{ width: number; height: number }> {
  try {
    const bmp = await createImageBitmap(file)
    const size = { width: bmp.width, height: bmp.height }
    bmp.close()
    return size
  } catch {
    return { width: 0, height: 0 }
  }
}
async function sha256Hex(file: File | Blob): Promise<string> {
  const buf = await file.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', buf)
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('')
}

export async function uploadMapImage(campaignId: string, mapId: string, file: File): Promise<any> {
  if (file.size <= 0 || file.size > 20 * 1024 * 1024) fail('A imagem deve ter até 20 MB.')
  const dims = await imageSize(file)
  if (dims.width < 1 || dims.height < 1) fail('Arquivo não é uma imagem válida.')
  const path = `${campaignId}/${mapId}-${crypto.randomUUID().replace(/-/g, '')}.${extFor(file.type)}`
  const up = await supabase.storage.from('campaign-maps').upload(path, file, { contentType: file.type, upsert: true })
  if (up.error) fail(up.error.message || 'Erro ao enviar a imagem.')
  const row = check(await supabase.from('campaign_maps').update({
    image_url: path, width: dims.width, height: dims.height, updated_at: new Date().toISOString(),
  }).eq('id', mapId).eq('campaign_id', campaignId).select('*').single(), 'Erro ao salvar a imagem') as Row
  return mapObject(row, await signOne('campaign-maps', path))
}

export async function uploadTokenAsset(campaignId: string, file: File): Promise<any> {
  if (file.size <= 0 || file.size > 20 * 1024 * 1024) fail('A imagem deve ter até 20 MB.')
  const dims = await imageSize(file)
  if (dims.width < 1 || dims.width > 8192 || dims.height < 1 || dims.height > 8192) fail('Dimensões de imagem inválidas.')
  const sha = await sha256Hex(file)
  const existing = await supabase.from('campaign_token_assets').select('*')
    .eq('campaign_id', campaignId).eq('sha256', sha).maybeSingle()
  if (existing.data) return assetObject(existing.data, await signOne('campaign-tokens', existing.data.image_url))
  const fileName = `${sha}.${extFor(file.type)}`
  const path = `${campaignId}/${fileName}`
  const up = await supabase.storage.from('campaign-tokens').upload(path, file, { contentType: file.type, upsert: true })
  if (up.error) fail(up.error.message || 'Erro ao enviar a imagem.')
  const row = check(await supabase.from('campaign_token_assets').insert({
    campaign_id: campaignId, sha256: sha, file_name: fileName, image_url: path,
    content_type: file.type, width: dims.width, height: dims.height, length: file.size,
  }).select('*').single(), 'Erro ao salvar a imagem') as Row
  return assetObject(row, await signOne('campaign-tokens', path))
}

// Assina a imagem de um token a partir do asset (usado pelo Realtime).
export async function signTokenImageByAsset(assetId: string): Promise<string | null> {
  const { data } = await supabase.from('campaign_token_assets').select('image_url').eq('id', assetId).maybeSingle()
  return signOne('campaign-tokens', data?.image_url)
}

// Mappers reaproveitados pelo Realtime (realtime.ts) para montar os mesmos DTOs.
export {
  characterObject as mapCharacter,
  tokenObject as mapToken,
  lightObject as mapLight,
  wallObject as mapWall,
  fogObject as mapFog,
  initiativeEntry as mapInitiativeEntry,
}

async function updateCharacter(campaignId: string, characterId: string, body: any) {
  const current = check(await supabase.from('character_sheets')
    .select('*, template:character_sheet_templates(*)').eq('id', characterId)
    .eq('campaign_id', campaignId).single(), 'Personagem não encontrado') as Row

  // Concorrência otimista (igual ao .NET: expectedUpdatedAt).
  if (body.expectedUpdatedAt && new Date(current.updated_at).getTime() !== new Date(body.expectedUpdatedAt).getTime()) {
    fail('A ficha foi alterada em outra aba. Reabra os dados mais recentes antes de salvar.', {
      status: 409, data: { code: 'character_conflict', character: characterObject(current) },
    })
  }

  let data = { ...(body.data || {}) }
  // Jogador (não-mestre) não pode mexer nos marcadores de teste contra a morte.
  if (!(await isOwner(campaignId))) {
    const prevHp = (current.data_json && current.data_json.hp) || {}
    data.hp = {
      ...(data.hp || {}),
      deathSuccesses: prevHp.deathSuccesses ?? (data.hp?.deathSuccesses),
      deathFailures: prevHp.deathFailures ?? (data.hp?.deathFailures),
      deathState: prevHp.deathState ?? (data.hp?.deathState),
    }
  }

  const row = check(await supabase.from('character_sheets').update({
    template_id: body.templateId || null, name: body.name, description: body.description || '',
    portrait_url: body.portraitUrl || null, data_json: data, updated_at: new Date().toISOString(),
  }).eq('id', characterId).eq('campaign_id', campaignId)
    .select('*, template:character_sheet_templates(*)').single(), 'Erro ao salvar ficha') as Row
  return characterObject(row)
}

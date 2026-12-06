// ============================================================================
// realtime — substitui o SignalR Hub (/hubs/campaign) por Supabase Realtime.
//
// Expõe uma interface compatível com o HubConnection usado em App.tsx
// (on / onreconnecting / onreconnected / onclose / start / stop / invoke /
// state), para que connectToCampaign mude o mínimo possível.
//
// Mapeamento:
//   presença (quem está online) ............ Realtime Presence (track/sync)
//   chat / fichas / tokens / luzes / ... .... postgres_changes (respeita RLS)
//   áudio da sessão (mestre) ................ Realtime Broadcast
//
// Os eventos emitidos têm os MESMOS nomes/forma do SignalR antigo
// (chatMessage, presenceUpdated, mapTokenCreated, ...), então os handlers
// `.on(...)` em App.tsx continuam iguais.
// ============================================================================
import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from './supabase'
import {
  mapCharacter, mapInitiativeEntry, mapToken, mapLight, mapWall, mapFog, signTokenImageByAsset,
} from './supaApi'

type Meta = { userId: string; displayName: string; username: string; avatarUrl: string | null; role: string }
export type ProfileResolver = (id: string) => Promise<{ displayName: string; username: string; avatarUrl: string | null }>

export type CampaignChannel = {
  readonly state: 'connecting' | 'connected' | 'reconnecting' | 'disconnected'
  on(event: string, cb: (payload: any) => void): void
  onreconnecting(cb: () => void): void
  onreconnected(cb: () => void): void
  onclose(cb: () => void): void
  start(): Promise<void>
  stop(): Promise<void>
  invoke(method: 'JoinCampaign' | 'LeaveCampaign' | 'SetSessionAudio', ...args: any[]): Promise<void>
}

export function createCampaignChannel(opts: { campaignId: string; me: Meta; resolveProfile: ProfileResolver }): CampaignChannel {
  const { campaignId, me, resolveProfile } = opts
  const handlers = new Map<string, (p: any) => void>()
  const lifecycle = { reconnecting: () => {}, reconnected: () => {}, closed: () => {} }
  let channel: RealtimeChannel | null = null
  let state: CampaignChannel['state'] = 'connecting'
  let subscribedOnce = false

  const emit = (event: string, payload: any) => handlers.get(event)?.(payload)
  const filter = `campaign_id=eq.${campaignId}`

  function presenceUsers(): Meta[] {
    if (!channel) return []
    const raw = channel.presenceState<Meta>()
    const seen = new Set<string>()
    const users: Meta[] = []
    for (const key of Object.keys(raw)) {
      for (const meta of raw[key]) {
        if (meta?.userId && !seen.has(meta.userId)) { seen.add(meta.userId); users.push(meta) }
      }
    }
    return users
  }

  async function refetchSheet(id: string) {
    const { data } = await supabase.from('character_sheets')
      .select('*, template:character_sheet_templates(*)').eq('id', id).maybeSingle()
    if (!data) return
    emit('characterSheetUpdated', mapCharacter(data))
    const entry = mapInitiativeEntry(data)
    if (entry) emit('initiativeUpdated', entry)
  }

  function buildChannel(): RealtimeChannel {
    const ch = supabase.channel(`campaign:${campaignId}`, {
      config: { presence: { key: me.userId }, broadcast: { self: false } },
    })

    // chat / rolagens
    ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'campaign_messages', filter }, async (p) => {
      const row: any = p.new
      const author = await resolveProfile(row.author_id)
      emit('chatMessage', {
        id: row.id, campaignId: row.campaign_id, authorId: row.author_id,
        authorName: author.displayName, authorUsername: author.username, avatarUrl: author.avatarUrl,
        content: row.content, rollDetails: row.roll_details ?? null,
        messageType: row.message_type, createdAt: row.created_at,
      })
    })

    // fichas (PV de death save / hit dice, iniciativa, edições)
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'character_sheets', filter }, (p) => {
      const id = (p.new as any)?.id ?? (p.old as any)?.id
      if (p.eventType !== 'DELETE' && id) void refetchSheet(id)
    })

    // tokens
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'map_tokens', filter }, async (p) => {
      if (p.eventType === 'DELETE') {
        const row: any = p.old
        emit('mapTokenDeleted', { campaignId, mapId: row.map_id, id: row.id })
        return
      }
      const row: any = p.new
      const url = await signTokenImageByAsset(row.asset_id)
      emit(p.eventType === 'INSERT' ? 'mapTokenCreated' : 'mapTokenUpdated', mapToken(row, url))
    })

    // luzes
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'map_lights', filter }, (p) => {
      if (p.eventType === 'DELETE') { const r: any = p.old; emit('mapLightDeleted', { campaignId, mapId: r.map_id, id: r.id }); return }
      emit(p.eventType === 'INSERT' ? 'mapLightCreated' : 'mapLightUpdated', mapLight(p.new as any))
    })

    // paredes (só o mestre as recebe, pelo RLS)
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'map_walls', filter }, (p) => {
      if (p.eventType === 'DELETE') { const r: any = p.old; emit('mapWallDeleted', { campaignId, mapId: r.map_id, id: r.id }); return }
      emit(p.eventType === 'INSERT' ? 'mapWallCreated' : 'mapWallUpdated', mapWall(p.new as any))
    })

    // névoa
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'map_fog_areas', filter }, (p) => {
      if (p.eventType === 'DELETE') { const r: any = p.old; emit('mapFogDeleted', { campaignId, mapId: r.map_id, id: r.id }); return }
      emit('mapFogUpdated', mapFog(p.new as any))
    })

    // áudio da sessão (broadcast do mestre)
    ch.on('broadcast', { event: 'sessionAudio' }, (p) => {
      emit('sessionAudioUpdated', { campaignId, ...(p.payload || {}) })
    })

    // presença
    ch.on('presence', { event: 'sync' }, () => emit('presenceUpdated', { users: presenceUsers() }))
    ch.on('presence', { event: 'join' }, () => emit('presenceUpdated', { users: presenceUsers() }))
    ch.on('presence', { event: 'leave' }, () => emit('presenceUpdated', { users: presenceUsers() }))
    return ch
  }

  return {
    get state() { return state },
    on(event, cb) { handlers.set(event, cb) },
    onreconnecting(cb) { lifecycle.reconnecting = cb },
    onreconnected(cb) { lifecycle.reconnected = cb },
    onclose(cb) { lifecycle.closed = cb },

    start() {
      return new Promise<void>((resolve, reject) => {
        // Garante que o Realtime usa o JWT atual (RLS nas mudanças de tabela).
        void supabase.auth.getSession().then(({ data }) => {
          if (data.session?.access_token) supabase.realtime.setAuth(data.session.access_token)
          channel = buildChannel()
          channel.subscribe((status) => {
            if (status === 'SUBSCRIBED') {
              if (subscribedOnce) { state = 'connected'; lifecycle.reconnected() }
              else { subscribedOnce = true; state = 'connected'; resolve() }
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
              if (!subscribedOnce) reject(new Error('Falha ao conectar à sala.'))
              else { state = 'reconnecting'; lifecycle.reconnecting() }
            } else if (status === 'CLOSED') {
              state = 'disconnected'; lifecycle.closed()
            }
          })
        })
      })
    },

    async stop() {
      if (channel) { await supabase.removeChannel(channel); channel = null }
      state = 'disconnected'
      lifecycle.closed()
    },

    async invoke(method, ...args) {
      if (!channel) return
      if (method === 'JoinCampaign') {
        await channel.track(me)
        emit('presenceUpdated', { users: presenceUsers() })
      } else if (method === 'LeaveCampaign') {
        await channel.untrack()
      } else if (method === 'SetSessionAudio') {
        const [, url, playing, volume] = args as [string, string, boolean, number]
        await channel.send({ type: 'broadcast', event: 'sessionAudio', payload: { url, playing, volume } })
      }
    },
  }
}

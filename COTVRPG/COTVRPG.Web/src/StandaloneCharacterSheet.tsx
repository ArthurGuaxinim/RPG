import { useEffect, useState } from 'react'
import type { CharacterRollDetails, CharacterSheetData } from './CharacterSheetModal'
import { CharacterSheetModal } from './CharacterSheetModal'
import { CallOfCthulhuSheetModal } from './CallOfCthulhuSheetModal'
import { supaApi } from './lib/supaApi'
import * as authApi from './lib/authApi'

type Character = {
  id: string
  campaignId: string
  ownerUserId: string
  templateId?: string
  name: string
  description: string
  portraitUrl?: string
  data: CharacterSheetData
  updatedAt: string
  template?: { name?: string; systemName?: string }
}
type Campaign = {
  id: string
  name: string
  systemName: string
  role?: string
  owner?: { id: string }
}
type Props = { campaignId: string; characterId: string }

function isCoc(character: Character, campaign: Campaign) {
  const explicit = String(character.data?.system || '').toLowerCase()
  if (explicit === 'coc' || explicit === 'dnd5e') return explicit === 'coc'
  return /cthulhu|\bcoc\b/i.test(`${character.template?.systemName || ''} ${campaign.systemName || ''}`)
}

export function StandaloneCharacterSheet({ campaignId, characterId }: Props) {
  const [campaign, setCampaign] = useState<Campaign | null>(null)
  const [character, setCharacter] = useState<Character | null>(null)
  const [userId, setUserId] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    const channel = typeof BroadcastChannel !== 'undefined'
      ? new BroadcastChannel(`cotvrpg-sheet-sync`)
      : null
    if (channel) channel.onmessage = event => {
      if (event.data?.type === 'deleted' && event.data?.characterId === characterId) {
        window.close()
        return
      }
      const incoming = event.data?.character as Character | undefined
      if (!incoming || incoming.id !== characterId) return
      setCharacter(current => {
        if (!current || Date.parse(incoming.updatedAt) > Date.parse(current.updatedAt)) return incoming
        return current
      })
    }
    void (async () => {
      try {
        const profile = await authApi.loadProfile()
        if (!profile) throw new Error('Sua sessão expirou. Entre novamente no COTV RPG.')
        const [campaignData, characters] = await Promise.all([
          supaApi(`/campaigns/${campaignId}`),
          supaApi(`/campaigns/${campaignId}/characters`),
        ])
        const selected = (characters as Character[]).find(item => item.id === characterId)
        if (!selected) throw new Error('Ficha não encontrada ou você não tem acesso a ela.')
        if (cancelled) return
        setUserId(profile.id)
        setCampaign(campaignData)
        setCharacter(selected)
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : 'Não foi possível abrir a ficha.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true; channel?.close() }
  }, [campaignId, characterId])

  async function save(payload: { name: string; description: string; portraitUrl: string | null; data: CharacterSheetData }) {
    if (!character) return { ok: false, message: 'Ficha não carregada.' }
    setBusy(true)
    try {
      const updated = await supaApi(`/campaigns/${campaignId}/characters/${characterId}`, 'PUT', {
        ...payload, templateId: character.templateId || null, expectedUpdatedAt: character.updatedAt,
      }) as Character
      setCharacter(updated)
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel(`cotvrpg-sheet-sync`)
        channel.postMessage({ type: 'saved', character: updated })
        channel.close()
      }
      return { ok: true, updatedAt: updated.updatedAt }
    } catch (reason) {
      const detail = reason as { status?: number; data?: { character?: Character } }
      if (detail.status === 409 && detail.data?.character) {
        setCharacter(detail.data.character)
        return { ok: false, conflict: true, message: 'A ficha foi alterada na outra janela. Os dados mais recentes foram carregados; revise antes de salvar novamente.' }
      }
      const message = reason instanceof Error ? reason.message : 'Erro ao salvar ficha.'
      setError(message)
      return { ok: false, message }
    } finally {
      setBusy(false)
    }
  }

  async function roll(message: string, rollDetails?: CharacterRollDetails, messageType?: 'card') {
    if (!campaign) return undefined
    try {
      const response = await supaApi(`/campaigns/${campaignId}/chat`, 'POST', { content: message, rollDetails, messageType })
      return response?.rollDetails || undefined
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Erro ao enviar rolagem.')
      return undefined
    }
  }

  async function remove() {
    if (!character || !confirm(`Excluir o personagem "${character.name}"?`)) return
    setBusy(true)
    try {
      await supaApi(`/campaigns/${campaignId}/characters/${characterId}`, 'DELETE')
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel(`cotvrpg-sheet-sync`)
        channel.postMessage({ type: 'deleted', characterId })
        channel.close()
      }
      window.close()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Erro ao excluir personagem.')
    } finally { setBusy(false) }
  }

  if (loading) return <main className="app"><div className="loading-card">Abrindo ficha...</div></main>
  if (error && !character) return <main className="app"><section className="auth-card"><div className="notice error">{error}</div><button onClick={() => window.close()}>Fechar janela</button></section></main>
  if (!campaign || !character) return <main className="app"><div className="loading-card">Ficha indisponível.</div></main>

  const canDelete = campaign.role === 'owner' || character.ownerUserId === userId
  return <main className="app sheet-popup-app">
    {error && <div className="notice error">{error}</div>}
    {isCoc(character, campaign)
      ? <CallOfCthulhuSheetModal character={character} busy={busy} canDelete={canDelete}
          onClose={() => window.close()} onDelete={remove} onSave={save} onRoll={roll} campaignId={campaignId} />
      : <CharacterSheetModal character={character} busy={busy} canDelete={canDelete}
          canManageDeathSaves={campaign.role === 'owner'} onClose={() => window.close()}
          onDelete={remove} onSave={save} onRoll={roll} campaignId={campaignId} />}
  </main>
}

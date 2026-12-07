// Ferramenta cameras: abre a aba Câmeras com o grupo ou a câmera pedida.

import { allCameras } from '../cameras.ts'
import { camsForPlace, popularCams, windyKey } from '../windy.ts'
import { liveCams, youtubeKey } from '../youtube.ts'
import { emitUi, hasUi } from '../ui.ts'
import { normalize, text, tool } from './tool.ts'

export const cameras = tool(
  'cameras',
  'Câmeras ao vivo: de Campos dos Goytacazes (Pelinca, Ponte da Lapa, 28 de Março…), as que o usuário adicionou e câmeras públicas do mundo todo (Windy) por país ou cidade. Abre o mosaico ou uma câmera pelo nome.',
  { alvo: text('Opcional: nome da câmera ou lugar (ex.: "Pelinca", "Campos", "minhas", "Japão", "Paris", "mundo"). Vazio = todas as locais.') },
  [],
  async ({ alvo }) => {
    if (/^(mundo|mundiais|do mundo|world)$/.test(normalize(String(alvo ?? '')))) return worldCams('')
    const groups = await allCameras()
    const all = groups.flatMap((g) => g.cameras.map((c) => ({ ...c, group: g.key })))
    if (!all.length) return `Nenhuma câmera disponível agora.${groups.find((g) => g.error) ? ` (${groups.find((g) => g.error)!.error})` : ''}`
    const t = normalize(String(alvo ?? ''))
    // Uma câmera pelo nome: todas as palavras do pedido no nome.
    const byName = t ? all.filter((c) => t.split(' ').every((w) => normalize(`${c.name} ${c.city}`).includes(w))) : []
    const group = /minha/.test(t) ? 'minhas' : /campos|goytacazes|censanet/.test(t) ? 'campos' : null
    if (byName.length === 1 || (byName.length && !group)) {
      const cam = byName[0]
      emitUi({ tab: 'cameras', open: cam.id })
      return `${hasUi() ? 'Abri' : 'Encontrei'} a câmera ${cam.name}${cam.city ? ` (${cam.city})` : ''}.${byName.length > 1 ? ` Outras parecidas: ${byName.slice(1, 4).map((c) => c.name).join(', ')}.` : ''}`
    }
    // Fora de Campos e das minhas: câmeras do mundo (Windy) pelo lugar.
    if (t && !group && !byName.length) return worldCams(String(alvo))
    const shown = group ? all.filter((c) => c.group === group) : all
    emitUi({ tab: 'cameras', group: group ?? 'todas' })
    return `${shown.length} câmeras${group ? ` em ${groups.find((g) => g.key === group)?.label}` : ''}: ${shown.slice(0, 12).map((c) => c.name).join(', ')}${shown.length > 12 ? '…' : ''}.${hasUi() ? ' O mosaico já está na tela, na aba Câmeras.' : ''}`
  }
)

async function worldCams(place: string): Promise<string> {
  if (!windyKey() && !youtubeKey())
    return 'Para câmeras do mundo, faltam as chaves grátis: WINDY_KEY (fotos, api.windy.com/keys) e YOUTUBE_KEY (vídeo ao vivo, Google Cloud). Explique em uma frase.'
  const [photos, live] = await Promise.allSettled([windyKey() ? (place.trim() ? camsForPlace(place) : popularCams()) : Promise.reject(new Error('sem chave')), youtubeKey() ? liveCams(place) : Promise.resolve([])])
  emitUi({ tab: 'cameras', group: 'mundo', place: place.trim() })
  const lives = live.status === 'fulfilled' ? live.value : []
  const p = photos.status === 'fulfilled' ? photos.value : null
  const parts = [
    lives.length ? `${lives.length} ao vivo no YouTube: ${lives.slice(0, 4).map((c) => c.name).join('; ')}.` : youtubeKey() ? 'Nenhuma live do YouTube encontrada agora.' : 'Sem YOUTUBE_KEY, não há vídeo ao vivo (só fotos).',
    p?.cameras.length ? `${p.total.toLocaleString('pt-BR')} câmeras de foto (Windy) ${p.where}.` : ''
  ]
  return parts.filter(Boolean).join(' ') + (hasUi() ? ' Já está na tela, na aba Câmeras.' : '')
}

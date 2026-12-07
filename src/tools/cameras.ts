// Ferramenta cameras: abre a aba Câmeras com o grupo ou a câmera pedida.

import { allCameras } from '../cameras.ts'
import { camsForPlace, popularCams, windyKey } from '../windy.ts'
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
  if (!windyKey()) return 'Para câmeras do mundo, falta a chave grátis do Windy: o usuário cria em api.windy.com/keys (Webcams API) e coloca WINDY_KEY no .env. Explique isso em uma frase.'
  const found = place.trim() ? await camsForPlace(place) : await popularCams()
  emitUi({ tab: 'cameras', group: 'mundo', place: place.trim() })
  if (!found.cameras.length) return `Não encontrei câmeras públicas ${found.where}.`
  return `${found.total.toLocaleString('pt-BR')} câmeras ${found.where} (Windy). Algumas: ${found.cameras.slice(0, 6).map((c) => `${c.name}${c.city ? ` (${c.city})` : ''}`).join('; ')}.${hasUi() ? ' Já estão na tela, na aba Câmeras.' : ''}`
}

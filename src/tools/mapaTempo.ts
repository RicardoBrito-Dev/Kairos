// Mapa do tempo (Windy) no Painel: vento, chuva, nuvens, temperatura ou radar.

import { emitUi, hasUi } from '../ui.ts'
import { geocode } from '../geo.ts'
import { choice, text, tool } from './tool.ts'

export const mapaDoTempo = tool(
  'mapa_do_tempo',
  'Mostra o mapa animado do tempo (Windy) no Painel: vento, chuva, nuvens, temperatura ou radar de chuva, centrado numa cidade. Use quando pedirem para VER o mapa; para números do clima, use previsao_do_tempo.',
  {
    camada: choice('O que mostrar no mapa', ['vento', 'chuva', 'nuvens', 'temperatura', 'radar']),
    lugar: text('Opcional: cidade ou região (vazio = cidade padrão)')
  },
  ['camada'],
  async ({ camada, lugar }) => {
    if (!hasUi()) return 'O mapa do tempo só aparece na interface (npm run app).'
    const place = String(lugar ?? '').trim() ? await geocode(String(lugar)) : null
    emitUi({ tab: 'painel', windy: { layer: camada, ...(place ? { lat: place.lat, lng: place.lng } : {}) } })
    return `Mostrando o mapa de ${camada}${place ? ` em ${place.name}` : ''} no Painel. Responda curto.`
  }
)

// Ferramenta radio: toca uma rádio do mundo (por nome, estilo, cidade ou país) ou para a que está tocando.

import { geocode, distanceKm } from '../geo.ts'
import { radiosOnMap, searchRadios, type Radio } from '../radios.ts'
import { emitUi, hasUi } from '../ui.ts'
import { choice, normalize, text, tool } from './tool.ts'

function play(r: Radio): void {
  emitUi({ tab: 'globo', radio: r, ...(typeof r.lat === 'number' ? { focus: { lat: r.lat, lng: r.lng, altitude: 0.5 } } : {}) })
}

const describe = (r: Radio) => `${r.name}${r.state || r.country ? ` (${[r.state, r.country].filter(Boolean).join(', ')})` : ''}${r.tags ? ` — ${r.tags}` : ''}`

export const radio = tool(
  'radio',
  'Rádios do mundo todo ao vivo (Radio Browser): toca por nome ("98 FM"), estilo ("jazz", "rock", "lofi", "sertanejo"), cidade ou país ("rádio do Japão"), ou para a rádio. Toca no player do Kairos e mostra no globo.',
  {
    acao: choice('Tocar ou parar', ['tocar', 'parar']),
    busca: text('O que tocar: nome da rádio, estilo, cidade ou país. Pode juntar: "jazz Paris", "rock Brasil".')
  },
  ['acao'],
  async ({ acao, busca }) => {
    if (!hasUi()) return 'As rádios tocam na interface do Kairos (npm run app).'
    if (acao === 'parar') {
      emitUi({ tab: '', player: 'stop' })
      return 'Rádio parada.'
    }
    const q = String(busca ?? '').trim()
    if (!q) return 'Pergunte qual rádio, estilo ou país.'

    // 1) Lugar (país ou cidade) no começo ou no fim da frase: rádios perto de lá, com o estilo se tiver.
    const words = q.split(/\s+/)
    for (const split of [words.length, 1, words.length - 1]) {
      const placeText = split === words.length ? q : split === 1 ? words.slice(1).join(' ') : words.slice(0, -1).join(' ')
      const styleText = split === words.length ? '' : split === 1 ? words[0] : words[words.length - 1]
      if (!placeText) continue
      const place = await geocode(placeText).catch(() => null)
      if (!place) continue
      let list: Radio[]
      if (place.isCountry && place.countryCode) list = await searchRadios(styleText, place.countryCode)
      else {
        const all = await radiosOnMap()
        list = all.filter((r) => distanceKm({ lat: r.lat!, lng: r.lng! }, place) < 60)
        if (styleText) list = list.filter((r) => normalize(r.tags + ' ' + r.name).includes(normalize(styleText)))
      }
      if (list.length) {
        const pick = list[0]
        play(pick)
        const others = list.slice(1, 4).map((r) => r.name)
        return `Tocando ${describe(pick)}.${others.length ? ` Outras de ${place.name}: ${others.join(', ')}.` : ''}`
      }
    }

    // 2) Nome ou estilo, no mundo todo.
    const list = await searchRadios(q)
    if (!list.length) return `Não achei rádio para "${q}".`
    const pick = list[0]
    play(pick)
    const others = list.slice(1, 4).map((r) => r.name)
    return `Tocando ${describe(pick)}.${others.length ? ` Outras parecidas: ${others.join(', ')}.` : ''}`
  }
)

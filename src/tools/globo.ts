// Ferramenta globo: responde sobre terremotos, ISS, eventos da NASA e aviões,
// e (com a interface aberta) mostra na aba Globo, com a câmera já no lugar.

import { country, distanceKm, earthquakes, geocode, iss, nasaEvents, planes } from '../geo.ts'
import { emitUi, hasUi } from '../ui.ts'
import { choice, normalize, text, tool } from './tool.ts'

const hour = (t: number) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const shown = () => (hasUi() ? ' Já está na tela, na aba Globo: responda curto.' : '')

async function place(name: string) {
  const where = name.trim() || process.env.KAIROS_CITY?.trim() || ''
  return where ? geocode(where) : null
}

export const globo = tool(
  'globo',
  'Mundo ao vivo no globo 3D: terremotos (últimas 24 h), posição da Estação Espacial (ISS), eventos naturais da NASA (queimadas, tempestades, vulcões) e aviões no céu perto de uma cidade. Também gira o globo até um lugar ou país (país mostra o território e a ficha: capital, população, área).',
  {
    acao: choice('O que mostrar', ['terremotos', 'iss', 'eventos_nasa', 'avioes', 'lugar']),
    alvo: text(
      'Opcional. Terremotos: "maior", "ultimo" ou um lugar. Eventos: tipo (queimada, tempestade, vulcão) ou lugar. Aviões e lugar: a cidade (vazio = cidade padrão).'
    )
  },
  ['acao'],
  async ({ acao, alvo }) => {
    const target = String(alvo ?? '').trim()

    if (acao === 'terremotos') {
      const all = await earthquakes()
      if (!all.length) return 'Nenhum terremoto registrado nas últimas 24 h.'
      const strong = all.filter((q) => q.mag >= 4.5)
      let pick = all[0]
      let list = all
      const t = normalize(target)
      if (/maior|forte/.test(t)) pick = [...all].sort((a, b) => b.mag - a.mag)[0]
      else if (t && !/ultimo|recente/.test(t)) {
        const near = all.filter((q) => normalize(q.place).includes(t))
        if (near.length) {
          list = near
          pick = [...near].sort((a, b) => b.mag - a.mag)[0]
        } else {
          const p = await place(target)
          if (p) {
            list = all.filter((q) => distanceKm(q, p) < 1000)
            if (!list.length) return `Nenhum terremoto num raio de 1.000 km de ${p.name} nas últimas 24 h. No mundo foram ${all.length}.`
            pick = [...list].sort((a, b) => b.mag - a.mag)[0]
          }
        }
      }
      emitUi({ tab: 'globo', layer: 'terremotos', focus: { lat: pick.lat, lng: pick.lng, altitude: 1.6 }, select: `quake:${pick.id}` })
      const biggest = [...all].sort((a, b) => b.mag - a.mag)[0]
      return [
        `${all.length} terremotos nas últimas 24 h no mundo (${strong.length} de magnitude 4,5 ou mais).`,
        list !== all ? `${list.length} na região pedida.` : '',
        `Destacado: magnitude ${pick.mag} em ${pick.place}, ${hour(pick.time)}, ${pick.depth} km de profundidade.`,
        pick.id !== biggest.id ? `O maior do dia: ${biggest.mag} em ${biggest.place}.` : '',
        shown()
      ]
        .filter(Boolean)
        .join(' ')
    }

    if (acao === 'iss') {
      const p = await iss()
      emitUi({ tab: 'globo', layer: 'iss', focus: { lat: p.lat, lng: p.lng, altitude: 2.2 }, select: 'iss' })
      return `A ISS está em latitude ${p.lat.toFixed(1)}, longitude ${p.lng.toFixed(1)}, a ${p.altitudeKm} km de altura e ${p.speedKmh.toLocaleString('pt-BR')} km/h, ${p.visibility} lá embaixo. Dá uma volta na Terra a cada ~93 minutos.${shown()}`
    }

    if (acao === 'eventos_nasa') {
      const all = await nasaEvents()
      if (!all.length) return 'A NASA não tem eventos naturais em aberto agora.'
      const t = normalize(target)
      let list = all
      if (t) {
        const byType = all.filter((e) => normalize(e.category).includes(t.slice(0, 5)) || normalize(e.title).includes(t))
        if (byType.length) list = byType
        else {
          const p = await place(target)
          if (p) list = all.filter((e) => distanceKm(e, p) < 1500)
        }
      }
      if (!list.length) return `Nenhum evento da NASA bate com "${target}". Em aberto no mundo: ${all.length}.`
      const counts = new Map<string, number>()
      for (const e of all) counts.set(e.category, (counts.get(e.category) ?? 0) + 1)
      const pick = list[0]
      emitUi({ tab: 'globo', layer: 'eventos_nasa', focus: { lat: pick.lat, lng: pick.lng, altitude: 1.8 }, select: `eonet:${pick.id}` })
      return [
        `Eventos naturais em aberto (NASA): ${[...counts].map(([c, n]) => `${n} ${c.toLowerCase()}`).join(', ')}.`,
        `${list !== all ? `${list.length} batem com o pedido. ` : ''}Exemplos: ${list.slice(0, 4).map((e) => e.title).join('; ')}.`,
        shown()
      ].join(' ')
    }

    if (acao === 'avioes') {
      const p = await place(target)
      if (!p) return 'Não sei de qual cidade. Pergunte ao usuário (ou ele pode pôr KAIROS_CITY no .env).'
      const found = await planes(p.lat, p.lng, 450)
      const list = found.list
      emitUi({ tab: 'globo', layer: 'avioes', center: { lat: p.lat, lng: p.lng, name: p.name }, focus: { lat: p.lat, lng: p.lng, altitude: 0.9 } })
      if (!list.length) return `Nenhum avião encontrado num raio de ${found.radiusKm} km de ${p.name}. As redes de antenas podem não cobrir essa região (${found.problems.join('; ')}).`
      const flying = list.filter((a) => a.altitudeM !== 0)
      const near = list[0]
      return [
        `${list.length} aviões num raio de ${found.radiusKm} km de ${p.name} (${flying.length} voando, dados da rede ${found.source}).`,
        `Mais perto: ${near.callsign}${near.type ? ` (${near.type})` : ''} a ${near.distanceKm} km${near.altitudeM ? `, ${near.altitudeM.toLocaleString('pt-BR')} m de altitude` : ', no chão'}${near.speedKmh ? `, ${near.speedKmh} km/h` : ''}.`,
        `Outros: ${list.slice(1, 5).map((a) => a.callsign).join(', ')}.`,
        shown()
      ].join(' ')
    }

    if (acao === 'lugar') {
      const p = await place(target)
      if (!p) return `Não encontrei "${target}".`
      // País inteiro: destaca o território e abre a ficha.
      if (p.isCountry && p.countryCode) {
        emitUi({ tab: 'globo', country: p.countryCode, focus: { lat: p.lat, lng: p.lng, altitude: 1.4 } })
        const c = await country(p.countryCode).catch(() => null)
        const facts = c
          ? ` ${c.name}: capital ${c.capital ?? '—'}, ${c.population ? `${(c.population / 1e6).toFixed(1).replace('.', ',')} milhões de habitantes` : ''}${c.areaKm2 ? `, ${Math.round(c.areaKm2).toLocaleString('pt-BR')} km²` : ''}.`
          : ''
        return (hasUi() ? `Mostrando ${p.name} no globo.` : '') + facts
      }
      emitUi({ tab: 'globo', focus: { lat: p.lat, lng: p.lng, altitude: 0.6 }, marker: { lat: p.lat, lng: p.lng, name: p.name } })
      return hasUi() ? `Girei o globo até ${p.name}.` : `${p.name}: latitude ${p.lat.toFixed(2)}, longitude ${p.lng.toFixed(2)}.`
    }

    return `Ação desconhecida: ${acao}`
  }
)

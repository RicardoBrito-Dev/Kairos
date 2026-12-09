// Ferramenta globo: responde sobre terremotos, ISS, eventos da NASA e aviões,
// e (com a interface aberta) mostra na aba Globo, com a câmera já no lugar.

import { country, distanceKm, earthquakes, geocode, iss, nasaEvents, planes } from '../geo.ts'
import { cables, launches, nextPass, propagate, SAT_GROUPS, satellites, searchPlaces, storms, type SatElements } from '../space.ts'
import { emitUi, hasUi } from '../ui.ts'
import { compass, durationText, fires, km, route, wind, windAt } from '../earth.ts'
import { choice, normalize, text, tool } from './tool.ts'

const hour = (t: number) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const shown = () => (hasUi() ? ' Já está na tela, na aba Globo: responda curto.' : '')

async function place(name: string) {
  const where = name.trim() || process.env.KAIROS_CITY?.trim() || ''
  return where ? geocode(where) : null
}

export const globo = tool(
  'globo',
  'Mundo ao vivo no globo 3D: terremotos (últimas 24 h), Estação Espacial (ISS), eventos naturais da NASA, aviões perto de uma cidade, satélites em órbita (posição e quando passam sobre a cidade), furacões e ciclones ativos (rota e previsão), lançamentos de foguete (próximos e recentes, com contagem regressiva), cabos submarinos de internet, dia/noite, queimadas (24 h, NASA), raios (15 min), nuvens de satélite, vento e rotas de carro de A até B (distância e tempo). Também gira o globo até qualquer lugar, rua ou país (país mostra território e ficha).',
  {
    acao: choice('O que mostrar', ['terremotos', 'iss', 'eventos_nasa', 'avioes', 'satelites', 'furacoes', 'foguetes', 'cabos', 'dia_noite', 'queimadas', 'raios', 'nuvens', 'vento', 'rota', 'lugar']),
    alvo: text(
      'Opcional. Terremotos: "maior", "ultimo" ou um lugar. Eventos: tipo ou lugar. Aviões e lugar: cidade, endereço ou ponto (vazio = cidade padrão). Satélites: nome (ex.: "Hubble", "Tiangong") ou grupo (starlink, gps, meteorologicos, estacoes). Furacões: nome. Foguetes: empresa ou foguete (SpaceX, Falcon 9). Cabos: nome do cabo ou cidade onde chega. Queimadas e vento: lugar (vazio = cidade padrão; queimadas também aceita "mundo"). Rota: "origem > destino" (ex.: "Campos > Macaé"); só o destino = sai da cidade padrão.'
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


    if (acao === 'satelites') {
      const t = normalize(target)
      const GROUP_WORDS: [RegExp, string][] = [
        [/starlink/, 'starlink'],
        [/gps/, 'gps-ops'],
        [/meteor|clima|tempo/, 'weather'],
        [/estacoes|stations/, 'stations'],
        [/brilh|visiv|olho nu/, 'visual']
      ]
      const asGroup = GROUP_WORDS.find(([re]) => re.test(t))?.[1]
      // Nome de um satélite: procura nos grupos, do menor ao maior.
      let found: { s: SatElements; group: string } | null = null
      // Nomes populares → nome no catálogo da CelesTrak.
      const ALIASES: Record<string, string> = { hubble: 'hst', 'telescopio hubble': 'hst', iss: 'iss zarya', 'estacao espacial': 'iss zarya', 'estacao espacial internacional': 'iss zarya', tiangong: 'css tianhe', 'estacao chinesa': 'css tianhe' }
      const wanted = ALIASES[t] ?? t
      if (t && !asGroup) {
        for (const g of ['stations', 'visual', 'weather', 'gps-ops', 'starlink']) {
          const r = await satellites(g).catch(() => null)
          const s = r?.list.find((x) => normalize(x[0]) === wanted) ?? r?.list.find((x) => normalize(x[0]).includes(wanted))
          if (s) {
            found = { s, group: g }
            break
          }
        }
        if (!found) return `Não achei o satélite "${target}" nos grupos que o Kairos acompanha (${Object.values(SAT_GROUPS).join(', ')}).`
      }
      const group = found?.group ?? asGroup ?? 'visual'
      const data = await satellites(group)
      const home = await place('').catch(() => null)
      if (found) {
        const p = propagate(found.s)
        emitUi({ tab: 'globo', layer: 'satelites', satGroup: group, select: `sat:${found.s[1]}`, focus: { lat: p.lat, lng: p.lng, altitude: 2.2 } })
        const pass = home ? nextPass(found.s, home.lat, home.lng, 48) : null
        const hm = (t: number) => new Date(t).toLocaleString('pt-BR', { weekday: 'long', hour: '2-digit', minute: '2-digit' })
        return [
          `${found.s[0]} está sobre latitude ${p.lat.toFixed(1)}, longitude ${p.lng.toFixed(1)}, a ${Math.round(p.altKm)} km de altura e ${p.speedKmh.toLocaleString('pt-BR')} km/h. Dá uma volta a cada ${Math.round(1440 / found.s[8])} minutos.`,
          home ? (pass ? `Próxima passagem sobre ${home.name}: ${hm(pass.start)}, até ${pass.maxElev}° acima do horizonte (ponto mais alto às ${new Date(pass.peak).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}). Pra ver a olho nu precisa estar escuro aí e o satélite iluminado pelo Sol: costuma ser logo depois do anoitecer ou antes do amanhecer.` : `Não passa sobre ${home.name} nas próximas 48 h.`) : '',
          shown()
        ].filter(Boolean).join(' ')
      }
      emitUi({ tab: 'globo', layer: 'satelites', satGroup: group })
      return `${data.list.length.toLocaleString('pt-BR')} satélites no grupo "${data.label}" (órbitas da CelesTrak).${shown()}`
    }

    if (acao === 'furacoes') {
      const all = await storms()
      emitUi({ tab: 'globo', layer: 'furacoes', ...(all[0] ? { select: `storm:${all[0].id}`, focus: { lat: all[0].lat, lng: all[0].lng, altitude: 1.6 } } : {}) })
      if (!all.length) return 'Nenhum furacão, tufão ou ciclone ativo no mundo agora (GDACS).'
      const t = normalize(target)
      const pick = (t && all.find((s) => normalize(s.name).includes(t))) || all[0]
      if (pick !== all[0]) emitUi({ tab: 'globo', layer: 'furacoes', select: `storm:${pick.id}`, focus: { lat: pick.lat, lng: pick.lng, altitude: 1.6 } })
      return [
        `${all.length} ${all.length === 1 ? 'ciclone ativo' : 'ciclones ativos'} no mundo: ${all.map((s) => `${s.name} (${s.category}, ${s.windKmh} km/h)`).join('; ')}.`,
        `${pick.name}: perto de latitude ${pick.lat.toFixed(1)}, longitude ${pick.lng.toFixed(1)}${pick.countries.length ? `, pode afetar ${pick.countries.join(', ')}` : ''}. Alerta ${{ Red: 'vermelho', Orange: 'laranja', Green: 'verde' }[pick.alert] ?? pick.alert} do GDACS.`,
        shown()
      ].join(' ')
    }

    if (acao === 'foguetes') {
      const { past, next } = await launches()
      const t = normalize(target)
      const match = (l: { rocket: string; provider: string; mission: string; name: string }) => !t || normalize(`${l.rocket} ${l.provider} ${l.mission} ${l.name}`).includes(t)
      const n = next.filter(match)
      const p = past.filter(match)
      const first = n[0] ?? p[0]
      emitUi({ tab: 'globo', layer: 'foguetes', ...(first ? { select: `launch:${first.id}`, focus: { lat: first.lat, lng: first.lng, altitude: 1.8 } } : {}) })
      const day = (iso: string) => new Date(iso).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
      const parts = [
        n.length ? `Próximos lançamentos${t ? ` (${target})` : ''}: ${n.slice(0, 4).map((l) => `${l.rocket} com ${l.mission || l.name} (${l.provider}), ${day(l.when)}, ${l.status}`).join('; ')}.` : `Nenhum lançamento marcado${t ? ` de ${target}` : ''}.`,
        p.length ? `Nos últimos 30 dias: ${p.length} ${p.length === 1 ? 'lançamento' : 'lançamentos'}${t ? ` de ${target}` : ''}, ${p.filter((l) => l.status === 'sucesso').length} com sucesso. O mais recente: ${p[0].rocket}, ${day(p[0].when)}, ${p[0].status}.` : '',
        'Horários no fuso do PC.',
        shown()
      ]
      return parts.filter(Boolean).join(' ')
    }

    if (acao === 'cabos') {
      const all = await cables()
      const t = normalize(target.replace(/\b(cabo|cabos|submarino|submarinos)\b/gi, ''))
      const pick = t ? all.find((c) => normalize(c[1]) === t) ?? all.find((c) => normalize(c[1]).includes(t)) : null
      if (pick) {
        const line = pick[3][0] ?? []
        const mid = line[Math.floor(line.length / 2)] ?? [0, 0]
        emitUi({ tab: 'globo', layer: 'cabos', select: `cable:${pick[0]}`, focus: { lat: mid[0], lng: mid[1], altitude: 1.8 } })
        return `Mostrando o cabo ${pick[1]} no globo. A ficha (comprimento, donos, onde chega) aparece ao lado.${shown()}`
      }
      // Cidade: os cabos que passam perto dela.
      const p = t ? await place(target) : null
      if (p) {
        const near = all.filter((c) => c[3].some((line) => line.some(([lat, lng]) => distanceKm({ lat, lng }, p) < 60)))
        emitUi({ tab: 'globo', layer: 'cabos', focus: { lat: p.lat, lng: p.lng, altitude: 1.2 } })
        return near.length ? `${near.length} cabos submarinos chegam perto de ${p.name}: ${near.slice(0, 12).map((c) => c[1]).join(', ')}.${shown()}` : `Nenhum cabo submarino chega a menos de 60 km de ${p.name}.`
      }
      emitUi({ tab: 'globo', layer: 'cabos', focus: { lat: -5, lng: -30, altitude: 2.4 } })
      return `${all.length} cabos submarinos de internet no mapa (TeleGeography). Quase toda a internet entre continentes passa por eles.${shown()}`
    }

    if (acao === 'dia_noite') {
      emitUi({ tab: 'globo', layer: 'noite' })
      return `Mostrando no globo onde é dia e onde é noite agora (a sombra anda sozinha).${shown()}`
    }

    if (acao === 'queimadas') {
      const f = await fires()
      if (!f.cells.length) return 'A NASA não registrou focos de queimada nas últimas 24 h (ou ainda não mandou os dados).'
      const t = normalize(target)
      const p = t && !/mundo|planeta/.test(t) ? await place(target) : !t ? await place('') : null
      if (p) {
        const near = f.cells.map((c) => [km(c[0], c[1], p.lat, p.lng), c] as const).filter(([d]) => d <= 300).sort((a, b) => a[0] - b[0])
        emitUi({ tab: 'globo', layer: 'queimadas', focus: { lat: p.lat, lng: p.lng, altitude: 0.9 } })
        if (!near.length) return `Nenhum foco de queimada num raio de 300 km de ${p.name} nas últimas 24 h (satélites VIIRS da NASA). No mundo: ${f.count.toLocaleString('pt-BR')} focos.${shown()}`
        const n = near.reduce((a, [, c]) => a + c[2], 0)
        const [d0, c0] = near[0]
        return `${n} focos de queimada num raio de 300 km de ${p.name} nas últimas 24 h, em ${near.length} áreas. O mais perto fica a ${Math.round(d0)} km (${c0[2]} foco${c0[2] > 1 ? 's' : ''}, até ${c0[3].toLocaleString('pt-BR')} MW). No mundo: ${f.count.toLocaleString('pt-BR')} focos.${shown()}`
      }
      const top = f.cells[0]
      emitUi({ tab: 'globo', layer: 'queimadas', focus: { lat: top[0], lng: top[1], altitude: 1.6 }, select: 'fire:0' })
      return `${f.count.toLocaleString('pt-BR')} focos de queimada no mundo nas últimas 24 h (satélites VIIRS da NASA), agrupados em ${f.cells.length.toLocaleString('pt-BR')} áreas. A mais forte fica em ${top[0].toFixed(1)}°, ${top[1].toFixed(1)}° (${top[2]} focos, até ${top[3].toLocaleString('pt-BR')} MW).${shown()}`
    }

    if (acao === 'raios' || acao === 'nuvens') {
      if (!hasUi()) return acao === 'raios' ? 'Os raios só aparecem no globo (aba Globo), com a janela do Kairos aberta.' : 'As nuvens só aparecem no globo (aba Globo), com a janela do Kairos aberta.'
      const p = target ? await place(target) : null
      emitUi({ tab: 'globo', layer: acao, ...(p ? { focus: { lat: p.lat, lng: p.lng, altitude: 1.4 } } : {}) })
      return acao === 'raios'
        ? 'Mostrando no globo os raios dos últimos 15 minutos (rede da NOAA; amarelo fraco até magenta forte). A lista ao lado diz a distância do mais perto do centro da tela.'
        : 'Mostrando as nuvens de satélite no globo (infravermelho, de hora em hora). Elas aparecem de longe; de perto o mapa entra no lugar.'
    }

    if (acao === 'vento') {
      const w = await wind()
      const p = await place(target)
      if (!p) return 'Não sei de qual lugar. Pergunte ao usuário.'
      const at = windAt(w, p.lat, p.lng)
      emitUi({ tab: 'globo', layer: 'vento', focus: { lat: p.lat, lng: p.lng, altitude: 1.4 } })
      return `Vento perto do chão em ${p.name}: ${Math.round(at.kmh)} km/h, vindo do ${compass(at.from)} (modelo GFS da NOAA, rodada de ${w.run}; é uma média de área, não a rajada).${shown()}`
    }

    if (acao === 'rota') {
      const [a, b] = target.includes('>') ? target.split('>').map((x) => x.trim()) : ['', target]
      if (!b) return 'Faltou o destino. Pergunte ao usuário para onde.'
      const r = await route(a, b)
      emitUi({ tab: 'globo', route: { de: a, para: b } })
      return `De ${r.from.name} até ${r.to.name}: ${r.km.toLocaleString('pt-BR')} km de carro, cerca de ${durationText(r.min)} sem trânsito (OSRM/OpenStreetMap).${hasUi() ? ' A rota está no globo, com o link pro Google Maps (que mostra o trânsito).' : ''}`
    }

    if (acao === 'lugar') {
      let p = await place(target)
      // Rua, endereço ou ponto (o geocoder de cidades não acha): busca no OpenStreetMap.
      if (!p && target) {
        const hit = (await searchPlaces(target).catch(() => []))[0]
        if (hit) {
          emitUi({ tab: 'globo', focus: { lat: hit.lat, lng: hit.lng, altitude: 0.12 }, marker: { lat: hit.lat, lng: hit.lng, name: hit.name } })
          return `${hit.name}${hit.detail ? ` (${hit.detail})` : ''}: latitude ${hit.lat.toFixed(4)}, longitude ${hit.lng.toFixed(4)}.${hasUi() ? ' Girei o globo até lá.' : ''}`
        }
      }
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

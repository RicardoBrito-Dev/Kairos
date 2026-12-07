// Aba Globo: globo 3D (biblioteca globe.gl, carregada da internet na primeira vez que a aba abre)
// com camadas ao vivo que vêm do servidor do Kairos: terremotos, ISS, eventos da NASA e aviões.

;(() => {
  const $ = (id) => document.getElementById(id)
  const api = (path) => window.KairosApi(path).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`erro ${r.status}`))))

  const GLOBE_LIB = 'https://cdn.jsdelivr.net/npm/globe.gl@2/dist/globe.gl.min.js'
  const IMG = 'https://cdn.jsdelivr.net/npm/three-globe@2/example/img/'
  // Fronteiras dos países (Natural Earth, domínio público), do pacote de exemplos do globe.gl.
  const COUNTRIES_URL = 'https://cdn.jsdelivr.net/npm/globe.gl@2/example/datasets/ne_110m_admin_0_countries.geojson'
  const regionNames = (() => {
    try {
      return new Intl.DisplayNames(['pt-BR'], { type: 'region' })
    } catch {
      return null
    }
  })()

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  const when = (t) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

  const state = {
    layers: { paises: true, terremotos: true, iss: true, eventos_nasa: false, avioes: false, webcams: false, radios: false },
    /** Rádios com localização: [id, nome, lat, lng, país]. */
    radios: [],
    radiosError: '',
    playingRadio: null,
    webcams: [],
    webcamsInfo: null,
    webcamsCenter: null,
    countries: [],
    hoverCountry: null,
    countryInfo: {},
    /** Nível de zoom (0 = longe, 2 = perto): decide quantos nomes de países aparecem. */
    zoomLevel: 0,
    quakes: [],
    iss: null,
    events: [],
    /** Aviões da região (redes ADS-B, mais frescos) e do mundo todo (OpenSky, compacto). */
    planes: [],
    world: null,
    worldFetchedAt: 0,
    planesCenter: null,
    planesInfo: null,
    marker: null,
    selected: null,
    /** Última camada ligada: é ela que aparece na lista da direita. */
    focusLayer: 'terremotos'
  }

  let world = null
  let loading = null
  let countriesReady = Promise.resolve()
  let active = false
  const timers = []

  // -------------------------------------------------------------------------
  // Carregar a biblioteca e criar o globo
  // -------------------------------------------------------------------------

  function loadLib() {
    if (window.Globe) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = GLOBE_LIB
      s.onload = resolve
      s.onerror = () => reject(new Error('sem internet ou o site da biblioteca está fora do ar'))
      document.head.append(s)
    })
  }

  async function init() {
    await loadLib()
    const el = $('globe')
    // Versões novas usam "new Globe(el)"; as antigas, "Globe()(el)".
    try {
      world = new window.Globe(el)
    } catch {
      world = window.Globe()(el)
    }
    world
      .globeImageUrl(IMG + 'earth-night.jpg')
      .bumpImageUrl(IMG + 'earth-topology.png')
      .backgroundImageUrl(IMG + 'night-sky.png')
      .atmosphereColor('#38e1ff')
      .atmosphereAltitude(0.18)
      // Países: contorno, território aceso ao passar o mouse, clique abre a ficha.
      .polygonCapColor((f) => (f === state.hoverCountry || state.selected === `country:${f.code}` ? 'rgba(56,225,255,0.22)' : 'rgba(56,225,255,0.025)'))
      .polygonSideColor(() => 'rgba(56,225,255,0.06)')
      .polygonStrokeColor((f) => (state.selected === `country:${f.code}` ? 'rgba(160,240,255,0.95)' : 'rgba(110,210,255,0.4)'))
      .polygonAltitude((f) => (f === state.hoverCountry || state.selected === `country:${f.code}` ? 0.012 : 0.005))
      .polygonLabel((f) => `<div class="globe-tip">${esc(f.name)}</div>`)
      .onPolygonHover((f) => {
        state.hoverCountry = f
        restylePolygons()
        $('globe').style.cursor = f ? 'pointer' : ''
      })
      .onPolygonClick((f) => f.code && selectCountry(f.code, true))
      .polygonsTransitionDuration(150)
      // Aviões do mundo todo como pontinhos (milhares: tudo num desenho só, para ficar leve).
      .pointLat('lat')
      .pointLng('lng')
      .pointAltitude(0.004)
      .pointRadius(0.055)
      .pointColor((d) => d.color)
      .pointResolution(4)
      .pointsMerge(true)
      .pointsTransitionDuration(0)
      // Ondas nos terremotos fortes.
      .ringLat('lat')
      .ringLng('lng')
      .ringColor(() => (t) => `rgba(255,106,61,${1 - t})`)
      .ringMaxRadius((d) => d.mag * 1.2)
      .ringPropagationSpeed(2)
      .ringRepeatPeriod(1400)
      // Rota da ISS.
      .pathPoints('points')
      .pathPointLat('lat')
      .pathPointLng('lng')
      .pathPointAlt(() => 0.06)
      .pathColor(() => ['rgba(255,255,255,0.05)', 'rgba(56,225,255,0.8)'])
      .pathDashLength(0.02)
      .pathDashGap(0.008)
      .pathDashAnimateTime(30000)
      // Tudo o que aparece no globo é um elemento HTML (desenho de avião, ícones, círculos).
      .htmlLat('lat')
      .htmlLng('lng')
      .htmlAltitude((d) => d.alt)
      .htmlElement((d) => markerFor(d))
      .htmlTransitionDuration(0)
    // Esconde o que está atrás do globo (nas versões que suportam).
    if (typeof world.htmlElementVisibilityModifier === 'function')
      world.htmlElementVisibilityModifier((el, visible) => (el.style.opacity = visible ? '' : '0'))
    world.controls().autoRotate = true
    world.controls().autoRotateSpeed = 0.35
    // Quando você para de girar sobre outra região, os aviões de lá são buscados.
    world.controls().addEventListener?.('end', followView)
    // Ao aproximar ou afastar, mais ou menos nomes de países.
    world.controls().addEventListener?.('change', onZoom)
    countriesReady = loadCountries()
    // Tela estreita (celular): câmera mais longe pra o globo inteiro caber.
    world.pointOfView({ lat: -15, lng: -50, altitude: window.innerWidth < 600 ? 3.3 : 2.4 })
    // Celular: painéis recolhidos; tocar no título abre/fecha.
    for (const [panel, title] of [[$('layers'), $('layers').querySelector('h3')], [$('info'), $('info-title')]]) {
      title.addEventListener('click', () => panel.classList.toggle('open'))
    }
    resize()
    window.addEventListener('resize', resize)
    $('globe-msg').textContent = ''
  }

  // -------------------------------------------------------------------------
  // Países
  // -------------------------------------------------------------------------

  function codeOf(p) {
    return [p.ISO_A2, p.ISO_A2_EH, p.WB_A2, p.iso_a2].find((c) => /^[A-Z]{2}$/.test(c ?? '')) ?? ''
  }

  function namePt(code, p) {
    try {
      if (code && regionNames) return regionNames.of(code)
    } catch {
      /* código desconhecido */
    }
    return p.NAME_PT ?? p.ADMIN ?? p.NAME ?? 'País'
  }

  /** Ponto para o nome: o que o Natural Earth sugere ou o meio da maior parte do território. */
  function labelPoint(f) {
    const p = f.properties
    if (typeof p.LABEL_Y === 'number' && typeof p.LABEL_X === 'number') return { lat: p.LABEL_Y, lng: p.LABEL_X }
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates
    const ring = polys.map((poly) => poly[0]).sort((a, b) => b.length - a.length)[0] ?? []
    const lngs = ring.map((c) => c[0])
    const lats = ring.map((c) => c[1])
    return { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2 }
  }

  async function loadCountries() {
    try {
      const res = await fetch(COUNTRIES_URL)
      const geo = await res.json()
      state.countries = geo.features
        .filter((f) => f.geometry && f.properties.ADMIN !== 'Antarctica')
        .map((f) => {
          const code = codeOf(f.properties)
          return Object.assign(f, { code, name: namePt(code, f.properties), rank: f.properties.LABELRANK ?? 5, ...labelPoint(f) })
        })
      render()
    } catch (e) {
      console.warn('países', e.message)
    }
  }

  function restylePolygons() {
    if (!world) return
    // Passar as mesmas funções de novo faz o globo redesenhar com o estado novo.
    world.polygonCapColor(world.polygonCapColor()).polygonAltitude(world.polygonAltitude()).polygonStrokeColor(world.polygonStrokeColor())
  }

  /** Depois de um voo automático (comando ou clique na lista), a câmera muda sem o evento de arrastar. */
  function afterFly(ms = 1300) {
    setTimeout(() => {
      onZoom()
      followView()
    }, ms + 100)
  }

  let zoomTimer = null
  function onZoom() {
    clearTimeout(zoomTimer)
    zoomTimer = setTimeout(() => {
      const alt = world.pointOfView().altitude
      const level = alt > 1.8 ? 0 : alt > 0.9 ? 1 : 2
      if (level !== state.zoomLevel) {
        state.zoomLevel = level
        render()
      }
      // De perto, os desenhos acompanham a região que está na tela.
      if (state.layers.avioes && level >= 1) moveTick()
    }, 150)
  }

  async function selectCountry(code, fly) {
    const f = state.countries.find((c) => c.code === code)
    const before = state.selected
    state.selected = `country:${code}`
    elements.get(before)?.firstChild?.classList.remove('selected')
    restylePolygons()
    if (fly && f && world) {
      world.controls().autoRotate = false
      world.pointOfView({ lat: f.lat, lng: f.lng, altitude: 1.4 }, 1200)
      afterFly(1200)
    }
    renderDetail(state.selected)
    if (!state.countryInfo[code]) {
      try {
        state.countryInfo[code] = await api(`/api/geo/pais?codigo=${code}`)
      } catch {
        state.countryInfo[code] = { code, name: f?.name ?? code, error: true }
      }
      if (state.selected === `country:${code}`) renderDetail(state.selected)
    }
  }

  function resize() {
    if (!world) return
    const el = $('globe')
    world.width(el.clientWidth).height(el.clientHeight)
  }

  // -------------------------------------------------------------------------
  // Dados
  // -------------------------------------------------------------------------

  async function refresh(layer) {
    try {
      if (layer === 'terremotos') state.quakes = await api('/api/geo/terremotos')
      if (layer === 'iss') state.iss = await api('/api/geo/iss')
      if (layer === 'eventos_nasa') state.events = await api('/api/geo/eventos_nasa')
      if (layer === 'radios' && !state.radios.length) {
        try {
          state.radios = await api('/api/radios')
          state.radiosError = ''
        } catch (e) {
          state.radiosError = e.message
        }
        dotsKey = ''
      }
      if (layer === 'webcams') {
        // De perto: as câmeras em volta do centro da tela; de longe: as mais vistas do mundo.
        const pov = world?.pointOfView()
        const near = pov && state.zoomLevel >= 1
        state.webcamsCenter = near ? { lat: pov.lat, lng: pov.lng } : null
        const found = await api(near ? `/api/cameras/mundo?lat=${pov.lat}&lng=${pov.lng}&raio=250` : '/api/cameras/mundo')
        state.webcams = found.cameras ?? []
        state.webcamsInfo = found
      }
      if (layer === 'avioes') {
        // Mundo todo: respeita o intervalo do OpenSky (o servidor também guarda).
        if (!state.world || Date.now() - state.worldFetchedAt > (state.world.nextUpdateMs ?? 300_000)) {
          state.worldFetchedAt = Date.now()
          api('/api/geo/avioes_mundo')
            .then((w) => {
              state.world = w
              dotsKey = ''
              render()
            })
            .catch((e) => {
              state.world = { list: [], at: Date.now(), source: 'OpenSky', nextUpdateMs: 120_000, error: e.message }
              render()
            })
        }
        if (!state.planesCenter) {
          const city = await api('/api/geo/cidade').catch(() => null)
          const pov = world?.pointOfView()
          state.planesCenter = city ? { ...city, where: `de ${city.name}` } : pov ? { lat: pov.lat, lng: pov.lng, where: 'do centro do globo' } : { lat: -23.55, lng: -46.63, where: 'de São Paulo' }
        }
        const c = state.planesCenter
        const found = await api(`/api/geo/avioes?lat=${c.lat}&lng=${c.lng}&raio=450`)
        state.planes = found.list
        state.planesInfo = { ...found, where: c.where ?? (c.name ? `de ${c.name}` : 'do ponto escolhido') }
      }
    } catch (e) {
      console.warn('camada', layer, e.message)
      if (layer === 'avioes') state.planesInfo = { list: [], problems: [e.message], radiusKm: 450, where: state.planesCenter?.where ?? '' }
    }
    render()
  }

  function refreshActive() {
    for (const [layer, on] of Object.entries(state.layers)) if (on) refresh(layer)
  }

  /** Aviões andando: redesenha os desenhos de perto (os pontinhos de longe, a cada 30 s). */
  function moveTick() {
    if (!world || !state.layers.avioes) return
    world.htmlElementsData(currentMarkers())
    updateDots()
  }
  setInterval(() => active && state.zoomLevel >= 1 && moveTick(), 3000)

  // Cada camada se atualiza no seu ritmo, só com a aba aberta.
  const RATES = { terremotos: 120_000, iss: 5_000, eventos_nasa: 900_000, avioes: 15_000 }

  function startTimers() {
    stopTimers()
    for (const [layer, ms] of Object.entries(RATES)) timers.push(setInterval(() => active && state.layers[layer] && refresh(layer), ms))
  }

  function stopTimers() {
    while (timers.length) clearInterval(timers.pop())
  }

  // -------------------------------------------------------------------------
  // Desenhar
  // -------------------------------------------------------------------------

  const quakeColor = (m) => (m >= 6 ? '#ff2d4a' : m >= 4.5 ? '#ff6a3d' : m >= 2.5 ? '#ffa94d' : '#ffd88a')
  const EVENT_COLORS = { Queimada: '#ff8a2a', Tempestade: '#7cc7ff', Vulcão: '#ff4d4d', 'Gelo marinho': '#d6f3ff', Enchente: '#4d8bff' }

  const EVENT_ICONS = { Queimada: '🔥', Tempestade: '🌀', Vulcão: '🌋', 'Gelo marinho': '🧊', Enchente: '🌊', Seca: '☀️', 'Poeira e fumaça': '🌫️', Deslizamento: '⛰️', Neve: '❄️', 'Temperatura extrema': '🌡️' }
  const PLANE_SVG = '<svg viewBox="0 0 24 24"><path d="M12 1.5c.7 0 1.2.6 1.2 1.4V9l8.3 4.7v2.1l-8.3-2.5v4.9l2.3 1.7v1.6L12 20.6l-3.5.9v-1.6l2.3-1.7v-4.9l-8.3 2.5v-2.1L10.8 9V2.9c0-.8.5-1.4 1.2-1.4z"/></svg>'
  const planeColor = (p) => (p.altitudeM === 0 ? '#8a96a8' : p.altitudeM == null ? '#cfd8e3' : p.altitudeM < 3000 ? '#ffd36e' : p.altitudeM < 9000 ? '#7cf3a0' : '#38e1ff')

  /** Os elementos ficam guardados por chave: atualizar a posição não recria o desenho. */
  const elements = new Map()

  /**
   * O globo move o elemento de fora a cada quadro (transform). Por isso o desenho fica num
   * elemento de dentro: nada de CSS mexendo no transform de fora (senão os dois brigam e trava).
   */
  function markerFor(d) {
    let anchor = elements.get(d.key)
    if (!anchor) {
      anchor = document.createElement('div')
      anchor.className = 'marker-anchor'
      const inner = document.createElement('div')
      inner.addEventListener('click', (e) => {
        e.stopPropagation()
        select(d.key, true)
      })
      anchor.append(inner)
      elements.set(d.key, anchor)
    }
    const el = anchor.firstChild
    el.className = `marker ${d.kind}${state.selected === d.key ? ' selected' : ''}`
    el.dataset.tip = d.tip ?? ''
    if (d.kind === 'plane') {
      if (!el.firstChild) el.innerHTML = PLANE_SVG
      el.style.color = d.color
      el.firstChild.style.transform = `rotate(${d.heading ?? 0}deg)`
    } else if (d.kind === 'quake') {
      el.style.setProperty('--size', `${d.size}px`)
      el.style.setProperty('--color', d.color)
      el.classList.toggle('strong', d.strong)
    } else if (d.kind === 'eonet') {
      el.textContent = d.icon
    } else if (d.kind === 'iss') {
      el.textContent = 'ISS'
    } else if (d.kind === 'place') {
      el.textContent = d.name
    } else if (d.kind === 'country') {
      el.textContent = d.name
    } else if (d.kind === 'webcam') {
      el.textContent = '📷'
    } else if (d.kind === 'radio') {
      el.textContent = '📻'
      el.classList.toggle('playing', Boolean(d.playing))
    }
    return anchor
  }

  /** Tudo o que deve aparecer no globo agora, com a dica que aparece ao passar o mouse. */
  function markers() {
    const list = []
    if (state.layers.terremotos)
      for (const q of state.quakes.filter((x) => x.mag >= 2 || state.selected === `quake:${x.id}`))
        list.push({
          key: `quake:${q.id}`,
          kind: 'quake',
          lat: q.lat,
          lng: q.lng,
          alt: 0.003,
          size: Math.round(5 + q.mag * 2.6),
          color: quakeColor(q.mag),
          strong: q.mag >= 4.5,
          tip: `M${q.mag} · ${q.place}`
        })
    if (state.layers.eventos_nasa)
      for (const e of state.events.slice(0, 200))
        list.push({ key: `eonet:${e.id}`, kind: 'eonet', lat: e.lat, lng: e.lng, alt: 0.005, icon: EVENT_ICONS[e.category] ?? '⚠️', tip: `${e.category} · ${e.title}` })
    if (state.layers.avioes && state.zoomLevel >= 1)
      for (const p of nearbyPlanes(state.zoomLevel === 2 ? 700 : 1600, 250))
        list.push({
          key: `plane:${p.id}`,
          kind: 'plane',
          lat: p.lat,
          lng: p.lng,
          alt: p.altitudeM ? 0.002 + p.altitudeM / 3_000_000 : 0.001,
          heading: p.heading,
          color: planeColor(p),
          tip: `${p.callsign}${p.type ? ` · ${p.type}` : ''} · ${p.altitudeM ? `${p.altitudeM.toLocaleString('pt-BR')} m` : 'no chão'}`
        })
    if (state.layers.paises) {
      const maxRank = [2, 4, 10][state.zoomLevel]
      for (const c of state.countries)
        if (c.rank <= maxRank || state.selected === `country:${c.code}`)
          list.push({ key: `name:${c.code || c.name}`, kind: 'country', lat: c.lat, lng: c.lng, alt: 0.008, name: c.name })
    }
    if (state.layers.radios && state.zoomLevel >= 1) {
      const c = viewCenter()
      const maxKm = state.zoomLevel === 2 ? 500 : 1300
      const near = []
      for (const r of state.radios) {
        if (Math.abs(r[2] - c.lat) > maxKm / 100) continue
        const d = distKm(c, { lat: r[2], lng: r[3] })
        if (d <= maxKm) near.push([d, r])
      }
      near.sort((a, b) => a[0] - b[0])
      for (const [, r] of near.slice(0, state.zoomLevel === 2 ? 200 : 80))
        list.push({ key: `radio:${r[0]}`, kind: 'radio', lat: r[2], lng: r[3], alt: 0.004, tip: `📻 ${r[1]}`, playing: state.playingRadio === r[0] })
    }
    if (state.layers.webcams)
      for (const c of state.webcams) list.push({ key: `webcam:${c.id}`, kind: 'webcam', lat: c.lat, lng: c.lng, alt: 0.006, tip: `📷 ${c.name}${c.city ? ` · ${c.city}` : ''}` })
    if (state.layers.iss && state.iss) list.push({ key: 'iss', kind: 'iss', lat: state.iss.lat, lng: state.iss.lng, alt: 0.06, tip: `Estação Espacial · ${state.iss.altitudeKm} km` })
    if (state.marker) list.push({ key: 'place', kind: 'place', ...state.marker, alt: 0.01 })
    return list
  }

  /** Adianta a posição pelo tempo que passou, com a velocidade e o rumo (entre uma atualização e outra). */
  function advance(lat, lng, speedKmh, heading, ms) {
    if (!speedKmh || ms <= 0 || ms > 15 * 60_000) return [lat, lng]
    const km = (speedKmh * ms) / 3_600_000
    const rad = (heading * Math.PI) / 180
    const dLat = (km * Math.cos(rad)) / 111.2
    const dLng = (km * Math.sin(rad)) / (111.2 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)))
    return [lat + dLat, ((lng + dLng + 540) % 360) - 180]
  }

  /** Todos os aviões: os do mundo, com os da região por cima (são mais frescos). */
  function allPlanes() {
    const byId = new Map()
    const now = Date.now()
    if (state.world?.list)
      for (const [id, lat, lng, alt, speed, heading, callsign] of state.world.list) {
        const [la, ln] = alt === -1 ? [lat, lng] : advance(lat, lng, speed, heading, now - state.world.at)
        byId.set(id, { id, lat: la, lng: ln, altitudeM: alt === -1 ? 0 : alt, speedKmh: speed, heading, callsign })
      }
    for (const p of state.planes) byId.set(p.id, p)
    return byId
  }

  function viewCenter() {
    const pov = world?.pointOfView()
    return pov ? { lat: pov.lat, lng: pov.lng } : state.planesCenter ?? { lat: -15, lng: -50 }
  }

  /** Os mais perto do centro da tela, para virar desenho de avião. */
  function nearbyPlanes(maxKm, max) {
    const c = viewCenter()
    const list = []
    for (const p of allPlanes().values()) {
      // Filtro rápido por graus antes da conta exata.
      if (Math.abs(p.lat - c.lat) > maxKm / 100) continue
      const d = distKm(c, p)
      if (d <= maxKm) list.push({ ...p, distanceKm: Math.round(d) })
    }
    return list.sort((a, b) => a.distanceKm - b.distanceKm).slice(0, max)
  }

  let dotsKey = ''
  let dotsAt = 0
  /** Pontinhos do mundo todo (de longe). Só refaz quando muda algo ou a cada 30 s. */
  function updateDots(force) {
    if (!world) return
    const show = state.layers.avioes && state.zoomLevel < 2
    const radios = state.layers.radios && state.zoomLevel < 2
    const key = `${show}-${radios}-${state.zoomLevel}-${state.world?.at}-${state.planes.length}-${state.radios.length}`
    if (!force && key === dotsKey && Date.now() - dotsAt < 30_000) return
    dotsKey = key
    dotsAt = Date.now()
    const dots = show ? [...allPlanes().values()].map((p) => ({ lat: p.lat, lng: p.lng, color: planeColor(p) })) : []
    if (radios) for (const r of state.radios) dots.push({ lat: r[2], lng: r[3], color: '#ff78c8' })
    world.pointsData(dots)
  }

  function renderPlanesHint() {
    const hint = $('planes-hint')
    const info = state.planesInfo
    if (!state.layers.avioes) {
      hint.textContent = 'Aviões até ~450 km da sua cidade (KAIROS_CITY). Gire o globo e pare sobre outra região para ver os aviões de lá.'
      return
    }
    const w = state.world
    const worldText = w
      ? w.list.length
        ? `${w.list.length.toLocaleString('pt-BR')} no mundo (OpenSky, a cada ${Math.round((w.nextUpdateMs ?? 300_000) / 60_000)} min).`
        : `Mundo: ${w.error ?? 'sem dados'}.`
      : 'Carregando o mundo…'
    const regionText = !info
      ? 'Procurando na região…'
      : info.list.length
      ? `${info.list.length} ao vivo num raio de ${info.radiusKm} km ${info.where} (rede ${info.source}).`
      : `Nenhum ao vivo num raio de ${info.radiusKm} km ${info.where}.`
    hint.textContent = `${worldText} ${regionText} Aproxime o globo para ver os desenhos.`
  }

  function render() {
    renderPlanesHint()
    // Contadores e lista lateral funcionam mesmo sem o globo (sem internet).
    setCount('terremotos', state.quakes.length)
    setCount('eventos_nasa', state.events.length)
    setCount('webcams', state.webcams.length)
    setCount('radios', state.radios.length ? state.radios.length.toLocaleString('pt-BR') : 0)
    setCount('avioes', state.world?.list?.length ? state.world.list.length.toLocaleString('pt-BR') : state.planes.length)
    setCount('iss', state.iss ? `${state.iss.altitudeKm} km` : '')
    renderList()
    if (state.selected) renderDetail(state.selected)
    if (!world) return

    world.polygonsData(state.layers.paises ? state.countries : [])
    updateDots()
    world.ringsData(state.layers.terremotos ? state.quakes.filter((q) => q.mag >= 4.5) : [])
    world.pathsData(state.layers.iss && state.iss?.path?.length ? [{ points: state.iss.path }] : [])
    world.htmlElementsData(currentMarkers())
  }

  function currentMarkers() {
    const list = markers()
    // Esquece os desenhos que saíram (avião que sumiu, camada desligada).
    const keep = new Set(list.map((d) => d.key))
    for (const key of elements.keys()) if (!keep.has(key)) elements.delete(key)
    return list
  }

  function setCount(layer, value) {
    const el = document.querySelector(`[data-count="${layer}"]`)
    if (el) el.textContent = value === 0 ? '' : value
  }

  /** A lista da direita mostra a última camada ligada (ou a primeira que estiver ligada). */
  function renderList() {
    const list = $('info-list')
    list.innerHTML = ''
    const order = ['radios', 'webcams', 'avioes', 'eventos_nasa', 'terremotos']
    const shown = state.layers[state.focusLayer] && state.focusLayer !== 'iss' ? state.focusLayer : order.find((l) => state.layers[l])
    const add = (key, badge, title, sub) => {
      const li = document.createElement('li')
      li.innerHTML = `<b>${esc(badge)}</b><div><span>${esc(title)}</span><small>${esc(sub)}</small></div>`
      li.onclick = () => select(key, true)
      list.append(li)
    }
    if (shown === 'radios') {
      $('info-title').textContent = state.zoomLevel >= 1 ? 'Rádios perto do centro da tela' : 'Rádios mais ouvidas do mundo'
      const c = viewCenter()
      const items = state.zoomLevel >= 1 ? state.radios.map((r) => [distKm(c, { lat: r[2], lng: r[3] }), r]).sort((a, b) => a[0] - b[0]).slice(0, 40) : state.radios.slice(0, 40).map((r) => [null, r])
      for (const [d, r] of items) add(`radio:${r[0]}`, d == null ? r[4] || '📻' : `${Math.round(d)}km`, r[1], r[4])
      if (!state.radios.length) list.innerHTML = `<li><span>${esc(state.radiosError || 'Carregando as rádios…')}</span></li>`
    } else if (shown === 'webcams') {
      const info = state.webcamsInfo
      $('info-title').textContent = info?.error ? 'Câmeras do mundo' : `Câmeras · ${info?.where ?? ''}`
      for (const c of state.webcams.slice(0, 40)) add(`webcam:${c.id}`, '📷', c.name, c.city)
      if (!state.webcams.length) list.innerHTML = `<li><span>${esc(info?.error ?? (info ? 'Nenhuma câmera aqui. Gire o globo e aproxime de outra região.' : 'Buscando câmeras…'))}</span></li>`
    } else if (shown === 'avioes') {
      $('info-title').textContent = 'Aviões perto do centro da tela'
      const near = nearbyPlanes(2500, 30)
      for (const p of near) add(`plane:${p.id}`, p.distanceKm != null ? `${p.distanceKm}km` : '✈', p.callsign, `${p.altitudeM ? `${p.altitudeM.toLocaleString('pt-BR')} m` : 'no chão'}${p.type ? ` · ${p.type}` : ''}`)
      if (!near.length) list.innerHTML = `<li><span>${state.planesInfo ? 'Nenhum avião encontrado. Gire o globo até outra região e clique em "Procurar aqui".' : 'Procurando aviões…'}</span></li>`
    } else if (shown === 'eventos_nasa') {
      $('info-title').textContent = 'Eventos da NASA em aberto'
      for (const e of state.events.slice(0, 40)) add(`eonet:${e.id}`, '●', e.title, e.category)
      if (!state.events.length) list.innerHTML = '<li><span>Carregando…</span></li>'
    } else if (shown === 'terremotos') {
      $('info-title').textContent = 'Terremotos · últimas 24 h'
      const strong = state.quakes.filter((q) => q.mag >= 2.5).slice(0, 40)
      for (const q of strong) add(`quake:${q.id}`, q.mag.toFixed(1), q.place, when(q.time))
      if (!strong.length) list.innerHTML = '<li><span>Carregando…</span></li>'
    } else {
      $('info-title').textContent = 'Ligue uma camada'
    }
  }

  function find(key) {
    if (key.startsWith('country:')) {
      const c = state.countries.find((x) => `country:${x.code}` === key)
      return c && { kind: 'country', lat: c.lat, lng: c.lng, data: { ...c, ...(state.countryInfo[c.code] ?? {}) } }
    }
    if (key.startsWith('radio:')) {
      const r = state.radios.find((x) => `radio:${x[0]}` === key)
      return r && { kind: 'radio', lat: r[2], lng: r[3], data: { id: r[0], name: r[1], ...(state.radioInfo?.[r[0]] ?? {}) } }
    }
    if (key.startsWith('webcam:')) {
      const c = state.webcams.find((x) => `webcam:${x.id}` === key)
      return c && { kind: 'webcam', lat: c.lat, lng: c.lng, data: c }
    }
    if (key === 'iss') return state.iss && { kind: 'iss', lat: state.iss.lat, lng: state.iss.lng, data: state.iss }
    const [kind, id] = key.split(':')
    if (kind === 'plane') {
      const p = allPlanes().get(id)
      return p && { kind, lat: p.lat, lng: p.lng, data: { ...p, distanceKm: Math.round(distKm(viewCenter(), p)) } }
    }
    const source = kind === 'quake' ? state.quakes : kind === 'eonet' ? state.events : []
    const data = source.find((x) => String(x.id) === id)
    return data && { kind, lat: data.lat, lng: data.lng, data }
  }

  function renderDetail(key) {
    const item = find(key)
    const box = $('info-detail')
    if (!item) return (box.innerHTML = '')
    const d = item.data
    if (item.kind === 'quake')
      box.innerHTML = `<strong>Magnitude ${d.mag}</strong><p>${esc(d.place)}</p><p>${when(d.time)} · ${d.depth} km de profundidade</p>${d.url ? `<a href="${esc(d.url)}" target="_blank" rel="noopener">Ver no USGS</a>` : ''}`
    else if (item.kind === 'iss')
      box.innerHTML = `<strong>Estação Espacial (ISS)</strong><p>${d.altitudeKm} km de altura · ${d.speedKmh.toLocaleString('pt-BR')} km/h</p><p>Lat ${d.lat.toFixed(2)}, Lon ${d.lng.toFixed(2)} · ${esc(d.visibility)}</p>`
    else if (item.kind === 'eonet')
      box.innerHTML = `<strong>${esc(d.title)}</strong><p>${esc(d.category)} · ${d.date ? when(d.date) : ''}</p>${d.source ? `<a href="${esc(d.source)}" target="_blank" rel="noopener">Fonte</a>` : ''}`
    else if (item.kind === 'radio') {
      const playing = state.playingRadio === d.id
      box.innerHTML = `<strong>📻 ${esc(d.name)}</strong>${d.country ? `<p>${esc([d.state, d.country].filter(Boolean).join(', '))}</p>` : ''}${d.tags ? `<p>${esc(d.tags)}</p>` : ''}${d.codec ? `<p>${esc(d.codec)}${d.bitrate ? ` · ${d.bitrate} kbps` : ''}</p>` : ''}<button class="ghost small" id="radio-play" type="button">${playing ? '■ Parar' : '▶ Tocar'}</button>`
      $('radio-play').onclick = () => (playing ? window.KairosRadio?.stop() : playRadio(d.id))
      // A estrela precisa da ficha completa (link, país…): só aparece depois que ela carregou.
      if (d.url && window.KairosFavs) box.querySelector('strong').append(' ', window.KairosFavs.star('radio', d, d.name))
    } else if (item.kind === 'webcam') {
      box.innerHTML = `<strong>📷 ${esc(d.name)}</strong><p>${esc(d.city)}</p><img class="webcam-preview" src="${esc(d.snapshot)}" alt="" referrerpolicy="no-referrer"><button class="ghost small" id="webcam-open" type="button">Abrir na aba Câmeras</button>`
      $('webcam-open').onclick = () => {
        window.openTab?.('cameras')
        window.KairosCameras?.handle({ tab: 'cameras', camera: d })
      }
    } else if (item.kind === 'country') {
      const n = (x) => x.toLocaleString('pt-BR')
      const rows = [
        d.capital && `Capital: ${esc(d.capital)}`,
        d.population && `População: ${d.population >= 1e6 ? `${(d.population / 1e6).toFixed(1).replace('.', ',')} milhões` : n(d.population)}`,
        d.areaKm2 && `Área: ${n(Math.round(d.areaKm2))} km²`,
        d.region && esc(d.region),
        d.languages?.length && `Idiomas: ${esc(d.languages.slice(0, 3).join(', '))}`,
        d.currencies?.length && `Moeda: ${esc(d.currencies.slice(0, 2).join(', '))}`
      ].filter(Boolean)
      box.innerHTML = `<strong>${d.flag ? d.flag + ' ' : ''}${esc(d.name)}</strong>${rows.length ? rows.map((r) => `<p>${r}</p>`).join('') : `<p>${d.error ? 'Não consegui carregar a ficha.' : 'Carregando a ficha…'}</p>`}`
    } else if (item.kind === 'plane')
      box.innerHTML = `<strong>${esc(d.callsign)}</strong><p>${d.type ? esc(d.type) + ' · ' : ''}${d.altitudeM ? `${d.altitudeM.toLocaleString('pt-BR')} m` : 'no chão'}${d.speedKmh ? ` · ${d.speedKmh} km/h` : ''}${d.heading != null ? ` · rumo ${d.heading}°` : ''}</p>${d.distanceKm != null ? `<p>${d.distanceKm} km de distância</p>` : ''}`
  }

  /** Busca a ficha completa da rádio e toca no player da lateral. */
  async function playRadio(id) {
    state.radioInfo ??= {}
    if (!state.radioInfo[id]) state.radioInfo[id] = await api(`/api/radios/uma?id=${encodeURIComponent(id)}`).catch(() => null)
    const r = state.radioInfo[id]
    if (r) window.KairosRadio?.play(r)
    if (state.selected === `radio:${id}`) renderDetail(state.selected)
  }

  // Quando o player troca de rádio (clique, comando ou parar), o ícone que pulsa acompanha.
  window.addEventListener('kairos-radio', (e) => {
    state.playingRadio = e.detail?.id ?? null
    if (e.detail) {
      state.radioInfo ??= {}
      state.radioInfo[e.detail.id] = e.detail
      // A ficha da direita passa a ser a da rádio que está tocando (sem tocar de novo).
      if (state.radios.some((r) => r[0] === e.detail.id)) state.selected = `radio:${e.detail.id}`
    }
    if (world) world.htmlElementsData(currentMarkers())
    if (state.selected?.startsWith('radio:')) renderDetail(state.selected)
  })

  function select(key, fly) {
    if (key.startsWith('radio:') && state.selected !== key) playRadio(key.slice(6))
    const before = state.selected
    state.selected = key
    elements.get(before)?.firstChild?.classList.remove('selected')
    elements.get(key)?.firstChild?.classList.add('selected')
    renderDetail(key)
    const item = find(key)
    if (fly && item && world) {
      world.controls().autoRotate = false
      world.pointOfView({ lat: item.lat, lng: item.lng, altitude: item.kind === 'plane' ? 0.3 : 1.6 }, 1200)
      afterFly(1200)
    }
  }

  // -------------------------------------------------------------------------
  // Camadas (clique)
  // -------------------------------------------------------------------------

  document.querySelectorAll('[data-layer]').forEach((box) => {
    box.onchange = () => {
      state.layers[box.dataset.layer] = box.checked
      if (box.checked && box.dataset.layer !== 'paises') state.focusLayer = box.dataset.layer
      if (box.checked && box.dataset.layer !== 'paises') refresh(box.dataset.layer)
      else render()
    }
  })

  let followTimer = null
  function followView() {
    clearTimeout(followTimer)
    followTimer = setTimeout(() => {
      if (!world) return
      const pov = world.pointOfView()
      if (state.layers.webcams && pov.altitude <= 1.8 && (!state.webcamsCenter || distKm(state.webcamsCenter, pov) > 200)) refresh('webcams')
      if (!state.layers.avioes) return
      const c = state.planesCenter
      // Só de perto (de longe, o raio de ~460 km não faz sentido) e se mudou bastante de lugar.
      if (pov.altitude > 1.6 || (c && distKm(c, pov) < 250)) return
      state.planesCenter = { lat: pov.lat, lng: pov.lng, where: 'da região na tela' }
      refresh('avioes')
    }, 700)
  }

  function distKm(a, b) {
    const r = Math.PI / 180
    const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2
    return 12742 * Math.asin(Math.sqrt(h))
  }

  // Procurar aviões no centro do que está na tela.
  $('planes-here').onclick = () => {
    const pov = world?.pointOfView()
    if (!pov) return
    state.planesCenter = { lat: pov.lat, lng: pov.lng, where: 'do centro da tela' }
    setLayer('avioes', true)
    state.focusLayer = 'avioes'
    state.planesInfo = null
    render()
    refresh('avioes')
  }

  function setLayer(layer, on) {
    state.layers[layer] = on
    const box = document.querySelector(`[data-layer="${layer}"]`)
    if (box) box.checked = on
  }

  // -------------------------------------------------------------------------
  // Ligação com o resto da página
  // -------------------------------------------------------------------------

  window.KairosGlobe = {
    async activate() {
      active = true
      if (!world && !loading) {
        loading = init().catch((e) => {
          $('globe-msg').textContent = `Não consegui carregar o globo 3D (${e.message}). As listas ao lado continuam funcionando.`
        })
      }
      await loading
      resize()
      refreshActive()
      startTimers()
    },
    deactivate() {
      active = false
      stopTimers()
    },
    /** Pedido vindo do Kairos (ferramenta globo). */
    async handle(event) {
      if (event.radio) {
        setLayer('radios', true)
        state.focusLayer = 'radios'
        await refresh('radios')
      }
      if (event.layer) {
        setLayer(event.layer, true)
        state.focusLayer = event.layer
      }
      if (event.center) state.planesCenter = event.center
      if (event.marker) state.marker = event.marker
      await loading
      if (event.layer) await refresh(event.layer)
      if (event.select) select(event.select, false)
      if (event.country) {
        setLayer('paises', true)
        await countriesReady
        render()
        selectCountry(event.country, false)
      }
      if (event.focus && world) {
        world.controls().autoRotate = false
        world.pointOfView(event.focus, 1500)
        afterFly(1500)
      }
    }
  }
})()

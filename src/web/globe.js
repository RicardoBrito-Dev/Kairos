// Aba Globo: globo 3D (biblioteca globe.gl, carregada da internet na primeira vez que a aba abre)
// com camadas ao vivo que vêm do servidor do Kairos: terremotos, ISS, eventos da NASA e aviões.

;(() => {
  const $ = (id) => document.getElementById(id)
  const api = (path) => window.KairosApi(path).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`erro ${r.status}`))))

  const GLOBE_LIB = 'https://cdn.jsdelivr.net/npm/globe.gl@2/dist/globe.gl.min.js'
  const IMG = 'https://cdn.jsdelivr.net/npm/three-globe@2/example/img/'

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  const when = (t) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

  const state = {
    layers: { terremotos: true, iss: true, eventos_nasa: false, avioes: false },
    quakes: [],
    iss: null,
    events: [],
    planes: [],
    planesCenter: null,
    planesInfo: null,
    marker: null,
    selected: null,
    /** Última camada ligada: é ela que aparece na lista da direita. */
    focusLayer: 'terremotos'
  }

  let world = null
  let loading = null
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
    world.pointOfView({ lat: -15, lng: -50, altitude: 2.4 })
    resize()
    window.addEventListener('resize', resize)
    $('globe-msg').textContent = ''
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
      if (layer === 'avioes') {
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
    if (state.layers.avioes)
      for (const p of state.planes)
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
    if (state.layers.iss && state.iss) list.push({ key: 'iss', kind: 'iss', lat: state.iss.lat, lng: state.iss.lng, alt: 0.06, tip: `Estação Espacial · ${state.iss.altitudeKm} km` })
    if (state.marker) list.push({ key: 'place', kind: 'place', ...state.marker, alt: 0.01 })
    return list
  }

  function renderPlanesHint() {
    const hint = $('planes-hint')
    const info = state.planesInfo
    if (!state.layers.avioes || !info) {
      hint.textContent = 'Aviões até ~450 km da sua cidade (KAIROS_CITY). Gire o globo e pare sobre outra região para ver os aviões de lá.'
      return
    }
    hint.textContent = info.list.length
      ? `${info.list.length} aviões num raio de ${info.radiusKm} km ${info.where} (rede ${info.source}).`
      : `Nada num raio de ${info.radiusKm} km ${info.where}. ${info.problems.join(' · ')}`
  }

  function render() {
    renderPlanesHint()
    // Contadores e lista lateral funcionam mesmo sem o globo (sem internet).
    setCount('terremotos', state.quakes.length)
    setCount('eventos_nasa', state.events.length)
    setCount('avioes', state.planes.length)
    setCount('iss', state.iss ? `${state.iss.altitudeKm} km` : '')
    renderList()
    if (state.selected) renderDetail(state.selected)
    if (!world) return

    world.ringsData(state.layers.terremotos ? state.quakes.filter((q) => q.mag >= 4.5) : [])
    world.pathsData(state.layers.iss && state.iss?.path?.length ? [{ points: state.iss.path }] : [])
    const list = markers()
    // Esquece os desenhos que saíram (avião que sumiu, camada desligada).
    const keep = new Set(list.map((d) => d.key))
    for (const key of elements.keys()) if (!keep.has(key)) elements.delete(key)
    world.htmlElementsData(list)
  }

  function setCount(layer, value) {
    const el = document.querySelector(`[data-count="${layer}"]`)
    if (el) el.textContent = value === 0 ? '' : value
  }

  /** A lista da direita mostra a última camada ligada (ou a primeira que estiver ligada). */
  function renderList() {
    const list = $('info-list')
    list.innerHTML = ''
    const order = ['avioes', 'eventos_nasa', 'terremotos']
    const shown = state.layers[state.focusLayer] && state.focusLayer !== 'iss' ? state.focusLayer : order.find((l) => state.layers[l])
    const add = (key, badge, title, sub) => {
      const li = document.createElement('li')
      li.innerHTML = `<b>${esc(badge)}</b><div><span>${esc(title)}</span><small>${esc(sub)}</small></div>`
      li.onclick = () => select(key, true)
      list.append(li)
    }
    if (shown === 'avioes') {
      $('info-title').textContent = 'Aviões mais perto'
      for (const p of state.planes.slice(0, 30)) add(`plane:${p.id}`, p.distanceKm != null ? `${p.distanceKm}km` : '✈', p.callsign, `${p.altitudeM ? `${p.altitudeM.toLocaleString('pt-BR')} m` : 'no chão'}${p.type ? ` · ${p.type}` : ''}`)
      if (!state.planes.length) list.innerHTML = `<li><span>${state.planesInfo ? 'Nenhum avião encontrado. Gire o globo até outra região e clique em "Procurar aqui".' : 'Procurando aviões…'}</span></li>`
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
    if (key === 'iss') return state.iss && { kind: 'iss', lat: state.iss.lat, lng: state.iss.lng, data: state.iss }
    const [kind, id] = key.split(':')
    const source = kind === 'quake' ? state.quakes : kind === 'eonet' ? state.events : kind === 'plane' ? state.planes : []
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
    else if (item.kind === 'plane')
      box.innerHTML = `<strong>${esc(d.callsign)}</strong><p>${d.type ? esc(d.type) + ' · ' : ''}${d.altitudeM ? `${d.altitudeM.toLocaleString('pt-BR')} m` : 'no chão'}${d.speedKmh ? ` · ${d.speedKmh} km/h` : ''}${d.heading != null ? ` · rumo ${d.heading}°` : ''}</p>${d.distanceKm != null ? `<p>${d.distanceKm} km de distância</p>` : ''}`
  }

  function select(key, fly) {
    const before = state.selected
    state.selected = key
    elements.get(before)?.firstChild?.classList.remove('selected')
    elements.get(key)?.firstChild?.classList.add('selected')
    renderDetail(key)
    const item = find(key)
    if (fly && item && world) {
      world.controls().autoRotate = false
      world.pointOfView({ lat: item.lat, lng: item.lng, altitude: item.kind === 'plane' ? 0.3 : 1.6 }, 1200)
    }
  }

  // -------------------------------------------------------------------------
  // Camadas (clique)
  // -------------------------------------------------------------------------

  document.querySelectorAll('[data-layer]').forEach((box) => {
    box.onchange = () => {
      state.layers[box.dataset.layer] = box.checked
      if (box.checked) state.focusLayer = box.dataset.layer
      if (box.checked) refresh(box.dataset.layer)
      else render()
    }
  })

  let followTimer = null
  function followView() {
    clearTimeout(followTimer)
    followTimer = setTimeout(() => {
      if (!state.layers.avioes || !world) return
      const pov = world.pointOfView()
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
      if (event.layer) {
        setLayer(event.layer, true)
        state.focusLayer = event.layer
      }
      if (event.center) state.planesCenter = event.center
      if (event.marker) state.marker = event.marker
      await loading
      if (event.layer) await refresh(event.layer)
      if (event.select) select(event.select, false)
      if (event.focus && world) {
        world.controls().autoRotate = false
        world.pointOfView(event.focus, 1500)
      }
    }
  }
})()

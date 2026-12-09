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
    layers: { paises: true, terremotos: true, iss: true, eventos_nasa: false, avioes: false, webcams: false, radios: false, satelites: false, furacoes: false, foguetes: false, cabos: false, noite: false, queimadas: false, raios: false, nuvens: false, vento: false, infra: false, militares: false },
    /** Satélites: grupo escolhido e órbitas ([nome, NORAD, época, …], ver orbit.js). */
    satGroup: 'visual',
    sats: [],
    satsLabel: '',
    satsError: '',
    /** Posição atual de cada satélite (recalculada a cada 2 s). */
    satPos: new Map(),
    storms: [],
    stormsError: '',
    launches: { past: [], next: [] },
    launchesError: '',
    cables: [],
    cablesError: '',
    cableInfo: {},
    home: null,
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
    /** Queimadas: { at, count, cells: [lat, lng, focos, potência MW, minuto] } */
    fires: null,
    firesError: '',
    /** Raios dos últimos 15 min: [lat, lng, nível 1–4] */
    lightning: [],
    lightningAt: 0,
    lightningError: '',
    /** Nuvens: textura branca com transparência (canvas) e quando a NOAA mandou. */
    clouds: null,
    cloudsAt: 0,
    cloudsError: '',
    /** Vento (GFS): grade e as linhas de corrente já calculadas. */
    wind: null,
    windLines: [],
    windError: '',
    /** Data centers e barragens: { k, x (lon), y (lat), n nome, o operador, … } */
    infra: [],
    infraError: '',
    /** Áreas militares: { classes, records: [id, nome, lon, lat, oeste, sul, leste, norte, tipo, área] } */
    mil: null,
    milError: '',
    /** Rota de A até B. */
    route: null,
    routeError: '',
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

  /** O planeta holográfico (three.js, o visual do horizonte); se não der (navegador sem WebGL2), o globo antigo. */
  async function createWorld(el) {
    try {
      const mod = await import('./planeta.js')
      return mod.createPlanet(el)
    } catch (e) {
      console.warn('planeta holográfico indisponível, usando o globo antigo:', e.message)
    }
    await loadLib()
    // Versões novas usam "new Globe(el)"; as antigas, "Globe()(el)".
    try {
      return new window.Globe(el)
    } catch {
      return window.Globe()(el)
    }
  }

  async function init() {
    const el = $('globe')
    world = await createWorld(el)
    world
      .globeImageUrl(IMG + 'earth-night.jpg')
      .bumpImageUrl(IMG + 'earth-topology.png')
      .backgroundImageUrl(IMG + 'night-sky.png')
      .atmosphereColor('#38e1ff')
      .atmosphereAltitude(0.18)
      // Países: contorno, território aceso ao passar o mouse, clique abre a ficha.
      // Além dos países: o lado da noite e o cone dos furacões (f.kind).
      .polygonCapColor((f) =>
        f.kind === 'night'
          ? 'rgba(2,6,18,0.55)'
          : f.kind === 'cone'
          ? 'rgba(111,168,255,0.16)'
          : f === state.hoverCountry || state.selected === `country:${f.code}`
          ? state.tilesOn
            ? 'rgba(56,225,255,0.07)'
            : 'rgba(56,225,255,0.22)'
          : state.tilesOn
          ? 'rgba(0,0,0,0)'
          : 'rgba(56,225,255,0.025)'
      )
      .polygonSideColor((f) => (f.kind ? 'rgba(0,0,0,0)' : 'rgba(56,225,255,0.06)'))
      .polygonStrokeColor((f) =>
        f.kind === 'night' ? 'rgba(255,211,110,0.25)' : f.kind === 'cone' ? 'rgba(111,168,255,0.7)' : state.selected === `country:${f.code}` ? 'rgba(160,240,255,0.95)' : 'rgba(110,210,255,0.4)'
      )
      .polygonAltitude((f) => (f.kind === 'night' ? 0.002 : f.kind === 'cone' ? 0.007 : f === state.hoverCountry || state.selected === `country:${f.code}` ? 0.012 : 0.005))
      .polygonLabel((f) => (f.kind === 'night' ? '' : `<div class="globe-tip">${esc(f.name)}</div>`))
      .onPolygonHover((f) => {
        state.hoverCountry = f && !f.kind ? f : null
        restylePolygons()
        $('globe').style.cursor = f && f.kind !== 'night' ? 'pointer' : ''
      })
      .onPolygonClick((f) => (f.kind === 'cone' ? select(`storm:${f.stormId}`, true) : !f.kind && f.code && selectCountry(f.code, true)))
      .polygonsTransitionDuration(150)
      // Aviões do mundo todo como pontinhos (milhares: tudo num desenho só, para ficar leve).
      .pointLat('lat')
      .pointLng('lng')
      .pointAltitude((d) => d.alt ?? 0.004)
      .pointRadius((d) => d.r ?? 0.055)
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
      // Linhas: rota da ISS, órbita do satélite escolhido, rota dos furacões e cabos submarinos.
      .pathPoints('points')
      .pathPointLat('lat')
      .pathPointLng('lng')
      .pathPointAlt((p) => p.alt ?? 0.06)
      .pathColor((d) => d.color)
      .pathStroke((d) => d.stroke ?? null)
      .pathDashLength((d) => d.dash ?? 1)
      .pathDashGap((d) => d.gap ?? 0)
      .pathDashAnimateTime((d) => d.animate ?? 0)
      .pathTransitionDuration(0)
      .pathLabel((d) => (d.tip ? `<div class="globe-tip">${esc(d.tip)}</div>` : ''))
      .onPathClick((d) => d.key && select(d.key, false))
      // Tudo o que aparece no globo é um elemento HTML (desenho de avião, ícones, círculos).
      .htmlLat('lat')
      .htmlLng('lng')
      .htmlAltitude((d) => d.alt)
      .htmlElement((d) => markerFor(d))
      .htmlTransitionDuration(0)
    // Esconde o que está atrás do globo (nas versões que suportam).
    if (typeof world.htmlElementVisibilityModifier === 'function')
      world.htmlElementVisibilityModifier((el, visible) => (el.style.opacity = visible ? '' : '0'))
    // Deixa chegar bem perto (nível de bairro) quando o mapa em blocos está ligado.
    if (world.controls().minDistance) world.controls().minDistance = 100.2
    world.controls().zoomSpeed = 1.4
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

  // -------------------------------------------------------------------------
  // Estilo do mapa: a imagem única do globo fica borrada de perto; os mapas em blocos
  // (como o Google Maps) carregam mais detalhe conforme aproxima, até o nível das ruas.
  // -------------------------------------------------------------------------

  const TILES = {
    satelite: { url: (x, y, l) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${l}/${y}/${x}`, max: 19, credit: 'Imagens de satélite: Esri, Maxar, Earthstar Geographics' },
    escuro: { url: (x, y, l) => `https://services.arcgisonline.com/arcgis/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${l}/${y}/${x}`, max: 16, credit: 'Mapa: Esri, HERE, Garmin, © OpenStreetMap' },
    ruas: { url: (x, y, l) => `https://tile.openstreetmap.org/${l}/${x}/${y}.png`, max: 19, credit: '© colaboradores do OpenStreetMap' }
  }
  try {
    state.mapStyle = localStorage.getItem('kairos.globeStyle') || 'auto'
  } catch {
    state.mapStyle = 'auto'
  }
  $('globe-style').value = state.mapStyle
  $('globe-style').onchange = (e) => {
    state.mapStyle = e.target.value
    try {
      localStorage.setItem('kairos.globeStyle', state.mapStyle)
    } catch {
      /* sem armazenamento: vale só agora */
    }
    applyStyle()
  }

  let currentStyle = ''
  let lastStyleKey = ''
  let holoClouds = null
  function applyStyle() {
    if (!world) return
    const alt = world.pointOfView().altitude
    if (world.isHolo) {
      // Holograma sempre; no Automático, bem de perto entra o mapa escuro (ruas e nomes).
      let style = state.mapStyle
      if (style === 'auto') style = alt < (currentStyle === 'escuro' ? 0.2 : 0.15) ? 'escuro' : 'holo'
      const tiles = TILES[style]
      const key = `holo|${style}|${state.layers.noite}|${state.layers.nuvens && state.cloudsAt}`
      if (key === lastStyleKey) return
      lastStyleKey = key
      currentStyle = style
      state.tilesOn = Boolean(tiles)
      world.globeTileEngineMaxZoom(tiles?.max ?? 18)
      world.globeTileEngineUrl(tiles ? tiles.url : null)
      world.nightLayer(state.layers.noite)
      const clouds = state.layers.nuvens ? state.clouds : null
      if (clouds !== holoClouds) {
        holoClouds = clouds
        world.cloudsLayer(clouds)
      }
      $('globe-credit').textContent = tiles ? tiles.credit : ''
      restylePolygons()
      return
    }
    // Automático: de longe as luzes da noite; de perto o mapa escuro (nítido e no tema do Kairos).
    let style = state.mapStyle
    if (style === 'auto') style = alt < (currentStyle === 'escuro' ? 1.5 : 1.3) ? 'escuro' : 'noite'
    const tiles = TILES[style]
    const canTile = typeof world.globeTileEngineUrl === 'function'
    const key = `${style}|${state.layers.noite}|${state.layers.nuvens && state.cloudsAt}`
    if (key === lastStyleKey) return
    lastStyleKey = key
    currentStyle = style
    state.tilesOn = Boolean(tiles && canTile)
    restylePolygons()
    if (tiles && canTile) {
      world.globeTileEngineMaxZoom?.(tiles.max)
      world.globeTileEngineUrl(tiles.url)
      $('globe-credit').textContent = tiles.credit
    } else {
      if (canTile) world.globeTileEngineUrl(null)
      // Com dia e noite, a foto de dia (a sombra mostra onde é noite); sem, as luzes das cidades.
      const texture = IMG + (state.layers.noite || style === 'satelite' ? 'earth-blue-marble.jpg' : 'earth-night.jpg')
      if (state.layers.nuvens && state.clouds) withClouds(texture).then((url) => lastStyleKey === key && world.globeImageUrl(url))
      else if (world.globeImageUrl() !== texture) world.globeImageUrl(texture)
      $('globe-credit').textContent = tiles && !canTile ? 'Mapa em blocos indisponível nesta versão do globo.' : ''
    }
  }

  // -------------------------------------------------------------------------
  // De perto: divisas e nomes de estados, cidades e (no Brasil) municípios
  // -------------------------------------------------------------------------

  const admin = { states: null, cities: null, muni: {}, loading: {} }
  const altNow = () => world?.pointOfView().altitude ?? 2.5
  const viewKm = (alt) => Math.max(500, Math.min(4500, alt * 4200))

  async function ensureAdmin(kind, key = kind, url = `/api/geo/${kind}`) {
    if (admin.loading[key]) return
    admin.loading[key] = true
    try {
      const data = await api(url)
      if (kind === 'municipios') admin.muni[key] = data
      else admin[kind === 'estados' ? 'states' : 'cities'] = data
      scheduleAdmin()
    } catch (e) {
      console.warn('divisas', key, e.message)
    }
  }

  /** Ponto dentro do polígono (anel [lat, lng]). */
  function inside(lat, lng, ring) {
    let hit = false
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [yi, xi] = ring[i]
      const [yj, xj] = ring[j]
      if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) hit = !hit
    }
    return hit
  }

  /** O estado do Brasil no centro da tela (para baixar os municípios dele). */
  function ufAtCenter(c) {
    for (const st of admin.states ?? []) {
      if (!st.c.startsWith('BR-')) continue
      if (st.r.some((ring) => inside(c.lat, c.lng, ring))) return st.c.slice(3)
    }
    return ''
  }

  // Oceanos, mares, serras e regiões (nomes) e rios e lagos (linhas), como no planeta do horizonte:
  // do globo inteiro só os continentes e oceanos; mares e regiões entram ao aproximar; rios bem de perto.
  const nature = { labels: null, rivers: null, loading: false }
  /** Altura da câmera (raios da Terra) equivalente a um nível de zoom de mapa. */
  const zoomAlt = (z) => 20 / 2 ** z
  const LATER = { river: 3.5, lake: 3.5, sea: 1.7, strait: 1.7, range: 1.8, desert: 1.8, region: 2.3, island: 2, ocean: 0, continent: 0 }
  function ensureNature() {
    if (nature.loading) return
    nature.loading = true
    api('/api/geo/natural').then((d) => ((nature.labels = d), scheduleAdmin())).catch(() => {})
    api('/api/geo/rios').then((d) => ((nature.rivers = d), scheduleAdmin())).catch(() => {})
  }
  function natureLayers(alt, c) {
    const out = { paths: [], labels: [] }
    if (!state.layers.paises) return out
    ensureNature()
    const maxKm = Math.max(800, viewKm(alt) * 1.6)
    const found = []
    for (const [name, kind, minL, maxL, lat, lng, size] of nature.labels ?? []) {
      // Continentes só bem de longe (de perto os países e estados têm a vez); oceanos sempre; o resto
      // entre a altura em que entra (minL) e a em que sai (maxL), como no horizonte.
      const later = LATER[kind] ?? 0
      if (kind === 'continent' ? alt < 1.4 : kind === 'ocean' ? alt < 0.08 : alt > zoomAlt(minL + later) || alt < zoomAlt(maxL + later)) continue
      if (kind !== 'ocean' && kind !== 'continent' && distKm(c, { lat, lng }) > maxKm) continue
      found.push({ key: `nat:${name}:${lat}`, kind: 'natural', sub: kind, lat, lng, alt: 0.004, name, size: size ?? 0 })
    }
    // Os maiores primeiro, sem amontoar.
    out.labels.push(...found.sort((a, b) => (b.sub === 'ocean') - (a.sub === 'ocean') || b.size - a.size).slice(0, 45))
    if (nature.rivers && alt < zoomAlt(2 + 3.5)) {
      for (const t of nature.rivers.t) {
        if (alt > zoomAlt(t.z + 3.5)) continue
        t.lines.forEach((l, li) => {
          // Só os perto do que está na tela.
          if (distKm(c, { lat: l[1], lng: l[0] }) > maxKm * 1.3 && distKm(c, { lat: l[l.length - 1], lng: l[l.length - 2] }) > maxKm * 1.3) return
          const pts = []
          for (let i = 0; i + 1 < l.length; i += 2) pts.push({ lat: l[i + 1], lng: l[i], alt: 0.0013 })
          const f = nature.rivers.f[t.ids[li]]
          out.paths.push({ points: pts, color: f?.[1] === 'lake' ? 'rgba(61,156,255,0.75)' : `rgba(61,156,255,${Math.max(0.35, 0.9 - t.z * 0.08)})`, tip: f?.[0] ?? '' })
        })
      }
    }
    return out
  }

  /** Divisas (linhas) e nomes que aparecem de perto. */
  function adminLayers() {
    const alt = altNow()
    const nat = natureLayers(alt, world?.pointOfView() ?? { lat: 0, lng: 0 })
    const out = { paths: [...nat.paths], labels: [...nat.labels] }
    if (!state.layers.paises || alt > 1.6) return out
    const c = viewCenter()
    const R = viewKm(alt)
    if (!admin.states) ensureAdmin('estados')
    if (!admin.cities && alt < 1.1) ensureAdmin('cidades_mundo')
    for (const st of admin.states ?? []) {
      const near = distKm(c, { lat: st.p[0], lng: st.p[1] }) < R * 1.3
      if (!near) continue
      for (const ring of st.r) out.paths.push({ points: ring.map(([lat, lng]) => ({ lat, lng, alt: 0.0012 })), color: 'rgba(150,215,255,0.42)', tip: st.n })
      if (alt < 1.2) out.labels.push({ key: `adm:${st.c || st.n}`, kind: 'admin', lat: st.p[0], lng: st.p[1], alt: 0.002, name: st.n })
    }
    // Municípios (Brasil): de bem perto, os do estado no centro da tela.
    if (alt < 0.45) {
      const uf = ufAtCenter(c)
      if (uf && !admin.muni[uf]) ensureAdmin('municipios', uf, `/api/geo/municipios?uf=${uf}`)
      const muni = admin.muni[uf] ?? []
      const near = muni.map((m) => [distKm(c, { lat: m.p[0], lng: m.p[1] }), m]).filter(([d]) => d < R).sort((a, b) => a[0] - b[0])
      for (const [, m] of near.slice(0, 220)) for (const ring of m.r) out.paths.push({ points: ring.map(([lat, lng]) => ({ lat, lng, alt: 0.0011 })), color: 'rgba(150,215,255,0.2)', tip: m.n })
      if (alt < 0.3) for (const [, m] of near.slice(0, 90)) out.labels.push({ key: `mun:${m.c}`, kind: 'muni', lat: m.p[0], lng: m.p[1], alt: 0.0015, name: m.n })
    }
    // Cidades: quanto mais perto, mais cidades menores aparecem.
    if (alt < 1.1 && admin.cities) {
      const maxRank = alt < 0.2 ? 10 : alt < 0.35 ? 8 : alt < 0.6 ? 6 : alt < 0.85 ? 4 : 3
      let n = 0
      const shown = new Set(out.labels.filter((l) => l.kind === 'muni').map((l) => l.name.toLowerCase()))
      for (const [name, lat, lng, rank] of admin.cities) {
        if (rank > maxRank || Math.abs(lat - c.lat) > R / 100) continue
        if (distKm(c, { lat, lng }) > R) continue
        if (shown.has(name.toLowerCase())) continue
        out.labels.push({ key: `city:${name}:${lat}`, kind: 'city', lat, lng, alt: 0.002, name, rank })
        if (++n >= 140) break
      }
    }
    return out
  }

  let adminTimer = null
  function scheduleAdmin() {
    clearTimeout(adminTimer)
    adminTimer = setTimeout(() => {
      if (!world) return
      world.pathsData(paths())
      world.htmlElementsData(currentMarkers())
    }, 120)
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
      if (state.mapStyle === 'auto') applyStyle()
      scheduleAdmin()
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
      if (layer === 'satelites') {
        if (state.satsGroupLoaded !== state.satGroup) {
          try {
            const r = await api(`/api/geo/satelites?grupo=${state.satGroup}`)
            state.sats = r.list
            state.satsLabel = r.label
            state.satsGroupLoaded = r.group
            state.satsError = ''
          } catch (e) {
            state.sats = []
            state.satsError = e.message
          }
          dotsKey = ''
        }
        state.home ??= await api('/api/geo/cidade').catch(() => null)
        moveSats()
      }
      if (layer === 'furacoes')
        try {
          state.storms = await api('/api/geo/furacoes')
          state.stormsError = ''
        } catch (e) {
          state.stormsError = e.message
        }
      if (layer === 'foguetes')
        try {
          state.launches = await api('/api/geo/foguetes')
          state.launchesError = ''
        } catch (e) {
          state.launchesError = e.message
        }
      if (layer === 'cabos' && !state.cables.length)
        try {
          state.cables = await api('/api/geo/cabos')
          state.cablesError = ''
        } catch (e) {
          state.cablesError = e.message
        }
      if (layer === 'queimadas')
        try {
          state.fires = await api('/api/geo/queimadas')
          state.firesError = ''
          dotsKey = ''
        } catch (e) {
          state.firesError = e.message
        }
      if (layer === 'raios')
        try {
          state.lightning = lightningCells(await imagePixels('/api/geo/raios.png'))
          state.lightningAt = Date.now()
          state.lightningError = ''
          dotsKey = ''
        } catch (e) {
          state.lightningError = e.message
        }
      if (layer === 'nuvens')
        try {
          const px = await imagePixels('/api/geo/nuvens.png')
          state.clouds = cloudsTexture(px)
          state.cloudsAt = px.at
          state.cloudsError = ''
        } catch (e) {
          state.cloudsError = e.message
        }
      if (layer === 'infra' && !state.infra.length)
        try {
          state.infra = await api('/api/geo/infra')
          state.infraError = ''
          dotsKey = ''
        } catch (e) {
          state.infraError = e.message
        }
      if (layer === 'militares' && !state.mil)
        try {
          state.mil = await api('/api/geo/militares')
          state.milError = ''
          dotsKey = ''
        } catch (e) {
          state.milError = e.message
        }
      if (layer === 'vento')
        try {
          const w = await api('/api/geo/vento')
          if (w.at !== state.wind?.at) state.windLines = streamlines(w)
          state.wind = w
          state.windError = ''
        } catch (e) {
          state.windError = e.message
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
  const RATES = { terremotos: 120_000, iss: 5_000, eventos_nasa: 900_000, avioes: 15_000, furacoes: 1_800_000, foguetes: 3_600_000, queimadas: 1_800_000, raios: 300_000, nuvens: 3_600_000, vento: 10_800_000 }

  // -------------------------------------------------------------------------
  // Queimadas, raios, nuvens, vento e rotas (dados prontos no servidor; as imagens da NOAA
  // viram pontos e textura aqui mesmo)
  // -------------------------------------------------------------------------

  const hm = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  const fireColor = (mw) => (mw >= 50 ? '#ff3b2f' : mw >= 10 ? '#ff8a2a' : '#ffcf5a')
  const BOLT_COLORS = ['', '#fff7b0', '#ffd400', '#ff7a00', '#ff2fd0']
  const INFRA_STYLE = { dc: { label: 'Data center', color: '#b18cff', icon: '🖥' }, dam: { label: 'Barragem', color: '#36e0b0', icon: '🌊' } }
  const MIL_STYLE = {
    base: { label: 'Base militar', color: '#ff6b6b' },
    airfield: { label: 'Aeródromo militar', color: '#7ec8ff' },
    barracks: { label: 'Quartel', color: '#ffb547' },
    range: { label: 'Campo de tiro', color: '#ff9fd0' },
    training_area: { label: 'Área de treinamento', color: '#b6e36b' },
    naval_base: { label: 'Base naval', color: '#4fd8ff' },
    military_land: { label: 'Área militar', color: '#c9a27a' }
  }
  const PLANT_SOURCE = { hydro: 'Hidrelétrica', water: 'Hidrelétrica', coal: 'Carvão', gas: 'Gás', nuclear: 'Nuclear', solar: 'Solar', wind: 'Eólica', oil: 'Óleo', biomass: 'Biomassa', tidal: 'Maré' }

  /** Baixa uma imagem do servidor do Kairos e devolve os pixels (RGBA) e quando a NOAA mandou. */
  async function imagePixels(path) {
    const r = await window.KairosApi(path)
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `erro ${r.status}`)
    const at = Number(r.headers.get('X-Kairos-At')) || Date.now()
    const bmp = await createImageBitmap(await r.blob())
    const c = document.createElement('canvas')
    c.width = bmp.width
    c.height = bmp.height
    const ctx = c.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(bmp, 0, 0)
    return { w: c.width, h: c.height, data: ctx.getImageData(0, 0, c.width, c.height).data, at }
  }

  /** Legenda da NOAA (cor → nível 1 a 4): cada pixel colorido é uma área de ~8 km com raios. */
  const BOLT_LEGEND = [[255, 255, 204, 1], [255, 236, 120, 1], [255, 255, 0, 2], [255, 214, 0, 2], [255, 164, 0, 2], [255, 120, 0, 3], [255, 69, 0, 3], [255, 0, 0, 4], [188, 0, 37, 4], [204, 0, 102, 4], [255, 0, 255, 4]]
  function lightningCells({ w, h, data }) {
    const cells = []
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4
        if (data[i + 3] < 40) continue
        let best = 0
        let bestD = Infinity
        for (let k = 0; k < BOLT_LEGEND.length; k++) {
          const [lr, lg, lb] = BOLT_LEGEND[k]
          const dd = (data[i] - lr) ** 2 + (data[i + 1] - lg) ** 2 + (data[i + 2] - lb) ** 2
          if (dd < bestD) {
            bestD = dd
            best = k
          }
        }
        if (bestD > 3000) continue
        cells.push([Math.round((90 - ((y + 0.5) * 180) / h) * 100) / 100, Math.round((-180 + ((x + 0.5) * 360) / w) * 100) / 100, BOLT_LEGEND[best][3]])
      }
    return cells
  }

  /**
   * Infravermelho → nuvem branca com transparência. Quanto mais frio o topo, mais claro na imagem:
   * chão e mar ficam transparentes, nuvem alta fica branca. Sem os blocos "sem dado" (branco puro)
   * e esmaecendo perto dos polos (fora da cobertura dos satélites).
   */
  function cloudsTexture({ w, h, data }) {
    const empty = new Uint8Array(w * h)
    for (let i = 0; i < w * h; i++) if (data[i * 4] >= 248 && data[i * 4 + 3] >= 128) empty[i] = 1
    const near = new Uint8Array(w * h)
    const M = 4
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (!empty[y * w + x]) continue
        for (let dy = -M; dy <= M; dy++) {
          const yy = y + dy
          if (yy < 0 || yy >= h) continue
          for (let dx = -M; dx <= M; dx++) near[yy * w + ((x + dx + w) % w)] = 1
        }
      }
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const ctx = c.getContext('2d')
    const out = ctx.createImageData(w, h)
    for (let i = 0; i < w * h; i++) {
      const o = i * 4
      const lat = Math.abs(90 - ((Math.floor(i / w) + 0.5) * 180) / h)
      const fade = Math.min(1, Math.max(0, (68 - lat) / 10))
      const lo = 118 + 34 * Math.min(1, Math.max(0, (lat - 35) / 25))
      const t = Math.min(1, Math.max(0, (data[o] - lo) / (208 - lo)))
      out.data[o] = out.data[o + 1] = out.data[o + 2] = 255
      out.data[o + 3] = data[o + 3] < 128 || near[i] ? 0 : Math.round(t * t * (3 - 2 * t) * 255 * fade)
    }
    ctx.putImageData(out, 0, 0)
    return c
  }

  const cloudTextures = new Map()
  /** A foto do globo com as nuvens por cima (fica guardada até a próxima imagem da NOAA). */
  function withClouds(base) {
    const key = `${base}|${state.cloudsAt}`
    if (!cloudTextures.has(key))
      cloudTextures.set(
        key,
        new Promise((resolve) => {
          const img = new Image()
          img.crossOrigin = 'anonymous'
          img.onload = () => {
            const c = document.createElement('canvas')
            c.width = 4096
            c.height = 2048
            const ctx = c.getContext('2d')
            ctx.drawImage(img, 0, 0, c.width, c.height)
            // De noite (luzes das cidades) a nuvem fica mais discreta.
            ctx.globalAlpha = base.includes('night') ? 0.55 : 0.9
            ctx.drawImage(state.clouds, 0, 0, c.width, c.height)
            resolve(c.toDataURL('image/jpeg', 0.88))
          }
          img.onerror = () => resolve(base)
          img.src = base
        })
      )
    return cloudTextures.get(key)
  }

  /** Vento num ponto (bilinear): km/h e de onde vem (0 = norte). */
  function windAt(wd, lat, lng) {
    const x = ((lng % 360) + 360) % 360
    const y = Math.min(180, Math.max(0, 90 - lat))
    const x0 = Math.floor(x) % 360
    const y0 = Math.min(179, Math.floor(y))
    const fx = x - Math.floor(x)
    const fy = y - y0
    const at = (a, xx, yy) => a[yy * 360 + (xx % 360)] / 10
    const lerp = (a) => (at(a, x0, y0) * (1 - fx) + at(a, x0 + 1, y0) * fx) * (1 - fy) + (at(a, x0, y0 + 1) * (1 - fx) + at(a, x0 + 1, y0 + 1) * fx) * fy
    const u = lerp(wd.u)
    const v = lerp(wd.v)
    return { u, v, kmh: Math.hypot(u, v) * 3.6, from: ((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360 }
  }
  const compass = (deg) => ['norte', 'nordeste', 'leste', 'sudeste', 'sul', 'sudoeste', 'oeste', 'noroeste'][Math.round(deg / 45) % 8]
  const windColor = (kmh) => (kmh >= 50 ? '255,138,92' : kmh >= 30 ? '255,224,102' : kmh >= 15 ? '166,245,192' : '122,215,255')

  /**
   * Linhas de corrente: de pontos espalhados pelo mundo, segue o vento alguns passos. Cada linha
   * vira um traço que corre no sentido do vento (mais rápido onde venta mais).
   */
  function streamlines(wd) {
    const lines = []
    let seed = 7
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    for (let n = 0; n < 1400 && lines.length < 700; n++) {
      // Sorteio por área (mais pontos perto do equador, onde o globo é maior).
      let lat = Math.asin(rand() * 2 - 1) * (180 / Math.PI) * 0.92
      let lng = rand() * 360 - 180
      const start = windAt(wd, lat, lng)
      if (start.kmh < 6) continue
      const pts = [{ lat, lng, alt: 0.008 }]
      let sum = 0
      for (let k = 0; k < 18; k++) {
        const w = windAt(wd, lat, lng)
        const sp = Math.hypot(w.u, w.v)
        if (sp < 0.5) break
        sum += w.kmh
        // Passo de ~0,8° na direção do vento.
        lat += (w.v / sp) * 0.8
        lng += ((w.u / sp) * 0.8) / Math.max(0.2, Math.cos((lat * Math.PI) / 180))
        if (Math.abs(lat) > 85) break
        lng = ((lng + 540) % 360) - 180
        // Não deixa a linha "pular" a emenda de 180°.
        if (Math.abs(lng - pts[pts.length - 1].lng) > 90) break
        pts.push({ lat, lng, alt: 0.008 })
      }
      if (pts.length < 6) continue
      const kmh = sum / (pts.length - 1)
      const rgb = windColor(kmh)
      lines.push({ points: pts, color: [`rgba(${rgb},0)`, `rgba(${rgb},0.9)`], dash: 0.35, gap: 0.65, animate: Math.round(Math.max(1500, 9000 - kmh * 120)), tip: `${Math.round(kmh)} km/h` })
    }
    return lines
  }

  /** Rota de A até B pelas ruas (de carro). */
  async function showRoute(de, para) {
    $('route-status').textContent = 'Calculando a rota…'
    try {
      state.route = await api(`/api/geo/rota?de=${encodeURIComponent(de)}&para=${encodeURIComponent(para)}`)
      state.routeError = ''
      state.focusLayer = 'rota'
      $('route-status').textContent = ''
      $('route-clear').hidden = false
      flyToRoute()
    } catch (e) {
      state.route = null
      state.routeError = e.message
      $('route-status').textContent = `Não deu: ${e.message}`
    }
    render()
    if (state.route) select('route', false)
  }

  function flyToRoute() {
    if (!world || !state.route) return
    const { from, to, km } = state.route
    world.controls().autoRotate = false
    world.pointOfView({ lat: (from.lat + to.lat) / 2, lng: (from.lng + to.lng) / 2, altitude: Math.min(2.2, Math.max(0.08, (km / 6371) * 2.4)) }, 1500)
    afterFly(1500)
  }

  const durationText = (min) => (min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`)
  function routeHtml(r) {
    const gmaps = `https://www.google.com/maps/dir/?api=1&origin=${r.from.lat},${r.from.lng}&destination=${r.to.lat},${r.to.lng}&travelmode=driving`
    return `<strong>🚗 ${esc(r.from.name.split(',')[0])} → ${esc(r.to.name.split(',')[0])}</strong><p><b>${r.km.toLocaleString('pt-BR')} km</b> · cerca de <b>${durationText(r.min)}</b> de carro (sem trânsito)</p><p>De: ${esc(r.from.name)}</p><p>Até: ${esc(r.to.name)}</p><a href="${gmaps}" target="_blank" rel="noopener">Abrir no Google Maps (com trânsito)</a><p><small>Rota: OSRM (OpenStreetMap).</small></p>`
  }

  function renderRouteList(list) {
    $('info-title').textContent = 'Rota'
    list.innerHTML = `<li class="note"><span>${esc(state.route.from.name.split(',')[0])} → ${esc(state.route.to.name.split(',')[0])}: ${state.route.km.toLocaleString('pt-BR')} km, ${durationText(state.route.min)}</span></li>`
    list.firstChild.onclick = () => {
      flyToRoute()
      select('route', false)
    }
  }

  $('route-form').onsubmit = (e) => {
    e.preventDefault()
    const para = $('route-to').value.trim()
    if (para) showRoute($('route-from').value.trim(), para)
  }
  $('route-clear').onclick = () => {
    state.route = null
    $('route-clear').hidden = true
    $('route-status').textContent = ''
    if (state.selected === 'route') state.selected = null
    render()
  }

  // -------------------------------------------------------------------------
  // Satélites e dia/noite (conta feita aqui mesmo, em orbit.js)
  // -------------------------------------------------------------------------

  const ORBIT = window.KairosOrbit
  const bigGroup = () => state.sats.length > 600

  function moveSats() {
    state.satPos = new Map()
    if (!state.layers.satelites) return
    const now = Date.now()
    for (const s of state.sats) {
      try {
        const p = ORBIT.propagate(s, now)
        if (Number.isFinite(p.lat) && p.altKm > 80) state.satPos.set(String(s[1]), p)
      } catch {
        /* órbita estranha: pula */
      }
    }
  }

  // De 2 em 2 s os satélites andam (os grupos grandes, de 10 em 10 s, como pontinhos).
  let satTick = 0
  setInterval(() => {
    if (!active || !world || !state.layers.satelites || !state.sats.length) return
    satTick++
    if (bigGroup() && satTick % 5) return
    moveSats()
    if (bigGroup()) updateDots(true)
    world.htmlElementsData(currentMarkers())
    if (state.selected?.startsWith('sat:')) {
      world.pathsData(paths())
      if (satTick % 5 === 0) renderDetail(state.selected)
    }
  }, 2000)

  function nightFeature() {
    const { ring } = ORBIT.nightPolygon()
    return { kind: 'night', name: 'Noite', geometry: { type: 'Polygon', coordinates: [ring] } }
  }

  // A sombra da noite anda 1° a cada 4 minutos.
  setInterval(() => active && world && state.layers.noite && render(), 120_000)

  /** Contagem regressiva: "em 2 d 05 h", "em 03:12:09", "há 4 h". */
  function countdown(iso) {
    const ms = Date.parse(iso) - Date.now()
    const a = Math.abs(ms)
    const d = Math.floor(a / 86_400_000)
    const h = Math.floor((a % 86_400_000) / 3_600_000)
    const m = Math.floor((a % 3_600_000) / 60_000)
    const sec = Math.floor((a % 60_000) / 1000)
    const pad = (n) => String(n).padStart(2, '0')
    if (ms < 0) return d ? `há ${d} d` : h ? `há ${h} h` : `há ${m} min`
    return d ? `em ${d} d ${pad(h)} h` : `em ${pad(h)}:${pad(m)}:${pad(sec)}`
  }
  setInterval(() => {
    if (!active) return
    for (const el of document.querySelectorAll('[data-countdown]')) el.textContent = countdown(el.dataset.countdown)
  }, 1000)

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
    } else if (d.kind === 'country' || d.kind === 'admin' || d.kind === 'muni') {
      el.textContent = d.name
    } else if (d.kind === 'natural') {
      el.textContent = d.name
      el.dataset.sub = d.sub
    } else if (d.kind === 'city') {
      el.textContent = d.name
      el.classList.toggle('big', d.rank <= 3)
    } else if (d.kind === 'webcam') {
      el.textContent = '📷'
    } else if (d.kind === 'radio') {
      el.textContent = '📻'
      el.classList.toggle('playing', Boolean(d.playing))
    } else if (d.kind === 'sat') {
      el.classList.toggle('station', Boolean(d.station))
    } else if (d.kind === 'storm') {
      el.textContent = '🌀'
      el.style.setProperty('--color', d.color)
    } else if (d.kind === 'rocket') {
      el.textContent = '🚀'
      el.classList.toggle('past', Boolean(d.past))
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
    if (state.layers.satelites && !bigGroup())
      for (const s of state.sats) {
        const p = state.satPos.get(String(s[1]))
        if (!p) continue
        list.push({
          key: `sat:${s[1]}`,
          kind: 'sat',
          lat: p.lat,
          lng: p.lng,
          // Altura de verdade (proporcional ao raio da Terra), com teto para os geoestacionários e GPS não sumirem longe.
          alt: Math.min(p.altKm / 6371, 0.8),
          station: /ISS|TIANGONG|CSS|ZARYA/.test(s[0]),
          tip: `🛰 ${s[0]} · ${Math.round(p.altKm).toLocaleString('pt-BR')} km`
        })
      }
    if (state.layers.furacoes)
      for (const st of state.storms)
        list.push({ key: `storm:${st.id}`, kind: 'storm', lat: st.lat, lng: st.lng, alt: 0.01, color: STORM_COLORS[st.alert] ?? '#6fa8ff', tip: `🌀 ${st.name} · ${st.category} · ${st.windKmh} km/h` })
    if (state.layers.foguetes) {
      // Uma base com vários lançamentos vira um ícone só (o próximo de lá, ou o mais recente).
      const bySite = new Map()
      for (const l of [...state.launches.past].reverse()) bySite.set(siteKey(l), { l, past: true })
      for (const l of [...state.launches.next].reverse()) bySite.set(siteKey(l), { l, past: false })
      for (const { l, past } of bySite.values())
        list.push({ key: `launch:${l.id}`, kind: 'rocket', lat: l.lat, lng: l.lng, alt: 0.006, past, tip: `🚀 ${l.rocket} · ${l.mission || l.name} · ${past ? l.status : countdown(l.when)}` })
    }
    if (state.marker) list.push({ key: 'place', kind: 'place', ...state.marker, alt: 0.01 })
    if (/^(infra|mil):/.test(state.selected ?? '')) {
      const it = find(state.selected)
      if (it) list.push({ key: `sel:${state.selected}`, kind: 'place', lat: it.lat, lng: it.lng, name: it.kind === 'mil' ? it.data[1] : it.data.n || INFRA_STYLE[it.data.k].label, alt: 0.01 })
    }
    if (state.route) {
      list.push({ key: 'route:a', kind: 'place', lat: state.route.from.lat, lng: state.route.from.lng, name: `A · ${state.route.from.name.split(',')[0]}`, alt: 0.01 })
      list.push({ key: 'route:b', kind: 'place', lat: state.route.to.lat, lng: state.route.to.lng, name: `B · ${state.route.to.name.split(',')[0]}`, alt: 0.01 })
    }
    for (const l of state.adminLabels ?? []) list.push(l)
    return list
  }

  const STORM_COLORS = { Red: '#ff4d4d', Orange: '#ffa94d', Green: '#6fa8ff' }
  const siteKey = (l) => `${l.lat.toFixed(2)},${l.lng.toFixed(2)}`

  /** Linhas do globo: divisas, ISS, órbita do satélite escolhido, rota dos furacões e cabos. */
  function paths() {
    const adm = adminLayers()
    state.adminLabels = adm.labels
    const list = [...adm.paths]
    if (state.layers.iss && state.iss?.path?.length)
      list.push({ points: state.iss.path.map((p) => ({ ...p, alt: 0.06 })), color: ['rgba(255,255,255,0.05)', 'rgba(56,225,255,0.8)'], dash: 0.02, gap: 0.008, animate: 30000 })
    if (state.layers.cabos)
      for (const [id, name, color, lines] of state.cables)
        for (const line of lines)
          list.push({ key: `cable:${id}`, points: line.map(([lat, lng]) => ({ lat, lng, alt: 0.0015 })), color: state.selected === `cable:${id}` ? '#ffffff' : color, stroke: state.selected === `cable:${id}` ? 0.6 : null, tip: name })
    if (state.layers.furacoes)
      for (const st of state.storms) {
        const done = st.track.filter((t) => !t[2])
        const ahead = st.track.filter((t, i, all) => t[2] || (all[i + 1]?.[2] && !t[2]))
        const pts = (arr) => arr.map(([lat, lng]) => ({ lat, lng, alt: 0.008 }))
        if (done.length > 1) list.push({ key: `storm:${st.id}`, points: pts(done), color: STORM_COLORS[st.alert] ?? '#6fa8ff', stroke: 0.5, tip: `${st.name}: caminho percorrido` })
        if (ahead.length > 1) list.push({ key: `storm:${st.id}`, points: pts(ahead), color: '#ffffff', stroke: 0.35, dash: 0.03, gap: 0.02, animate: 8000, tip: `${st.name}: previsão` })
      }
    if (state.layers.vento) for (const l of state.windLines) list.push(l)
    // Área militar escolhida: o retângulo dos limites dela.
    if (state.selected?.startsWith('mil:') && state.mil) {
      const r = state.mil.records[Number(state.selected.slice(4))]
      if (r) list.push({ points: [[r[5], r[4]], [r[5], r[6]], [r[7], r[6]], [r[7], r[4]], [r[5], r[4]]].map(([lat, lng]) => ({ lat, lng, alt: 0.002 })), color: '#ffb547' })
    }
    if (state.route) {
      const pts = []
      for (let i = 0; i < state.route.line.length; i += 2) pts.push({ lng: state.route.line[i], lat: state.route.line[i + 1], alt: 0.0025 })
      list.push({ key: 'route', points: pts, color: '#38e1ff', stroke: 0.45, tip: `${state.route.from.name} → ${state.route.to.name}` })
      list.push({ key: 'route', points: pts, color: ['rgba(255,255,255,0)', '#ffffff'], stroke: 0.5, dash: 0.04, gap: 0.12, animate: 6000 })
    }
    if (state.layers.satelites && state.selected?.startsWith('sat:')) {
      const s = state.sats.find((x) => `sat:${x[1]}` === state.selected)
      if (s) list.push({ points: ORBIT.orbitPath(s).map((p) => ({ ...p, alt: Math.min(p.alt, 0.8) })), color: ['rgba(56,225,255,0.9)', 'rgba(56,225,255,0.1)'], dash: 0.03, gap: 0.01, animate: 20000 })
    }
    return list
  }

  function polygons() {
    const list = state.layers.paises ? [...state.countries] : []
    if (state.layers.noite) list.push(nightFeature())
    if (state.layers.furacoes)
      for (const st of state.storms) if (st.cone.length > 3) list.push({ kind: 'cone', stormId: st.id, name: `${st.name}: área por onde deve passar`, geometry: { type: 'Polygon', coordinates: [st.cone.map(([lat, lng]) => [lng, lat])] } })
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
    const sats = state.layers.satelites && bigGroup()
    const fires = state.layers.queimadas && state.fires
    const bolts = state.layers.raios
    // Como no horizonte: os pontos de infraestrutura aparecem ao aproximar (de longe eram uma nuvem).
    const infraOn = state.layers.infra && state.zoomLevel >= 1 && state.infra.length
    const milOn = state.layers.militares && state.zoomLevel >= 1 && state.mil
    const key = `${show}-${radios}-${sats}-${state.zoomLevel}-${state.world?.at}-${state.planes.length}-${state.radios.length}-${fires && state.fires.at}-${bolts && state.lightningAt}-${infraOn}-${milOn}`
    if (!force && key === dotsKey && Date.now() - dotsAt < 30_000) return
    dotsKey = key
    dotsAt = Date.now()
    const dots = show ? [...allPlanes().values()].map((p) => ({ lat: p.lat, lng: p.lng, color: planeColor(p) })) : []
    if (radios) for (const r of state.radios) dots.push({ lat: r[2], lng: r[3], color: '#ff78c8' })
    if (sats) for (const p of state.satPos.values()) dots.push({ lat: p.lat, lng: p.lng, color: '#b9f3ff' })
    if (fires) for (const c of state.fires.cells) dots.push({ lat: c[0], lng: c[1], color: fireColor(c[3]), r: Math.min(0.22, 0.05 + Math.sqrt(c[2]) * 0.02), alt: 0.003 })
    if (infraOn) for (const p of state.infra) dots.push({ lat: p.y, lng: p.x, color: INFRA_STYLE[p.k].color, r: 0.045, alt: 0.002 })
    if (milOn) for (const r of state.mil.records) dots.push({ lat: r[3], lng: r[2], color: MIL_STYLE[state.mil.classes[r[8]]]?.color ?? '#c9a27a', r: Math.min(0.09, 0.035 + Math.log10(1 + r[9] / 1e6) * 0.02), alt: 0.002 })
    if (bolts) for (const c of state.lightning) dots.push({ lat: c[0], lng: c[1], color: BOLT_COLORS[c[2]], r: 0.06 + c[2] * 0.015, alt: 0.006 })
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
    setCount('satelites', state.sats.length ? state.sats.length.toLocaleString('pt-BR') : 0)
    setCount('furacoes', state.storms.length)
    setCount('foguetes', state.launches.next.length ? `${state.launches.next.length} próximos` : 0)
    setCount('cabos', state.cables.length)
    setCount('queimadas', state.layers.queimadas && state.fires ? `${state.fires.count.toLocaleString('pt-BR')} focos` : 0)
    setCount('raios', state.layers.raios && state.lightningAt ? state.lightning.length.toLocaleString('pt-BR') : 0)
    setCount('nuvens', state.layers.nuvens && state.cloudsAt ? hm(state.cloudsAt) : 0)
    setCount('vento', state.layers.vento && state.wind ? state.wind.run : 0)
    setCount('infra', state.layers.infra && state.infra.length ? state.infra.length.toLocaleString('pt-BR') : 0)
    setCount('militares', state.layers.militares && state.mil ? state.mil.records.length.toLocaleString('pt-BR') : 0)
    if (state.layers.noite) {
      const sun = ORBIT.subsolar()
      setCount('noite', `☀ ${sun.lat.toFixed(0)}°, ${sun.lng.toFixed(0)}°`)
    } else setCount('noite', 0)
    $('sat-group').hidden = !state.layers.satelites
    renderList()
    if (state.selected) renderDetail(state.selected)
    if (!world) return

    world.polygonsData(polygons())
    updateDots()
    world.ringsData(state.layers.terremotos ? state.quakes.filter((q) => q.mag >= 4.5) : [])
    world.pathsData(paths())
    applyStyle()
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
    if (state.route && (state.focusLayer === 'rota' || !Object.entries(state.layers).some(([l, on]) => on && l === state.focusLayer))) return renderRouteList(list)
    const order = ['infra', 'militares', 'queimadas', 'raios', 'vento', 'nuvens', 'satelites', 'furacoes', 'foguetes', 'cabos', 'radios', 'webcams', 'avioes', 'eventos_nasa', 'terremotos']
    const shown = state.layers[state.focusLayer] && !['iss', 'noite'].includes(state.focusLayer) ? state.focusLayer : order.find((l) => state.layers[l])
    const add = (key, badge, title, sub) => {
      const li = document.createElement('li')
      li.innerHTML = `<b>${esc(badge)}</b><div><span>${esc(title)}</span><small>${esc(sub)}</small></div>`
      li.onclick = () => select(key, true)
      list.append(li)
    }
    if (shown === 'infra' || shown === 'militares') {
      const isMil = shown === 'militares'
      $('info-title').textContent = isMil ? 'Áreas militares perto do centro' : 'Data centers e barragens perto do centro'
      const err = isMil ? state.milError : state.infraError
      const c = viewCenter()
      const items = isMil
        ? (state.mil?.records ?? []).map((r, i) => [distKm(c, { lat: r[3], lng: r[2] }), i])
        : state.infra.map((p, i) => [distKm(c, { lat: p.y, lng: p.x }), i])
      items.sort((a, b) => a[0] - b[0])
      if (!items.length) list.innerHTML = `<li><span>${esc(err || 'Carregando…')}</span></li>`
      else {
        list.innerHTML = `<li class="note"><small>${state.zoomLevel >= 1 ? '' : 'Aproxime o globo para ver os pontos. '}OpenStreetMap (ODbL).</small></li>`
        for (const [d, i] of items.slice(0, 40)) {
          if (isMil) {
            const r = state.mil.records[i]
            add(`mil:${i}`, `${Math.round(d)}km`, r[1], MIL_STYLE[state.mil.classes[r[8]]]?.label ?? 'Área militar')
          } else {
            const p = state.infra[i]
            add(`infra:${i}`, `${Math.round(d)}km`, p.n || INFRA_STYLE[p.k].label, `${INFRA_STYLE[p.k].icon} ${INFRA_STYLE[p.k].label}${p.o ? ` · ${p.o}` : ''}`)
          }
        }
      }
    } else if (shown === 'queimadas') {
      const f = state.fires
      $('info-title').textContent = f ? `Queimadas · ${f.count.toLocaleString('pt-BR')} focos em 24 h` : 'Queimadas'
      if (!f) list.innerHTML = `<li><span>${esc(state.firesError || 'Baixando os focos da NASA (pode levar um minuto)…')}</span></li>`
      else {
        const c = viewCenter()
        const near = state.zoomLevel >= 1
        const items = (near ? f.cells.map((x, i) => [distKm(c, { lat: x[0], lng: x[1] }), x, i]).sort((a, b) => a[0] - b[0]) : f.cells.map((x, i) => [null, x, i])).slice(0, 40)
        for (const [d, x, i] of items) add(`fire:${i}`, d == null ? '🔥' : `${Math.round(d)}km`, `${x[2]} foco${x[2] > 1 ? 's' : ''} · até ${Math.round(x[3]).toLocaleString('pt-BR')} MW`, `${x[0].toFixed(2)}°, ${x[1].toFixed(2)}° · ${hm(x[4] * 60_000)}`)
        list.insertAdjacentHTML('afterbegin', `<li class="note"><small>${near ? 'Mais perto do centro da tela.' : 'As mais fortes do mundo. Aproxime para ver as de perto.'} Satélites VIIRS (NASA FIRMS).</small></li>`)
      }
    } else if (shown === 'raios') {
      $('info-title').textContent = 'Raios · últimos 15 min'
      const c = viewCenter()
      const near = state.lightning.map((x) => [distKm(c, { lat: x[0], lng: x[1] }), x]).sort((a, b) => a[0] - b[0])
      if (!state.lightningAt) list.innerHTML = `<li><span>${esc(state.lightningError || 'Baixando os raios da NOAA…')}</span></li>`
      else {
        list.innerHTML = `<li class="note"><small>${state.lightning.length.toLocaleString('pt-BR')} áreas com raios no mundo (rede em solo da NOAA, melhor cobertura nas Américas). Atualiza a cada 5 min.</small></li>`
        if (near[0]) list.insertAdjacentHTML('beforeend', `<li class="note"><span>O mais perto do centro da tela está a ${Math.round(near[0][0])} km.</span></li>`)
        for (const [d, x] of near.slice(0, 20)) add(`bolt:${x[0]},${x[1]}`, `${Math.round(d)}km`, ['', 'Fraco', 'Moderado', 'Forte', 'Tempestade elétrica'][x[2]], `${x[0].toFixed(2)}°, ${x[1].toFixed(2)}°`)
      }
    } else if (shown === 'vento') {
      $('info-title').textContent = 'Vento perto do chão (10 m)'
      if (!state.wind) list.innerHTML = `<li><span>${esc(state.windError || 'Baixando o modelo GFS da NOAA…')}</span></li>`
      else {
        const c = viewCenter()
        const w = windAt(state.wind, c.lat, c.lng)
        list.innerHTML = `<li class="note"><span>Centro da tela: <b>${Math.round(w.kmh)} km/h</b>, vindo do ${compass(w.from)}.</span><small>Modelo GFS (NOAA), rodada de ${esc(state.wind.run)}. Cores: azul fraco, verde, amarelo e laranja forte.</small></li>`
      }
    } else if (shown === 'nuvens') {
      $('info-title').textContent = 'Nuvens (satélite, infravermelho)'
      list.innerHTML = `<li class="note"><span>${state.cloudsAt ? `Imagem de ${hm(state.cloudsAt)}, atualiza de hora em hora.` : esc(state.cloudsError || 'Baixando as nuvens da NOAA…')}</span><small>Aparece no globo de longe (no mapa de perto, some). Funciona de dia e de noite.</small></li>`
    } else if (shown === 'satelites') {
      $('info-title').textContent = `Satélites · ${state.satsLabel || 'carregando'}`
      const c = viewCenter()
      const near = state.sats
        .map((s) => [s, state.satPos.get(String(s[1]))])
        .filter(([, p]) => p)
        .map(([s, p]) => [distKm(c, p), s, p])
        .sort((a, b) => a[0] - b[0])
        .slice(0, 40)
      for (const [, s, p] of near) add(`sat:${s[1]}`, '🛰', s[0], `${Math.round(p.altKm).toLocaleString('pt-BR')} km · ${p.lat.toFixed(0)}°, ${p.lng.toFixed(0)}°`)
      if (!near.length) list.innerHTML = `<li><span>${esc(state.satsError || 'Carregando as órbitas…')}</span></li>`
    } else if (shown === 'furacoes') {
      $('info-title').textContent = 'Furacões e ciclones ativos'
      for (const st of state.storms) add(`storm:${st.id}`, '🌀', st.name, `${st.category} · ${st.windKmh} km/h${st.countries.length ? ` · ${st.countries.slice(0, 2).join(', ')}` : ''}`)
      if (!state.storms.length) list.innerHTML = `<li><span>${esc(state.stormsError || 'Nenhum furacão ou ciclone ativo no mundo agora. 🙂')}</span></li>`
    } else if (shown === 'foguetes') {
      $('info-title').textContent = 'Lançamentos de foguete'
      for (const l of state.launches.next.slice(0, 15)) {
        add(`launch:${l.id}`, '🚀', `${l.rocket} · ${l.mission || l.name}`, `${l.provider} · ${l.site}`)
        list.lastChild.querySelector('small').insertAdjacentHTML('beforeend', ` · <span class="countdown" data-countdown="${esc(l.when)}">${countdown(l.when)}</span>`)
      }
      for (const l of state.launches.past.slice(0, 15)) add(`launch:${l.id}`, l.status === 'sucesso' ? '✓' : l.status === 'falhou' ? '✗' : '·', `${l.rocket} · ${l.mission || l.name}`, `${when(l.when)} · ${l.status}`)
      if (!state.launches.next.length && !state.launches.past.length) list.innerHTML = `<li><span>${esc(state.launchesError || 'Carregando…')}</span></li>`
    } else if (shown === 'cabos') {
      $('info-title').textContent = `Cabos submarinos${state.cables.length ? ` · ${state.cables.length}` : ''}`
      const c = viewCenter()
      const near = state.cables
        .map((cb) => [Math.min(...cb[3].flat().filter((_, i) => i % 3 === 0).map(([lat, lng]) => distKm(c, { lat, lng }))), cb])
        .sort((a, b) => a[0] - b[0])
        .slice(0, 30)
      for (const [d, cb] of near) add(`cable:${cb[0]}`, `${Math.round(d)}km`, cb[1], 'perto do centro da tela')
      if (!state.cables.length) list.innerHTML = `<li><span>${esc(state.cablesError || 'Carregando o mapa dos cabos…')}</span></li>`
    } else if (shown === 'radios') {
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
    if (key.startsWith('sat:')) {
      const s = state.sats.find((x) => `sat:${x[1]}` === key)
      const p = s && (state.satPos.get(String(s[1])) ?? ORBIT.propagate(s))
      return s && p && { kind: 'sat', lat: p.lat, lng: p.lng, data: { s, p } }
    }
    if (key.startsWith('storm:')) {
      const st = state.storms.find((x) => `storm:${x.id}` === key)
      return st && { kind: 'storm', lat: st.lat, lng: st.lng, data: st }
    }
    if (key.startsWith('launch:')) {
      const l = [...state.launches.next, ...state.launches.past].find((x) => `launch:${x.id}` === key)
      return l && { kind: 'launch', lat: l.lat, lng: l.lng, data: l }
    }
    if (key.startsWith('cable:')) {
      const cb = state.cables.find((x) => `cable:${x[0]}` === key)
      if (!cb) return null
      const line = cb[3][0] ?? []
      const mid = line[Math.floor(line.length / 2)] ?? [0, 0]
      return { kind: 'cable', lat: mid[0], lng: mid[1], data: { id: cb[0], name: cb[1], color: cb[2], ...(state.cableInfo[cb[0]] ?? {}) } }
    }
    if (key.startsWith('infra:')) {
      const p = state.infra[Number(key.slice(6))]
      return p && { kind: 'infra', lat: p.y, lng: p.x, data: p }
    }
    if (key.startsWith('mil:')) {
      const r = state.mil?.records[Number(key.slice(4))]
      return r && { kind: 'mil', lat: r[3], lng: r[2], data: r }
    }
    if (key.startsWith('fire:')) {
      const c = state.fires?.cells[Number(key.slice(5))]
      return c && { kind: 'fire', lat: c[0], lng: c[1], data: c }
    }
    if (key.startsWith('bolt:')) {
      const [lat, lng] = key.slice(5).split(',').map(Number)
      const c = state.lightning.find((x) => x[0] === lat && x[1] === lng)
      return c && { kind: 'bolt', lat, lng, data: c }
    }
    if (key.startsWith('route')) return state.route && { kind: 'route', lat: (state.route.from.lat + state.route.to.lat) / 2, lng: (state.route.from.lng + state.route.to.lng) / 2, data: state.route }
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
    else if (item.kind === 'infra') {
      const st = INFRA_STYLE[d.k]
      const rows = [
        d.o && `Operador: ${esc(d.o)}`,
        d.ow && `Dono: ${esc(d.ow)}`,
        d.p && `Potência: ${d.p.toLocaleString('pt-BR')} MW${d.s ? ` (${esc(PLANT_SOURCE[d.s] ?? d.s)})` : ''}`,
        d.h && `Altura: ${d.h} m`,
        d.a && `Desde: ${d.a}`,
        d.l && `Andares: ${d.l}`,
        d.d && esc(d.d.slice(0, 200))
      ].filter(Boolean)
      const wiki = d.wp ? `https://${d.wp.split(':')[0]}.wikipedia.org/wiki/${encodeURIComponent(d.wp.split(':').slice(1).join(':'))}` : ''
      box.innerHTML = `<strong>${st.icon} ${esc(d.n || st.label)}</strong><p>${st.label}${d.al ? ` · ${esc(d.al)}` : ''}</p>${rows.map((r) => `<p>${r}</p>`).join('')}<p>${d.y.toFixed(4)}°, ${d.x.toFixed(4)}°</p>${d.w ? `<a href="${esc(d.w)}" target="_blank" rel="noopener">Site</a> ` : ''}${wiki ? `<a href="${esc(wiki)}" target="_blank" rel="noopener">Wikipédia</a> ` : ''}<a href="https://www.openstreetmap.org/?mlat=${d.y}&mlon=${d.x}#map=15/${d.y}/${d.x}" target="_blank" rel="noopener">OpenStreetMap</a>`
    } else if (item.kind === 'mil') {
      const cls = state.mil.classes[d[8]]
      const area = d[9] >= 1e6 ? `${(d[9] / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km²` : `${Math.round(d[9] / 1e4).toLocaleString('pt-BR')} ha`
      box.innerHTML = `<strong>🎖 ${esc(d[1])}</strong><p>${MIL_STYLE[cls]?.label ?? 'Área militar'} · ${area}</p><p>${d[3].toFixed(4)}°, ${d[2].toFixed(4)}°</p><a href="https://www.openstreetmap.org/?mlat=${d[3]}&mlon=${d[2]}#map=13/${d[3]}/${d[2]}" target="_blank" rel="noopener">OpenStreetMap</a>`
    } else if (item.kind === 'fire')
      box.innerHTML = `<strong>🔥 ${d[2]} foco${d[2] > 1 ? 's' : ''} de fogo</strong><p>Área de ~11 km · potência máxima ${d[3].toLocaleString('pt-BR')} MW</p><p>Última detecção: ${when(d[4] * 60_000)}</p>${state.wind ? `<p>Vento: ${Math.round(windAt(state.wind, d[0], d[1]).kmh)} km/h do ${compass(windAt(state.wind, d[0], d[1]).from)}</p>` : ''}<p>${d[0].toFixed(3)}°, ${d[1].toFixed(3)}°</p><a href="https://firms.modaps.eosdis.nasa.gov/map/#d:24hrs;@${d[1].toFixed(3)},${d[0].toFixed(3)},10.0z" target="_blank" rel="noopener">Ver no mapa da NASA</a>`
    else if (item.kind === 'bolt')
      box.innerHTML = `<strong>⚡ ${['', 'Raios fracos', 'Raios moderados', 'Raios fortes', 'Tempestade elétrica forte'][d[2]]}</strong><p>Nos últimos 15 min, numa área de ~8 km.</p><p>${d[0].toFixed(2)}°, ${d[1].toFixed(2)}°</p>`
    else if (item.kind === 'route')
      box.innerHTML = routeHtml(d)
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
    } else if (item.kind === 'sat') {
      const { s, p } = d
      const period = 1440 / s[8]
      const pass = state.home ? ORBIT.nextPass(s, state.home.lat, state.home.lng, 24) : null
      const hm = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
      const city = state.home ? esc(state.home.name.split(',')[0]) : ''
      const passText = !state.home
        ? ''
        : pass
        ? `<p>Passa sobre ${city}: ${new Date(pass.start).toLocaleDateString('pt-BR', { weekday: 'short' })} ${hm(pass.start)}, até ${pass.maxElev}° de altura no céu (${hm(pass.peak)})</p>`
        : `<p>Não passa sobre ${city} nas próximas 24 h.</p>`
      box.innerHTML = `<strong>🛰 ${esc(s[0])}</strong><p>${Math.round(p.altKm).toLocaleString('pt-BR')} km de altura · ${p.speedKmh.toLocaleString('pt-BR')} km/h</p><p>Uma volta a cada ${period >= 120 ? `${(period / 60).toFixed(1).replace('.', ',')} h` : `${Math.round(period)} min`} · inclinação ${s[3].toFixed(0)}° · NORAD ${s[1]}</p>${passText}<a href="https://www.n2yo.com/satellite/?s=${s[1]}" target="_blank" rel="noopener">Mais detalhes (N2YO)</a>`
    } else if (item.kind === 'storm') {
      box.innerHTML = `<strong>🌀 ${esc(d.name)}</strong><p>${esc(d.category)} · ventos de ${d.windKmh} km/h</p>${d.countries.length ? `<p>Pode afetar: ${esc(d.countries.join(', '))}</p>` : ''}<p>Alerta ${{ Red: 'vermelho', Orange: 'laranja', Green: 'verde' }[d.alert] ?? esc(d.alert)} (GDACS)${d.updated ? ` · ${when(d.updated)}` : ''}</p><p>Linha cheia: caminho feito. Tracejada: previsão. A mancha azul é a área por onde deve passar.</p><a href="${esc(d.report)}" target="_blank" rel="noopener">Relatório completo (GDACS)</a>`
    } else if (item.kind === 'launch') {
      const future = Date.parse(d.when) > Date.now()
      box.innerHTML = `<strong>🚀 ${esc(d.rocket)}</strong><p>${esc(d.mission || d.name)}${d.orbit ? ` · órbita ${esc(d.orbit)}` : ''}</p><p>${esc(d.provider)} · ${esc(d.pad)}${d.site ? `, ${esc(d.site)}` : ''}</p><p>${when(d.when)} · ${future ? `<span class="countdown" data-countdown="${esc(d.when)}">${countdown(d.when)}</span> · ` : ''}${esc(d.status)}</p>${d.description ? `<p>${esc(d.description.slice(0, 260))}${d.description.length > 260 ? '…' : ''}</p>` : ''}${d.video ? `<a href="${esc(d.video)}" target="_blank" rel="noopener">Assistir</a>` : ''}`
    } else if (item.kind === 'cable') {
      const rows = [
        d.length && `Comprimento: ${esc(d.length)}`,
        d.rfs && `Em uso desde: ${esc(d.rfs)}`,
        d.owners && `Donos: ${esc(String(d.owners).slice(0, 160))}`,
        d.landing_points?.length && `Chega em: ${esc(d.landing_points.slice(0, 8).map((l) => l.name).join('; '))}${d.landing_points.length > 8 ? '…' : ''}`
      ].filter(Boolean)
      box.innerHTML = `<strong>〰 ${esc(d.name)}</strong>${rows.length ? rows.map((r) => `<p>${r}</p>`).join('') : `<p>${d.loaded ? '' : 'Carregando a ficha…'}</p>`}<a href="https://www.submarinecablemap.com/submarine-cable/${esc(d.id)}" target="_blank" rel="noopener">Ver no Submarine Cable Map</a>`
      if (!d.loaded && !d.loading) {
        state.cableInfo[d.id] = { loading: true }
        api(`/api/geo/cabo?id=${encodeURIComponent(d.id)}`)
          .then((info) => (state.cableInfo[d.id] = { ...info, loaded: true }))
          .catch(() => (state.cableInfo[d.id] = { loaded: true }))
          .finally(() => state.selected === `cable:${d.id}` && renderDetail(state.selected))
      }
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
    // A órbita do satélite e o cabo escolhido são desenhados à parte.
    if (world && (/^(sat|cable|mil):/.test(key) || /^(sat|cable|mil):/.test(before ?? ''))) world.pathsData(paths())
    if (world && (/^(infra|mil):/.test(key) || /^(infra|mil):/.test(before ?? ''))) world.htmlElementsData(currentMarkers())
    const item = find(key)
    if (fly && item && world) {
      world.controls().autoRotate = false
      world.pointOfView({ lat: item.lat, lng: item.lng, altitude: item.kind === 'plane' ? 0.3 : item.kind === 'infra' || item.kind === 'mil' ? 0.06 : 1.6 }, 1200)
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

  // Grupo de satélites (Starlink são milhares: viram pontinhos).
  $('sat-group').onchange = () => {
    state.satGroup = $('sat-group').value
    state.focusLayer = 'satelites'
    refresh('satelites')
  }

  // -------------------------------------------------------------------------
  // Buscar lugar (Photon / OpenStreetMap)
  // -------------------------------------------------------------------------

  const searchBox = $('globe-search')
  const searchList = $('globe-search-results')
  let searchTimer = null
  let searchHits = []

  function goToPlace(h) {
    searchList.hidden = true
    searchBox.value = h.name
    searchBox.blur()
    if (h.kind === 'country' && h.countryCode) {
      setLayer('paises', true)
      selectCountry(h.countryCode, true)
      return
    }
    state.marker = { lat: h.lat, lng: h.lng, name: h.name }
    // Rua ou lugar pequeno: chega bem perto; cidade: um pouco mais longe; estado: longe.
    const altitude = /^(city|town|state|region|county)$/.test(h.kind) ? (h.kind === 'state' || h.kind === 'region' ? 0.9 : 0.35) : 0.12
    if (world) {
      world.controls().autoRotate = false
      world.pointOfView({ lat: h.lat, lng: h.lng, altitude }, 1500)
      afterFly(1500)
    }
    render()
  }

  function showHits() {
    searchList.innerHTML = ''
    for (const h of searchHits) {
      const li = document.createElement('li')
      li.innerHTML = `<span>${esc(h.name)}</span><small>${esc(h.detail)}</small>`
      li.onclick = () => goToPlace(h)
      searchList.append(li)
    }
    searchList.hidden = !searchHits.length
  }

  searchBox.addEventListener('input', () => {
    clearTimeout(searchTimer)
    const q = searchBox.value.trim()
    if (q.length < 2) {
      searchHits = []
      return showHits()
    }
    searchTimer = setTimeout(async () => {
      const pov = world?.pointOfView()
      const near = pov && pov.altitude < 1.2 ? `&lat=${pov.lat}&lng=${pov.lng}` : ''
      try {
        searchHits = await api(`/api/geo/busca?q=${encodeURIComponent(q)}${near}`)
      } catch {
        searchHits = []
        searchList.innerHTML = '<li><small>Busca fora do ar agora.</small></li>'
        searchList.hidden = false
        return
      }
      if (searchBox.value.trim() === q) showHits()
      if (!searchHits.length) {
        searchList.innerHTML = '<li><small>Nada encontrado.</small></li>'
        searchList.hidden = false
      }
    }, 350)
  })
  searchBox.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && searchHits[0]) goToPlace(searchHits[0])
    if (e.key === 'Escape') searchList.hidden = true
  })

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
      // O planeta só desenha com a aba Globo aberta (nas outras abas ele pesava o Kairos todo).
      world?.resumeAnimation?.()
      resize()
      refreshActive()
      startTimers()
    },
    deactivate() {
      active = false
      stopTimers()
      world?.pauseAnimation?.()
    },
    /** Pedido vindo do Kairos (ferramenta globo). */
    async handle(event) {
      if (event.radio) {
        setLayer('radios', true)
        state.focusLayer = 'radios'
        await refresh('radios')
      }
      if (event.satGroup) {
        state.satGroup = event.satGroup
        $('sat-group').value = event.satGroup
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
      if (event.route) {
        $('route-from').value = event.route.de ?? ''
        $('route-to').value = event.route.para ?? ''
        $('route-box').open = true
        await showRoute(event.route.de ?? '', event.route.para ?? '')
      }
      if (event.focus && world) {
        world.controls().autoRotate = false
        world.pointOfView(event.focus, 1500)
        afterFly(1500)
      }
    }
  }
})()

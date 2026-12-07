// Dados do mundo ao vivo, todos grátis e sem chave. Usados pela aba Globo e pela ferramenta globo.
//   Terremotos: USGS (últimas 24 h)
//   ISS:        wheretheiss.at
//   Eventos:    NASA EONET (queimadas, tempestades, vulcões… em aberto)
//   Aviões:     adsb.lol (voos perto de um ponto)
// Cada fonte guarda o resultado por um tempo, para não repetir pedidos à toa.

export interface Quake {
  id: string
  lat: number
  lng: number
  mag: number
  depth: number
  place: string
  time: number
  url: string
}

export interface NasaEvent {
  id: string
  lat: number
  lng: number
  title: string
  category: string
  date: string
  source?: string
}

export interface Plane {
  id: string
  lat: number
  lng: number
  callsign: string
  altitudeM: number | null
  speedKmh: number | null
  heading: number | null
  type?: string
  distanceKm?: number
}

export interface IssPosition {
  lat: number
  lng: number
  altitudeKm: number
  speedKmh: number
  visibility: string
  path: { lat: number; lng: number }[]
}

const cache = new Map<string, { at: number; value: unknown }>()

async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T
  const value = await load()
  cache.set(key, { at: Date.now(), value })
  return value
}

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: { 'User-Agent': 'Kairos/0.5 (assistente pessoal)' }, signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`${new URL(url).host} respondeu ${res.status}`)
  return res.json()
}

// ---------------------------------------------------------------------------

export function earthquakes(): Promise<Quake[]> {
  return cached('quakes', 2 * 60_000, async () => {
    const data = await getJson('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson')
    return (data.features ?? [])
      .filter((f: any) => f?.geometry?.coordinates && typeof f.properties?.mag === 'number')
      .map((f: any) => ({
        id: String(f.id),
        lng: f.geometry.coordinates[0],
        lat: f.geometry.coordinates[1],
        depth: Math.round(f.geometry.coordinates[2] ?? 0),
        mag: Math.round(f.properties.mag * 10) / 10,
        place: String(f.properties.place ?? 'local desconhecido'),
        time: Number(f.properties.time),
        url: String(f.properties.url ?? '')
      }))
      .sort((a: Quake, b: Quake) => b.time - a.time)
  })
}

export function iss(): Promise<IssPosition> {
  return cached('iss', 5_000, async () => {
    const now = await getJson('https://api.wheretheiss.at/v1/satellites/25544')
    // Rota: de 45 min atrás até 45 min à frente (uma volta na Terra leva ~93 min).
    let path: { lat: number; lng: number }[] = []
    try {
      const pathCache = cache.get('iss-path')
      if (pathCache && Date.now() - pathCache.at < 5 * 60_000) path = pathCache.value as typeof path
      else {
        const t = Math.floor(Date.now() / 1000)
        const stamps = Array.from({ length: 10 }, (_, i) => t - 45 * 60 + i * 10 * 60)
        const positions = await getJson(`https://api.wheretheiss.at/v1/satellites/25544/positions?timestamps=${stamps.join(',')}`)
        path = positions.map((p: any) => ({ lat: p.latitude, lng: p.longitude }))
        cache.set('iss-path', { at: Date.now(), value: path })
      }
    } catch {
      /* sem rota, só a posição */
    }
    return {
      lat: now.latitude,
      lng: now.longitude,
      altitudeKm: Math.round(now.altitude),
      speedKmh: Math.round(now.velocity),
      visibility: now.visibility === 'daylight' ? 'de dia' : 'de noite',
      path
    }
  })
}

const EONET_CATEGORIES: Record<string, string> = {
  wildfires: 'Queimada',
  severeStorms: 'Tempestade',
  volcanoes: 'Vulcão',
  seaLakeIce: 'Gelo marinho',
  floods: 'Enchente',
  earthquakes: 'Terremoto',
  drought: 'Seca',
  dustHaze: 'Poeira e fumaça',
  landslides: 'Deslizamento',
  snow: 'Neve',
  tempExtremes: 'Temperatura extrema',
  waterColor: 'Cor da água',
  manmade: 'Causado por humanos'
}

export function nasaEvents(): Promise<NasaEvent[]> {
  return cached('eonet', 15 * 60_000, async () => {
    const data = await getJson('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=30&limit=300')
    const events: NasaEvent[] = []
    for (const e of data.events ?? []) {
      // A posição mais recente que for um ponto.
      const point = [...(e.geometry ?? [])].reverse().find((g: any) => g.type === 'Point')
      if (!point) continue
      const cat = e.categories?.[0]?.id ?? ''
      events.push({
        id: String(e.id),
        lng: point.coordinates[0],
        lat: point.coordinates[1],
        title: String(e.title),
        category: EONET_CATEGORIES[cat] ?? e.categories?.[0]?.title ?? 'Evento',
        date: String(point.date ?? ''),
        source: e.sources?.[0]?.url
      })
    }
    return events
  })
}

export interface PlanesResult {
  list: Plane[]
  source: string
  radiusKm: number
  /** O que deu errado em cada fonte (para mostrar quando vier vazio). */
  problems: string[]
}

/**
 * Redes comunitárias de antenas ADS-B, todas grátis e com o mesmo formato de resposta.
 * Cada uma tem antenas em lugares diferentes: se uma não cobre a região, outra pode cobrir.
 */
const PLANE_SOURCES: [string, (lat: string, lng: string, nm: number) => string][] = [
  ['adsb.lol', (lat, lng, nm) => `https://api.adsb.lol/v2/point/${lat}/${lng}/${nm}`],
  ['airplanes.live', (lat, lng, nm) => `https://api.airplanes.live/v2/point/${lat}/${lng}/${nm}`],
  ['adsb.fi', (lat, lng, nm) => `https://opendata.adsb.fi/api/v2/lat/${lat}/lon/${lng}/dist/${nm}`]
]

function parsePlanes(data: any, center: { lat: number; lng: number }): Plane[] {
  return (data.ac ?? data.aircraft ?? [])
    .filter((a: any) => typeof a.lat === 'number' && typeof a.lon === 'number')
    .map((a: any) => ({
      id: String(a.hex),
      lat: a.lat,
      lng: a.lon,
      callsign: String(a.flight ?? a.r ?? a.hex).trim(),
      altitudeM: typeof a.alt_baro === 'number' ? Math.round(a.alt_baro * 0.3048) : a.alt_baro === 'ground' ? 0 : null,
      speedKmh: typeof a.gs === 'number' ? Math.round(a.gs * 1.852) : null,
      heading: typeof a.track === 'number' ? Math.round(a.track) : null,
      type: a.t ? String(a.t) : undefined,
      distanceKm: typeof a.dst === 'number' ? Math.round(a.dst * 1.852) : distanceKm({ lat: a.lat, lng: a.lon }, center)
    }))
    .sort((a: Plane, b: Plane) => (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9))
}

async function planesOnce(lat: number, lng: number, radiusKm: number, problems: string[]): Promise<{ list: Plane[]; source: string } | null> {
  const nm = Math.min(250, Math.round(radiusKm / 1.852))
  for (const [name, url] of PLANE_SOURCES) {
    try {
      const list = parsePlanes(await getJson(url(lat.toFixed(4), lng.toFixed(4), nm)), { lat, lng })
      if (list.length) return { list, source: name }
      problems.push(`${name}: nenhum avião em ${radiusKm} km`)
    } catch (e) {
      problems.push(`${name}: ${(e as Error).message}`)
    }
  }
  return null
}

/** Aviões em volta de um ponto (até ~460 km, o máximo das redes). Se não achar nada no raio pedido, tenta o máximo. */
export function planes(lat: number, lng: number, radiusKm = 450): Promise<PlanesResult> {
  const key = `planes:${lat.toFixed(1)},${lng.toFixed(1)},${radiusKm}`
  return cached(key, 15_000, async () => {
    const problems: string[] = []
    const near = await planesOnce(lat, lng, radiusKm, problems)
    if (near) return { ...near, radiusKm, problems }
    const wide = radiusKm < 450 ? await planesOnce(lat, lng, 450, problems) : null
    if (wide) return { ...wide, radiusKm: 450, problems }
    return { list: [], source: '', radiusKm, problems }
  })
}

export interface Place {
  lat: number
  lng: number
  name: string
  /** Código do país (BR, JP…). */
  countryCode?: string
  /** O lugar é um país inteiro (e não uma cidade). */
  isCountry?: boolean
}

// ---------------------------------------------------------------------------
// Aviões do mundo todo (OpenSky Network)
// Sem conta: 400 créditos por dia e o mundo inteiro custa 4, então atualiza a cada 5 min.
// Com conta grátis (OPENSKY_CLIENT_ID e OPENSKY_CLIENT_SECRET no .env): 4000 por dia, a cada 1 min.
// ---------------------------------------------------------------------------

export interface WorldPlanes {
  /** [id, lat, lng, altitude em m (ou -1 no chão), velocidade em km/h, rumo, indicativo] — compacto, são milhares. */
  list: [string, number, number, number, number, number, string][]
  /** Hora dos dados (ms), para a tela adiantar as posições pela velocidade. */
  at: number
  source: string
  nextUpdateMs: number
  error?: string
}

let openskyToken: { value: string; expires: number } | null = null
let openskyBlockedUntil = 0

async function openskyAuth(): Promise<Record<string, string>> {
  const id = process.env.OPENSKY_CLIENT_ID?.trim()
  const secret = process.env.OPENSKY_CLIENT_SECRET?.trim()
  if (!id || !secret) return {}
  if (!openskyToken || Date.now() > openskyToken.expires) {
    const res = await fetch('https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret }),
      signal: AbortSignal.timeout(15_000)
    })
    if (!res.ok) throw new Error(`login no OpenSky recusado (${res.status})`)
    const data: any = await res.json()
    openskyToken = { value: data.access_token, expires: Date.now() + (Number(data.expires_in) || 1800) * 1000 - 60_000 }
  }
  return { Authorization: `Bearer ${openskyToken.value}` }
}

export function worldPlanes(): Promise<WorldPlanes> {
  const logged = Boolean(process.env.OPENSKY_CLIENT_ID && process.env.OPENSKY_CLIENT_SECRET)
  const ttl = logged ? 60_000 : 5 * 60_000
  return cached('world-planes', ttl, async () => {
    if (Date.now() < openskyBlockedUntil) {
      const prev = cache.get('world-planes-last')?.value as WorldPlanes | undefined
      return { ...(prev ?? { list: [], at: Date.now(), source: 'OpenSky' }), nextUpdateMs: openskyBlockedUntil - Date.now(), error: 'limite diário do OpenSky atingido' }
    }
    const res = await fetch('https://opensky-network.org/api/states/all', { headers: { 'User-Agent': 'Kairos/0.6', ...(await openskyAuth()) }, signal: AbortSignal.timeout(30_000) })
    if (res.status === 429) {
      const wait = Number(res.headers.get('x-rate-limit-retry-after-seconds')) || 3600
      openskyBlockedUntil = Date.now() + wait * 1000
      throw new Error(`limite do OpenSky atingido; libera em ${Math.ceil(wait / 60)} min`)
    }
    if (!res.ok) throw new Error(`OpenSky respondeu ${res.status}`)
    const data: any = await res.json()
    const list: WorldPlanes['list'] = []
    for (const s of data.states ?? []) {
      // [icao24, callsign, país, t_pos, t_contato, lon, lat, alt_baro, no_chão, velocidade m/s, rumo, ...]
      if (typeof s[5] !== 'number' || typeof s[6] !== 'number') continue
      list.push([String(s[0]), Math.round(s[6] * 1e4) / 1e4, Math.round(s[5] * 1e4) / 1e4, s[8] ? -1 : Math.round(s[7] ?? s[13] ?? 0), Math.round((s[9] ?? 0) * 3.6), Math.round(s[10] ?? 0), String(s[1] ?? '').trim() || String(s[0])])
    }
    const result = { list, at: (Number(data.time) || Date.now() / 1000) * 1000, source: 'OpenSky', nextUpdateMs: ttl }
    cache.set('world-planes-last', { at: Date.now(), value: result })
    return result
  })
}

/** Nome de lugar → coordenadas (Open-Meteo, grátis). */
export async function geocode(name: string): Promise<Place | null> {
  const key = `geo:${name.toLowerCase()}`
  return cached(key, 24 * 3600_000, async () => {
    const data = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=pt`)
    const p = data?.results?.[0]
    if (!p) return null
    const isCountry = /^PCL/.test(String(p.feature_code ?? ''))
    return {
      lat: p.latitude,
      lng: p.longitude,
      name: isCountry ? String(p.name) : [p.name, p.admin1, p.country].filter(Boolean).join(', '),
      countryCode: p.country_code ? String(p.country_code).toUpperCase() : undefined,
      isCountry
    }
  })
}

export interface Country {
  code: string
  name: string
  officialName?: string
  flag?: string
  capital?: string
  population?: number
  areaKm2?: number
  region?: string
  languages?: string[]
  currencies?: string[]
}

/** Ficha de um país pelo código (REST Countries, grátis). Nomes em português quando houver. */
export function country(code: string): Promise<Country> {
  const cc = code.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3)
  return cached(`country:${cc}`, 7 * 24 * 3600_000, async () => {
    const d = await getJson(`https://restcountries.com/v3.1/alpha/${cc}?fields=name,translations,capital,population,area,region,subregion,flag,languages,currencies`)
    const c = Array.isArray(d) ? d[0] : d
    return {
      code: cc,
      name: c?.translations?.por?.common ?? c?.name?.common ?? cc,
      officialName: c?.translations?.por?.official ?? c?.name?.official,
      flag: c?.flag,
      capital: c?.capital?.[0],
      population: c?.population,
      areaKm2: c?.area,
      region: [c?.region, c?.subregion].filter(Boolean).join(' · '),
      languages: c?.languages ? Object.values(c.languages).map(String) : [],
      currencies: c?.currencies ? Object.values(c.currencies).map((x: any) => `${x.name}${x.symbol ? ` (${x.symbol})` : ''}`) : []
    }
  })
}

/** Distância em km entre dois pontos (fórmula de haversine). */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLng = (b.lng - a.lng) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return Math.round(12742 * Math.asin(Math.sqrt(h)))
}

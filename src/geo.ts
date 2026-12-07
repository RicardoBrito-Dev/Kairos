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

/** Nome de lugar → coordenadas (Open-Meteo, grátis). */
export async function geocode(name: string): Promise<{ lat: number; lng: number; name: string } | null> {
  const key = `geo:${name.toLowerCase()}`
  return cached(key, 24 * 3600_000, async () => {
    const data = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=pt`)
    const p = data?.results?.[0]
    return p ? { lat: p.latitude, lng: p.longitude, name: [p.name, p.admin1, p.country].filter(Boolean).join(', ') } : null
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

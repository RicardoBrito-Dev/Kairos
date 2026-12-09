// Mais camadas do globo, todas grátis e sem chave:
//   satélites   → órbitas da CelesTrak (TLE); a posição é calculada aqui e na tela (orbit.js)
//   furacões    → GDACS (ONU + Comissão Europeia, com dados do JTWC/NOAA): posição, rota e cone
//   foguetes    → Launch Library 2 (The Space Devs): últimos 30 dias e os próximos
//   cabos       → Submarine Cable Map (TeleGeography, CC BY-NC-SA: uso pessoal, não comercial)
//   busca       → Photon (OpenStreetMap): qualquer lugar, rua ou ponto
// Tudo fica guardado em disco (pasta de dados do Kairos) para respeitar os limites de cada site
// e continuar funcionando com o último resultado se algum deles cair.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir } from './memory.ts'

const UA = { 'User-Agent': 'Kairos/0.14 (assistente pessoal)', Accept: 'application/json' }

async function getJson(url: string, timeout = 25_000): Promise<any> {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(timeout) })
  if (!res.ok) throw new Error(`${new URL(url).host} respondeu ${res.status}`)
  return res.json()
}

async function getText(url: string, timeout = 25_000): Promise<string> {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(timeout) })
  if (!res.ok) throw new Error(`${new URL(url).host} respondeu ${res.status}`)
  return res.text()
}

const memo = new Map<string, { at: number; value: unknown }>()
const inflight = new Map<string, Promise<unknown>>()

/** Guarda em memória e em disco. Se baixar de novo falhar, devolve o último que deu certo. */
export async function diskCached<T>(name: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  let hit = memo.get(name) as { at: number; value: T } | undefined
  const path = join(dataDir(), 'cache', `${name}.json`)
  if (!hit && existsSync(path)) {
    try {
      hit = JSON.parse(readFileSync(path, 'utf-8'))
      memo.set(name, hit!)
    } catch {
      /* arquivo estragado: baixa de novo */
    }
  }
  if (hit && Date.now() - hit.at < ttlMs) return hit.value
  let job = inflight.get(name) as Promise<T> | undefined
  if (!job) {
    job = load()
      .then((value) => {
        const entry = { at: Date.now(), value }
        memo.set(name, entry)
        try {
          mkdirSync(join(dataDir(), 'cache'), { recursive: true })
          writeFileSync(path, JSON.stringify(entry))
        } catch {
          /* sem disco: fica só na memória */
        }
        return value
      })
      .catch((e) => {
        if (hit) return hit.value
        throw e
      })
      .finally(() => inflight.delete(name))
    inflight.set(name, job)
  }
  return job
}

// ---------------------------------------------------------------------------
// Satélites
// ---------------------------------------------------------------------------

/** Grupos da CelesTrak que o globo oferece. */
export const SAT_GROUPS: Record<string, string> = {
  visual: 'Mais brilhantes (dá pra ver a olho nu)',
  stations: 'Estações espaciais',
  'gps-ops': 'GPS',
  weather: 'Meteorológicos',
  starlink: 'Starlink'
}

/** Elementos da órbita: [nome, NORAD, época (ms), inclinação°, nodo°, excentricidade, perigeu°, anomalia média°, voltas por dia]. */
export type SatElements = [string, number, number, number, number, number, number, number, number]

export function parseTle(text: string): SatElements[] {
  const lines = text.split(/\r?\n/).map((l) => l.trimEnd())
  const out: SatElements[] = []
  for (let i = 0; i + 2 < lines.length + 1; i++) {
    const l1 = lines[i + 1]
    const l2 = lines[i + 2]
    if (!l1?.startsWith('1 ') || !l2?.startsWith('2 ')) continue
    const yy = Number(l1.slice(18, 20))
    const day = Number(l1.slice(20, 32))
    const year = yy < 57 ? 2000 + yy : 1900 + yy
    const epoch = Date.UTC(year, 0, 1) + (day - 1) * 86_400_000
    out.push([
      lines[i].trim(),
      Number(l1.slice(2, 7)),
      Math.round(epoch),
      Number(l2.slice(8, 16)),
      Number(l2.slice(17, 25)),
      Number(`0.${l2.slice(26, 33).trim()}`),
      Number(l2.slice(34, 42)),
      Number(l2.slice(43, 51)),
      Number(l2.slice(52, 63))
    ])
    i += 2
  }
  return out.filter((s) => s.every((v) => (typeof v === 'number' ? Number.isFinite(v) : true)) && s[8] > 0)
}

export function satellites(group: string): Promise<{ group: string; label: string; list: SatElements[]; at: number }> {
  const g = SAT_GROUPS[group] ? group : 'visual'
  // A CelesTrak pede para não baixar o mesmo grupo mais de uma vez a cada 2 h.
  return diskCached(`sat-${g}`, 8 * 3_600_000, async () => {
    const text = await getText(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${g}&FORMAT=tle`)
    const list = parseTle(text)
    if (!list.length) throw new Error('a CelesTrak não mandou órbitas agora')
    return { group: g, label: SAT_GROUPS[g], list, at: Date.now() }
  })
}

// Órbita simplificada (Kepler + o achatamento da Terra, J2). Bem mais simples que o SGP4 oficial,
// mas com órbitas de poucos dias o erro fica em dezenas de km: ótimo para ver no globo e para
// saber quando passa por cima da cidade. A tela usa a mesma conta (src/web/orbit.js).

const MU = 398600.4418
const RE = 6378.137
const J2 = 1.08263e-3
const rad = Math.PI / 180

export interface SatPosition {
  lat: number
  lng: number
  altKm: number
  speedKmh: number
  /** Posição no espaço, girando com a Terra (km). */
  ecef: [number, number, number]
}

export function propagate(s: SatElements, when = Date.now()): SatPosition {
  const [, , epoch, incDeg, raanDeg, ecc, argpDeg, maDeg, revs] = s
  const n = (revs * 2 * Math.PI) / 86_400
  const a = Math.cbrt(MU / (n * n))
  const inc = incDeg * rad
  const p = a * (1 - ecc * ecc)
  const k = 1.5 * J2 * (RE / p) ** 2 * n
  const dt = (when - epoch) / 1000
  const raan = raanDeg * rad - k * Math.cos(inc) * dt
  const argp = argpDeg * rad + k * (2 - 2.5 * Math.sin(inc) ** 2) * dt
  let M = maDeg * rad + n * (1 + k / n * Math.sqrt(1 - ecc * ecc) * (1 - 1.5 * Math.sin(inc) ** 2)) * dt
  M = ((M % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  let E = M
  for (let i = 0; i < 8; i++) E -= (E - ecc * Math.sin(E) - M) / (1 - ecc * Math.cos(E))
  const nu = 2 * Math.atan2(Math.sqrt(1 + ecc) * Math.sin(E / 2), Math.sqrt(1 - ecc) * Math.cos(E / 2))
  const r = a * (1 - ecc * Math.cos(E))
  const u = argp + nu
  const x = r * (Math.cos(raan) * Math.cos(u) - Math.sin(raan) * Math.sin(u) * Math.cos(inc))
  const y = r * (Math.sin(raan) * Math.cos(u) + Math.cos(raan) * Math.sin(u) * Math.cos(inc))
  const z = r * Math.sin(u) * Math.sin(inc)
  const gmst = siderealTime(when)
  const xe = x * Math.cos(gmst) + y * Math.sin(gmst)
  const ye = -x * Math.sin(gmst) + y * Math.cos(gmst)
  const lng = ((Math.atan2(ye, xe) / rad + 540) % 360) - 180
  const lat = Math.atan2(z, Math.hypot(xe, ye)) / rad
  const speed = Math.sqrt(MU * (2 / r - 1 / a))
  return { lat, lng, altKm: r - RE, speedKmh: Math.round(speed * 3600), ecef: [xe, ye, z] }
}

/** Ângulo da Terra em relação às estrelas (GMST), em radianos. */
export function siderealTime(when: number): number {
  const d = when / 86_400_000 + 2440587.5 - 2451545
  return ((((280.46061837 + 360.98564736629 * d) % 360) + 360) % 360) * rad
}

export const periodMin = (s: SatElements): number => 1440 / s[8]

/** Altura do satélite no céu (graus acima do horizonte) visto de um lugar. */
export function elevation(pos: SatPosition, lat: number, lng: number): number {
  const la = lat * rad
  const lo = lng * rad
  const o = [RE * Math.cos(la) * Math.cos(lo), RE * Math.cos(la) * Math.sin(lo), RE * Math.sin(la)]
  const d = [pos.ecef[0] - o[0], pos.ecef[1] - o[1], pos.ecef[2] - o[2]]
  const up = [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)]
  return Math.asin((d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) / Math.hypot(...d)) / rad
}

/** Próxima vez que passa por cima de um lugar (acima de `minElev` graus), nas próximas `hours` horas. */
export function nextPass(s: SatElements, lat: number, lng: number, hours = 24, minElev = 10): { start: number; peak: number; maxElev: number } | null {
  let start = 0
  let peak = 0
  let maxElev = 0
  for (let t = Date.now(); t < Date.now() + hours * 3_600_000; t += 20_000) {
    const e = elevation(propagate(s, t), lat, lng)
    if (e >= minElev) {
      start ||= t
      if (e > maxElev) {
        maxElev = e
        peak = t
      }
    } else if (start) break
  }
  return start ? { start, peak, maxElev: Math.round(maxElev) } : null
}

// ---------------------------------------------------------------------------
// Furacões e ciclones (GDACS)
// ---------------------------------------------------------------------------

export interface Storm {
  id: string
  name: string
  /** Green / Orange / Red (alerta do GDACS). */
  alert: string
  windKmh: number
  category: string
  countries: string[]
  lat: number
  lng: number
  updated: string
  report: string
  /** Rota: [lat, lng, previsão (1) ou já percorrido (0)]. */
  track: [number, number, number][]
  /** Cone de incerteza: [lat, lng]. */
  cone: [number, number][]
}

const regionPt = (() => {
  try {
    return new Intl.DisplayNames(['pt-BR'], { type: 'region' })
  } catch {
    return null
  }
})()

/** Categoria pelo vento sustentado (Saffir-Simpson, km/h). */
export function stormCategory(kmh: number): string {
  if (kmh >= 252) return 'furacão categoria 5'
  if (kmh >= 209) return 'furacão categoria 4'
  if (kmh >= 178) return 'furacão categoria 3'
  if (kmh >= 154) return 'furacão categoria 2'
  if (kmh >= 119) return 'furacão categoria 1'
  if (kmh >= 63) return 'tempestade tropical'
  return 'depressão tropical'
}

const NUMBERS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SIX: 6, SEVEN: 7, EIGHT: 8, NINE: 9, TEN: 10 }
function stormName(raw: string): string {
  const base = raw.replace(/-\d+$/, '').trim()
  if (NUMBERS[base]) return `Ciclone ${NUMBERS[base]}`
  return base.charAt(0) + base.slice(1).toLowerCase()
}

/** Junta os trechos soltos da rota numa linha só, do ponto mais antigo ao mais longe na previsão. */
function chain(segs: { a: [number, number]; b: [number, number]; forecast: boolean }[]): [number, number, number][] {
  if (!segs.length) return []
  const key = (p: [number, number]) => `${p[0]},${p[1]}`
  const ends = new Set(segs.map((s) => key(s.b)))
  const byStart = new Map(segs.map((s) => [key(s.a), s]))
  let cur: (typeof segs)[number] | undefined = segs.find((s) => !ends.has(key(s.a))) ?? segs[0]
  const out: [number, number, number][] = [[cur.a[1], cur.a[0], cur.forecast ? 1 : 0]]
  const seen = new Set<string>()
  while (cur && !seen.has(key(cur.a))) {
    seen.add(key(cur.a))
    out.push([cur.b[1], cur.b[0], cur.forecast ? 1 : 0])
    cur = byStart.get(key(cur.b))
  }
  return out
}

async function storm(f: any): Promise<Storm | null> {
  const p = f.properties ?? {}
  const [lng, lat] = f.geometry?.coordinates ?? []
  if (typeof lat !== 'number' || typeof lng !== 'number') return null
  const g = await getJson(
    `https://www.gdacs.org/gdacsapi/api/polygons/getgeometry?eventtype=TC&eventid=${p.eventid}&episodeid=${p.episodeid}`
  ).catch(() => null)
  const feats: any[] = g?.features ?? []
  const segs = feats
    .filter((x) => /^Line_Line/.test(x.properties?.Class ?? '') && x.geometry?.type === 'LineString')
    .map((x) => ({
      a: x.geometry.coordinates[0] as [number, number],
      b: x.geometry.coordinates[x.geometry.coordinates.length - 1] as [number, number],
      forecast: Boolean(x.properties.forecast)
    }))
  const cone = feats.find((x) => x.properties?.Class === 'Poly_Cones' && x.geometry?.type === 'Polygon')?.geometry.coordinates[0] as [number, number][] | undefined
  const wind = Math.round(Number(p.severitydata?.severity) || 0)
  const round = (v: number) => Math.round(v * 100) / 100
  return {
    id: String(p.eventid),
    name: stormName(String(p.eventname ?? p.name ?? '')),
    alert: String(p.alertlevel ?? 'Green'),
    windKmh: wind,
    category: stormCategory(wind),
    countries: (p.affectedcountries ?? [])
      .map((c: any) => (c.iso2 && regionPt?.of(String(c.iso2).toUpperCase())) || String(c.countryname ?? ''))
      .filter(Boolean),
    lat,
    lng,
    updated: String(p.datemodified ?? p.todate ?? ''),
    report: `https://www.gdacs.org/report.aspx?eventid=${p.eventid}&episodeid=${p.episodeid}&eventtype=TC`,
    track: chain(segs).map(([la, ln, fc]) => [round(la), round(ln), fc]),
    cone: (cone ?? []).filter((_, i, all) => i % Math.max(1, Math.ceil(all.length / 300)) === 0).map(([x, y]) => [round(y), round(x)])
  }
}

export function storms(): Promise<Storm[]> {
  return diskCached('furacoes', 30 * 60_000, async () => {
    const list = await getJson('https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC')
    const current = (list.features ?? []).filter((f: any) => String(f.properties?.iscurrent) === 'true')
    const all = (await Promise.all(current.map((f: any) => storm(f).catch(() => null)))).filter(Boolean) as Storm[]
    return all.sort((a, b) => b.windKmh - a.windKmh)
  })
}

// ---------------------------------------------------------------------------
// Lançamentos de foguete (Launch Library 2)
// ---------------------------------------------------------------------------

export interface Launch {
  id: string
  name: string
  rocket: string
  mission: string
  description: string
  orbit: string
  provider: string
  when: string
  /** ok, falhou, parcial, voando, confirmado, a confirmar, adiado */
  status: string
  pad: string
  site: string
  country: string
  lat: number
  lng: number
  image: string
  video: string
}

const LAUNCH_STATUS: Record<number, string> = { 1: 'confirmado', 2: 'a confirmar', 3: 'sucesso', 4: 'falhou', 5: 'adiado', 6: 'voando', 7: 'falha parcial', 8: 'a confirmar' }

function launch(r: any): Launch | null {
  const pad = r.pad ?? {}
  const lat = Number(pad.latitude)
  const lng = Number(pad.longitude)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  const name = String(r.name ?? '')
  return {
    id: String(r.id),
    name,
    rocket: String(r.rocket?.configuration?.full_name ?? name.split('|')[0]).trim(),
    mission: String(r.mission?.name ?? name.split('|')[1] ?? '').trim(),
    description: String(r.mission?.description ?? '').slice(0, 500),
    orbit: String(r.mission?.orbit?.name ?? ''),
    provider: String(r.launch_service_provider?.name ?? ''),
    when: String(r.net ?? ''),
    status: LAUNCH_STATUS[Number(r.status?.id)] ?? 'a confirmar',
    pad: String(pad.name ?? ''),
    site: String(pad.location?.name ?? ''),
    country: String(pad.country?.alpha_2_code ?? pad.location?.country?.alpha_2_code ?? pad.country_code ?? ''),
    lat,
    lng,
    image: String(r.image?.thumbnail_url ?? r.image?.image_url ?? (typeof r.image === 'string' ? r.image : '') ?? ''),
    video: String(r.vid_urls?.[0]?.url ?? '')
  }
}

export async function launches(): Promise<{ past: Launch[]; next: Launch[] }> {
  // O plano grátis aceita 15 pedidos por hora: 2 a cada atualização, no máximo de hora em hora.
  const raw = await diskCached('foguetes', 60 * 60_000, async () => {
    const base = 'https://ll.thespacedevs.com/2.3.0/launches'
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
    const [past, next] = await Promise.all([
      getJson(`${base}/previous/?mode=normal&limit=60&net__gte=${encodeURIComponent(since)}&ordering=-net`),
      getJson(`${base}/upcoming/?mode=normal&limit=15&ordering=net`)
    ])
    return {
      past: (past.results ?? []).map(launch).filter(Boolean) as Launch[],
      next: (next.results ?? []).map(launch).filter(Boolean) as Launch[]
    }
  })
  // O "próximos" do site ainda traz por algumas horas o que já subiu: vai para os feitos.
  const now = Date.now()
  const done = (l: Launch) => ['sucesso', 'falhou', 'falha parcial'].includes(l.status) || Date.parse(l.when) < now - 3 * 3_600_000
  const ids = new Set(raw.past.map((l) => l.id))
  return {
    past: [...raw.past, ...raw.next.filter((l) => done(l) && !ids.has(l.id))].sort((a, b) => Date.parse(b.when) - Date.parse(a.when)),
    next: raw.next.filter((l) => !done(l))
  }
}

// ---------------------------------------------------------------------------
// Cabos submarinos (TeleGeography)
// ---------------------------------------------------------------------------

/** [id, nome, cor, trechos ([lat, lng][])]. */
export type Cable = [string, string, string, [number, number][][]]

export function cables(): Promise<Cable[]> {
  return diskCached('cabos', 30 * 86_400_000, async () => {
    const geo = await getJson('https://www.submarinecablemap.com/api/v3/cable/cable-geo.json', 60_000)
    const round = (v: number) => Math.round(v * 100) / 100
    return (geo.features ?? [])
      .map((f: any): Cable | null => {
        const g = f.geometry
        const parts: number[][][] = g?.type === 'MultiLineString' ? g.coordinates : g?.type === 'LineString' ? [g.coordinates] : []
        if (!parts.length) return null
        // Menos pontos (de 1 a cada 2 até 1 a cada 4) deixa o globo leve sem mudar o desenho.
        const lines = parts.map((line) => {
          const step = line.length > 60 ? 3 : line.length > 20 ? 2 : 1
          const kept = line.filter((_, i) => i % step === 0 || i === line.length - 1)
          return kept.map(([x, y]) => [round(y), round(x)] as [number, number])
        })
        return [String(f.properties?.id ?? ''), String(f.properties?.name ?? 'Cabo'), String(f.properties?.color ?? '#38e1ff'), lines]
      })
      .filter(Boolean) as Cable[]
  })
}

export async function cableInfo(id: string): Promise<any> {
  const safe = id.replace(/[^a-z0-9-]/gi, '')
  if (!safe) throw new Error('cabo desconhecido')
  return diskCached(`cabo-${safe}`, 30 * 86_400_000, () => getJson(`https://www.submarinecablemap.com/api/v3/cable/${safe}.json`))
}

// ---------------------------------------------------------------------------
// Busca de lugar (Photon / OpenStreetMap)
// ---------------------------------------------------------------------------

export interface PlaceHit {
  name: string
  detail: string
  kind: string
  lat: number
  lng: number
  countryCode?: string
}

const searchMemo = new Map<string, { at: number; hits: PlaceHit[] }>()

export async function searchPlaces(q: string, near?: { lat: number; lng: number }): Promise<PlaceHit[]> {
  const query = q.trim().slice(0, 120)
  if (query.length < 2) return []
  const key = query.toLowerCase()
  const hit = searchMemo.get(key)
  if (hit && Date.now() - hit.at < 3_600_000) return hit.hits
  const bias = near ? `&lat=${near.lat.toFixed(3)}&lon=${near.lng.toFixed(3)}` : ''
  const data = await getJson(`https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=8${bias}`, 12_000)
  const hits: PlaceHit[] = (data.features ?? []).map((f: any) => {
    const p = f.properties ?? {}
    const [lng, lat] = f.geometry?.coordinates ?? [0, 0]
    const street = p.street ? `${p.street}${p.housenumber ? `, ${p.housenumber}` : ''}` : ''
    return {
      name: String(p.name ?? street ?? query),
      detail: [p.name ? street : '', p.district, p.city !== p.name ? p.city : '', p.state, p.country].filter(Boolean).join(', '),
      kind: String(p.osm_value ?? p.type ?? ''),
      lat,
      lng,
      countryCode: p.countrycode ? String(p.countrycode).toUpperCase() : undefined
    }
  })
  searchMemo.set(key, { at: Date.now(), hits })
  return hits
}

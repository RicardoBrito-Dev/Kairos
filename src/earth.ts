// Camadas do tempo e do chão no globo (trazidas do horizonte), todas grátis:
//   queimadas → NASA FIRMS, satélites VIIRS NOAA-20 e NOAA-21, últimas 24 h. Sem chave pelos
//               arquivos públicos de 24 h; com KAIROS_FIRMS (chave grátis da NASA) usa a API.
//   raios     → NOAA nowCOAST, densidade de raios dos últimos 15 min (imagem; a tela vira pontos)
//   nuvens    → NOAA GMGSI, mosaico infravermelho dos satélites, de hora em hora (imagem)
//   vento     → modelo GFS da NOAA, vento a 10 m, grade de 1° (GRIB2, decodificado aqui)
//   rotas     → OSRM público (de carro), com os lugares achados pelo Photon
// As imagens de raios e nuvens passam por aqui (mesmo endereço do Kairos) para a tela poder ler
// os pixels; quem transforma em pontos e textura é o navegador.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir } from './memory.ts'
import { diskCached, searchPlaces } from './space.ts'

const UA = { 'User-Agent': 'Kairos/0.27 (assistente pessoal)' }

// ---------------------------------------------------------------------------
// Queimadas
// ---------------------------------------------------------------------------

/** [lat, lng, focos, maior potência (MW), minuto da detecção mais recente] */
export type FireCell = [number, number, number, number, number]
export interface Fires {
  at: number
  count: number
  cells: FireCell[]
  sources: number
}

const FIRE_FILES = [
  'https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_24h.csv',
  'https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_24h.csv'
]
const FIRE_API = ['VIIRS_NOAA20_NRT', 'VIIRS_NOAA21_NRT']

async function fireCsv(i: number): Promise<string> {
  const key = process.env.KAIROS_FIRMS?.trim()
  const url = key
    ? `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(key)}/${FIRE_API[i]}/world/1`
    : FIRE_FILES[i]
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(120_000) })
  if (!res.ok) throw new Error(`NASA respondeu ${res.status}`)
  const text = await res.text()
  // Erro da NASA vem em texto ou HTML, nunca em CSV.
  if (!text.startsWith('latitude,')) throw new Error('a NASA não mandou a tabela')
  return text
}

const fireTime = (date: string, hhmm: string): number => {
  const t = hhmm.padStart(4, '0')
  return Date.parse(`${date}T${t.slice(0, 2)}:${t.slice(2)}:00Z`)
}

/** Junta os focos em quadradinhos de 0,1° (~11 km): ~40 mil focos viram uns 15 mil pontos. */
export function groupFires(csvs: string[], now = Date.now()): Fires {
  const cells = new Map<number, [number, number, number, number, number]>()
  let sources = 0
  for (const csv of csvs) {
    const lines = csv.split('\n')
    const head = lines[0].trim().split(',')
    const [iLat, iLon, iDate, iTime, iConf, iFrp] = ['latitude', 'longitude', 'acq_date', 'acq_time', 'confidence', 'frp'].map((n) => head.indexOf(n))
    if (iLat < 0 || iLon < 0) continue
    sources++
    for (let i = 1; i < lines.length; i++) {
      const c = lines[i].trim().split(',')
      if (c.length < head.length) continue
      // Confiança baixa ("l") quase sempre é reflexo do sol ou ruído.
      if (c[iConf] === 'l') continue
      const t = fireTime(c[iDate], c[iTime])
      if (!(now - t <= 86_400_000)) continue
      const lat = Number(c[iLat])
      const lng = Number(c[iLon])
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue
      const frp = Number(c[iFrp]) || 0
      const k = (Math.floor(lat * 10) + 900) * 4000 + (Math.floor(lng * 10) + 1800)
      const cur = cells.get(k)
      if (cur) {
        cur[0] += lat
        cur[1] += lng
        cur[2]++
        if (frp > cur[3]) cur[3] = frp
        if (t > cur[4]) cur[4] = t
      } else cells.set(k, [lat, lng, 1, frp, t])
    }
  }
  const out: Fires = { at: now, count: 0, cells: [], sources }
  for (const [sLat, sLng, n, frp, t] of cells.values()) {
    out.count += n
    out.cells.push([Math.round((sLat / n) * 1e4) / 1e4, Math.round((sLng / n) * 1e4) / 1e4, n, Math.round(frp * 10) / 10, Math.round(t / 60_000)])
  }
  // As mais fortes primeiro.
  out.cells.sort((a, b) => b[3] * Math.sqrt(b[2]) - a[3] * Math.sqrt(a[2]))
  return out
}

export function fires(): Promise<Fires> {
  return diskCached('queimadas', 30 * 60_000, async () => {
    const got = await Promise.allSettled(FIRE_FILES.map((_, i) => fireCsv(i)))
    const csvs = got.filter((g): g is PromiseFulfilledResult<string> => g.status === 'fulfilled').map((g) => g.value)
    if (!csvs.length) throw new Error((got[0] as PromiseRejectedResult).reason?.message ?? 'a NASA não respondeu')
    return groupFires(csvs)
  })
}

export function km(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = Math.PI / 180
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lng2 - lng1) * r) / 2) ** 2
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)))
}

// ---------------------------------------------------------------------------
// Raios e nuvens (imagens da NOAA)
// ---------------------------------------------------------------------------

const WMS = (path: string, layer: string) =>
  `https://nowcoast.noaa.gov/geoserver/${path}/ows?service=WMS&version=1.3.0&request=GetMap&layers=${layer}&styles=&crs=EPSG:4326&bbox=-90,-180,90,180&width=2048&height=1024&format=image/png&transparent=true`

const imageMemo = new Map<string, { at: number; png: Buffer }>()

async function cachedImage(name: string, url: string, ttlMs: number): Promise<{ at: number; png: Buffer }> {
  const dir = join(dataDir(), 'cache')
  const file = join(dir, `${name}.png`)
  let hit = imageMemo.get(name)
  if (!hit && existsSync(file) && existsSync(file + '.at')) {
    try {
      hit = { at: Number(readFileSync(file + '.at', 'utf-8')), png: readFileSync(file) }
      imageMemo.set(name, hit)
    } catch {
      /* baixa de novo */
    }
  }
  if (hit && Date.now() - hit.at < ttlMs) return hit
  try {
    const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(60_000) })
    if (!res.ok) throw new Error(`NOAA respondeu ${res.status}`)
    const png = Buffer.from(await res.arrayBuffer())
    if (png.subarray(1, 4).toString('ascii') !== 'PNG') throw new Error('a NOAA não mandou a imagem')
    const fresh = { at: Date.now(), png }
    imageMemo.set(name, fresh)
    try {
      mkdirSync(dir, { recursive: true })
      writeFileSync(file, png)
      writeFileSync(file + '.at', String(fresh.at))
    } catch {
      /* sem disco */
    }
    return fresh
  } catch (e) {
    if (hit) return hit
    throw e
  }
}

/** Densidade de raios dos últimos 15 min (baixa no máximo a cada 5 min). */
export const lightningImage = () =>
  cachedImage('raios', WMS('observations/lightning_detection', 'ldn_lightning_strike_density'), 5 * 60_000)

/** Nuvens no infravermelho (baixa no máximo a cada 1 h). */
export const cloudsImage = () => cachedImage('nuvens', WMS('observations/satellite', 'global_longwave_imagery_mosaic'), 60 * 60_000)

// ---------------------------------------------------------------------------
// Vento (GFS em GRIB2, "empacotamento complexo com diferenciação espacial", modelo 5.3)
// ---------------------------------------------------------------------------

export interface Wind {
  at: number
  run: string
  ni: number
  nj: number
  /** décimos de m/s, de norte (90°) a sul (-90°), longitude 0 → 359 */
  u: number[]
  v: number[]
}

class Bits {
  private pos: number
  private b: Buffer
  constructor(b: Buffer, start: number) {
    this.b = b
    this.pos = start * 8
  }
  read(n: number): number {
    let v = 0
    for (let i = 0; i < n; i++) {
      v = v * 2 + ((this.b[this.pos >> 3] >> (7 - (this.pos & 7))) & 1)
      this.pos++
    }
    return v
  }
  align(): void {
    this.pos = Math.ceil(this.pos / 8) * 8
  }
}

const signMag = (v: number, bits: number): number => {
  const top = 2 ** (bits - 1)
  return v >= top ? -(v - top) : v
}

export function decodeGribMessage(b: Buffer, start: number): { name: string; ni: number; nj: number; values: Float32Array; next: number } {
  const total = Number(b.readBigUInt64BE(start + 8))
  let p = start + 16
  let ni = 0
  let nj = 0
  let param = -1
  let s5 = -1
  let s7 = -1
  while (p < start + total - 4) {
    const len = b.readUInt32BE(p)
    const num = b[p + 4]
    if (num === 3) {
      if (b.readUInt16BE(p + 12) !== 0) throw new Error('grade inesperada')
      ni = b.readUInt32BE(p + 30)
      nj = b.readUInt32BE(p + 34)
    } else if (num === 4) param = b[p + 10]
    else if (num === 5) s5 = p
    else if (num === 7) s7 = p
    p += len
  }
  if (s5 < 0 || s7 < 0) throw new Error('mensagem incompleta')
  if (b.readUInt16BE(s5 + 9) !== 3) throw new Error('empacotamento inesperado')
  const n = b.readUInt32BE(s5 + 5)
  const R = b.readFloatBE(s5 + 11)
  const E = signMag(b.readUInt16BE(s5 + 15), 16)
  const D = signMag(b.readUInt16BE(s5 + 17), 16)
  const nbits = b[s5 + 19]
  const NG = b.readUInt32BE(s5 + 31)
  const refWidth = b[s5 + 35]
  const widthBits = b[s5 + 36]
  const refLen = b.readUInt32BE(s5 + 37)
  const lenInc = b[s5 + 41]
  const lastLen = b.readUInt32BE(s5 + 42)
  const lenBits = b[s5 + 46]
  const order = b[s5 + 47]
  const nDesc = b[s5 + 48]
  if (b[s5 + 22] !== 0) throw new Error('valores ausentes não suportados')
  const bits = new Bits(b, s7 + 5)
  const h1 = signMag(bits.read(nDesc * 8), nDesc * 8)
  const h2 = order === 2 ? signMag(bits.read(nDesc * 8), nDesc * 8) : 0
  const gmin = signMag(bits.read(nDesc * 8), nDesc * 8)
  const refs = new Array<number>(NG)
  for (let g = 0; g < NG; g++) refs[g] = bits.read(nbits)
  bits.align()
  const widths = new Array<number>(NG)
  for (let g = 0; g < NG; g++) widths[g] = refWidth + bits.read(widthBits)
  bits.align()
  const lens = new Array<number>(NG)
  for (let g = 0; g < NG; g++) lens[g] = refLen + lenInc * bits.read(lenBits)
  lens[NG - 1] = lastLen
  bits.align()
  const d = new Float64Array(n)
  let k = 0
  for (let g = 0; g < NG; g++) for (let i = 0; i < lens[g] && k < n; i++) d[k++] = refs[g] + (widths[g] ? bits.read(widths[g]) : 0)
  if (order === 1) {
    d[0] = h1
    for (let i = 1; i < n; i++) d[i] = d[i] + gmin + d[i - 1]
  } else {
    d[0] = h1
    d[1] = h2
    for (let i = 2; i < n; i++) d[i] = d[i] + gmin + 2 * d[i - 1] - d[i - 2]
  }
  const out = new Float32Array(n)
  const e = 2 ** E
  const dd = 10 ** D
  for (let i = 0; i < n; i++) out[i] = (R + d[i] * e) / dd
  return { name: param === 2 ? 'u' : param === 3 ? 'v' : String(param), ni, nj, values: out, next: start + total }
}

export function parseWindGrib(b: Buffer, run: string): Wind {
  let u: Float32Array | null = null
  let v: Float32Array | null = null
  let ni = 0
  let nj = 0
  for (let p = 0; p < b.length - 16; ) {
    if (b.subarray(p, p + 4).toString('ascii') !== 'GRIB') {
      p++
      continue
    }
    const m = decodeGribMessage(b, p)
    ni = m.ni
    nj = m.nj
    if (m.name === 'u') u = m.values
    else if (m.name === 'v') v = m.values
    p = m.next
  }
  if (!u || !v || ni !== 360 || nj !== 181) throw new Error('vento incompleto')
  const pack = (a: Float32Array): number[] => Array.from(a, (x) => Math.round(x * 10))
  return { at: Date.now(), run, ni, nj, u: pack(u), v: pack(v) }
}

export function wind(): Promise<Wind> {
  return diskCached('vento', 3 * 3_600_000, async () => {
    // O GFS sai ~4 h depois de cada rodada (00, 06, 12, 18 UTC): tenta a mais recente e as anteriores.
    let last = 'a NOAA não respondeu'
    for (let back = 4; back <= 22; back += 6) {
      const t = new Date(Date.now() - back * 3_600_000)
      const date = t.toISOString().slice(0, 10).replaceAll('-', '')
      const hour = String(Math.floor(t.getUTCHours() / 6) * 6).padStart(2, '0')
      const url = `https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_1p00.pl?dir=%2Fgfs.${date}%2F${hour}%2Fatmos&file=gfs.t${hour}z.pgrb2.1p00.f000&var_UGRD=on&var_VGRD=on&lev_10_m_above_ground=on`
      try {
        const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(60_000) })
        if (!res.ok) throw new Error(`NOAA respondeu ${res.status}`)
        const b = Buffer.from(await res.arrayBuffer())
        if (b.subarray(0, 4).toString('ascii') !== 'GRIB') throw new Error('rodada ainda não saiu')
        return parseWindGrib(b, `${date.slice(6, 8)}/${date.slice(4, 6)} ${hour}h UTC`)
      } catch (e) {
        last = (e as Error).message
      }
    }
    throw new Error(last)
  })
}

/** Vento num ponto: km/h e de onde vem (graus, 0 = norte). */
export function windAt(w: Wind, lat: number, lng: number): { kmh: number; from: number } {
  const x = ((lng % 360) + 360) % 360
  const y = Math.min(180, Math.max(0, 90 - lat))
  const x0 = Math.floor(x) % 360
  const y0 = Math.min(179, Math.floor(y))
  const fx = x - Math.floor(x)
  const fy = y - y0
  const at = (a: number[], xx: number, yy: number) => a[yy * 360 + (xx % 360)] / 10
  const lerp = (a: number[]) => (at(a, x0, y0) * (1 - fx) + at(a, x0 + 1, y0) * fx) * (1 - fy) + (at(a, x0, y0 + 1) * (1 - fx) + at(a, x0 + 1, y0 + 1) * fx) * fy
  const u = lerp(w.u)
  const v = lerp(w.v)
  return { kmh: Math.hypot(u, v) * 3.6, from: ((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360 }
}

export function compass(deg: number): string {
  return ['norte', 'nordeste', 'leste', 'sudeste', 'sul', 'sudoeste', 'oeste', 'noroeste'][Math.round(deg / 45) % 8]
}

// ---------------------------------------------------------------------------
// Rotas de A até B
// ---------------------------------------------------------------------------

export interface RoutePlace {
  name: string
  lat: number
  lng: number
}
export interface Route {
  from: RoutePlace
  to: RoutePlace
  km: number
  min: number
  /** [lng, lat, lng, lat, …] */
  line: number[]
}

const MAX_SNAP_M = 5000
const routeMemo = new Map<string, { at: number; route: Route }>()
let lastOsrm = 0

/** O OSRM "puxa" o ponto até a rua mais perto: puxado longe demais = não há caminho de carro. */
const snapTooFar = (j: any): boolean => Array.isArray(j?.waypoints) && j.waypoints.some((w: any) => Number(w?.distance) > MAX_SNAP_M)

export function parseOsrm(j: any): { km: number; min: number; line: number[] } | null {
  if (j?.code !== 'Ok' || !Array.isArray(j.routes) || !j.routes.length || snapTooFar(j)) return null
  const r = j.routes[0]
  const coords = r?.geometry?.coordinates
  const dist = Number(r?.distance)
  const dur = Number(r?.duration)
  if (!Array.isArray(coords) || coords.length < 2 || !Number.isFinite(dist) || !Number.isFinite(dur)) return null
  const step = Math.max(1, Math.ceil(coords.length / 3000))
  const line: number[] = []
  for (let i = 0; i < coords.length; i += step) {
    const [lng, lat] = coords[i] ?? []
    if (typeof lng === 'number' && typeof lat === 'number') line.push(Math.round(lng * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5)
  }
  const last = coords[coords.length - 1]
  if ((coords.length - 1) % step !== 0) line.push(Math.round(last[0] * 1e5) / 1e5, Math.round(last[1] * 1e5) / 1e5)
  if (line.length < 4) return null
  return { km: Math.round(dist / 100) / 10, min: Math.round(dur / 60), line }
}

export const durationText = (min: number): string => (min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`)

async function findPlace(q: string, near?: { lat: number; lng: number }): Promise<RoutePlace> {
  const hits = await searchPlaces(q, near)
  if (!hits.length) throw new Error(`não achei "${q}"`)
  const h = hits[0]
  return { name: [h.name, h.detail.split(', ').slice(-2, -1)[0]].filter(Boolean).join(', '), lat: h.lat, lng: h.lng }
}

/** Rota de carro entre dois lugares (nomes ou endereços). */
export async function route(fromQ: string, toQ: string): Promise<Route> {
  const home = process.env.KAIROS_CITY?.trim()
  const from = await findPlace(fromQ.trim() || home || '')
  const to = await findPlace(toQ, { lat: from.lat, lng: from.lng })
  const key = `${from.lat.toFixed(4)},${from.lng.toFixed(4)};${to.lat.toFixed(4)},${to.lng.toFixed(4)}`
  const hit = routeMemo.get(key)
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.route
  // Servidor de demonstração: no máximo um pedido por segundo.
  const wait = lastOsrm + 1000 - Date.now()
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  lastOsrm = Date.now()
  const url = `https://router.project-osrm.org/route/v1/driving/${from.lng.toFixed(6)},${from.lat.toFixed(6)};${to.lng.toFixed(6)},${to.lat.toFixed(6)}?overview=full&geometries=geojson&steps=false&alternatives=false`
  let j: any
  try {
    const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(25_000) })
    j = await res.json().catch(() => null)
    if (!res.ok && j?.code !== 'NoRoute') throw new Error(`HTTP ${res.status}`)
  } catch {
    throw new Error('o servidor de rotas (OSRM) não respondeu agora; tente de novo em um minuto')
  }
  if (j?.code === 'NoRoute' || (j?.code === 'Ok' && snapTooFar(j))) throw new Error(`não tem caminho de carro entre ${from.name} e ${to.name}`)
  const r = parseOsrm(j)
  if (!r) throw new Error('o servidor de rotas respondeu sem rota')
  const out: Route = { from, to, ...r }
  routeMemo.set(key, { at: Date.now(), route: out })
  if (routeMemo.size > 50) routeMemo.delete(routeMemo.keys().next().value!)
  return out
}

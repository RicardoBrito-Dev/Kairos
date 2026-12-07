// Rádios do mundo pelo Radio Browser (radio-browser.info): base aberta, grátis e sem chave.
// A lista com localização (~12 mil rádios) é baixada uma vez por dia e guardada em disco.
// O projeto pede um User-Agent que identifique o app e que cada rádio tocada seja "contada"
// (/json/url/<id>): é assim que eles sabem quais rádios funcionam.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir } from './memory.ts'

const SERVERS = ['de1', 'de2', 'fi1', 'nl1', 'at1'].map((s) => `https://${s}.api.radio-browser.info`)
const UA = 'Kairos/1.0 (assistente pessoal, uso pessoal)'
const DAY = 24 * 3600_000

export interface Radio {
  id: string
  name: string
  url: string
  lat?: number
  lng?: number
  country: string
  cc: string
  state: string
  tags: string
  codec: string
  bitrate: number
  favicon: string
  homepage: string
  votes: number
}

async function get(path: string): Promise<any> {
  let last: Error | null = null
  // Vários servidores espelho: se um estiver fora, tenta o próximo.
  for (const base of SERVERS) {
    try {
      const res = await fetch(base + path, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) })
      if (res.ok) return await res.json()
      last = new Error(`${new URL(base).host} respondeu ${res.status}`)
    } catch (e) {
      last = e as Error
    }
  }
  throw new Error(`Radio Browser fora do ar (${last?.message ?? 'sem resposta'})`)
}

function toRadio(s: any): Radio {
  return {
    id: String(s.stationuuid),
    name: String(s.name ?? '').replace(/\s+/g, ' ').trim(),
    url: String(s.url_resolved || s.url || ''),
    lat: typeof s.geo_lat === 'number' ? s.geo_lat : undefined,
    lng: typeof s.geo_long === 'number' ? s.geo_long : undefined,
    country: String(s.country ?? ''),
    cc: String(s.countrycode ?? ''),
    state: String(s.state ?? ''),
    tags: String(s.tags ?? '').split(',').slice(0, 6).join(', '),
    codec: String(s.codec ?? ''),
    bitrate: Number(s.bitrate) || 0,
    favicon: String(s.favicon ?? ''),
    homepage: String(s.homepage ?? ''),
    votes: Number(s.votes) || 0
  }
}

let mapCache: { at: number; list: Radio[] } | null = null
const fileOf = () => join(dataDir(), 'radios.json')

/** Rádios com localização, para o globo (as mais ouvidas primeiro). */
export async function radiosOnMap(): Promise<Radio[]> {
  if (mapCache && Date.now() - mapCache.at < DAY) return mapCache.list
  try {
    if (existsSync(fileOf())) {
      const saved = JSON.parse(readFileSync(fileOf(), 'utf-8'))
      if (Date.now() - saved.at < DAY) {
        mapCache = saved
        return saved.list
      }
    }
  } catch {
    /* arquivo estragado: baixa de novo */
  }
  const raw: any[] = await get('/json/stations/search?has_geo_info=true&hidebroken=true&order=clickcount&reverse=true&limit=15000')
  const list = raw.map(toRadio).filter((r) => r.url && typeof r.lat === 'number' && typeof r.lng === 'number')
  mapCache = { at: Date.now(), list }
  try {
    writeFileSync(fileOf(), JSON.stringify(mapCache), 'utf-8')
  } catch {
    /* sem disco: fica só na memória */
  }
  return list
}

/** Versão compacta para a página: [id, nome, lat, lng, código do país]. São milhares. */
export async function radiosCompact(): Promise<[string, string, number, number, string][]> {
  return (await radiosOnMap()).map((r) => [r.id, r.name, Math.round(r.lat! * 1e3) / 1e3, Math.round(r.lng! * 1e3) / 1e3, r.cc])
}

export async function radioById(id: string): Promise<Radio | null> {
  const local = (await radiosOnMap().catch(() => [] as Radio[])).find((r) => r.id === id)
  if (local) return local
  const raw: any[] = await get(`/json/stations/byuuid/${encodeURIComponent(id)}`)
  return raw[0] ? toRadio(raw[0]) : null
}

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

/**
 * Busca por nome, estilo (tag) e país, como a pessoa falaria: "98 FM", "jazz", "Japão", "rock do Brasil".
 * Junta a busca por nome com a por estilo e devolve as mais votadas primeiro.
 */
export async function searchRadios(query: string, countryCode = ''): Promise<Radio[]> {
  const q = query.trim()
  const cc = countryCode ? `&countrycode=${encodeURIComponent(countryCode)}` : ''
  const base = `hidebroken=true&order=votes&reverse=true&limit=30${cc}`
  const [byName, byTag] = await Promise.all([
    q ? get(`/json/stations/search?name=${encodeURIComponent(q)}&${base}`).catch(() => []) : Promise.resolve([]),
    get(`/json/stations/search?${q ? `tag=${encodeURIComponent(plain(q))}&` : ''}${base}`).catch(() => [])
  ])
  const seen = new Set<string>()
  return [...byName, ...byTag]
    .map(toRadio)
    .filter((r) => r.url && !seen.has(r.id) && seen.add(r.id))
    .sort((a, b) => b.votes - a.votes)
}

/** Conta a rádio tocada (pedido do projeto) e devolve o link de áudio mais atual. */
export async function clickRadio(id: string): Promise<string | null> {
  try {
    const r = await get(`/json/url/${encodeURIComponent(id)}`)
    return r?.url ? String(r.url) : null
  } catch {
    return null
  }
}

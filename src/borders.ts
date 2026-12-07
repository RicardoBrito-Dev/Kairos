// Divisas e nomes para o globo, de perto: estados/províncias do mundo e cidades (Natural Earth,
// domínio público) e, no Brasil, os municípios de cada estado (malhas do IBGE).
// Tudo baixado uma vez, simplificado e guardado na pasta de dados (cache), para o globo ficar leve.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir } from './memory.ts'

const NE = 'https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/geojson'
const UA = { 'User-Agent': 'Kairos/0.22 (assistente pessoal)' }

async function getJson(url: string, timeout = 60_000): Promise<any> {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(timeout) })
  if (!res.ok) throw new Error(`${new URL(url).host} respondeu ${res.status}`)
  return res.json()
}

const memo = new Map<string, unknown>()
async function diskCached<T>(name: string, days: number, load: () => Promise<T>): Promise<T> {
  if (memo.has(name)) return memo.get(name) as T
  const path = join(dataDir(), 'cache', `${name}.json`)
  if (existsSync(path)) {
    try {
      const hit = JSON.parse(readFileSync(path, 'utf-8'))
      if (Date.now() - hit.at < days * 86_400_000) {
        memo.set(name, hit.value)
        return hit.value
      }
    } catch {
      /* baixa de novo */
    }
  }
  const value = await load()
  mkdirSync(join(dataDir(), 'cache'), { recursive: true })
  writeFileSync(path, JSON.stringify({ at: Date.now(), value }))
  memo.set(name, value)
  return value
}

const r3 = (v: number) => Math.round(v * 1000) / 1000

/** Anéis externos de um Polygon/MultiPolygon, com no máximo `maxPts` pontos cada, em [lat, lng]. */
function rings(geom: any, maxPts: number, minPts = 4): [number, number][][] {
  const polys: number[][][][] = geom?.type === 'Polygon' ? [geom.coordinates] : geom?.type === 'MultiPolygon' ? geom.coordinates : []
  return polys
    .map((p) => p[0] ?? [])
    .filter((ring) => ring.length >= minPts)
    .map((ring) => {
      const step = Math.max(1, Math.ceil(ring.length / maxPts))
      const kept = ring.filter((_, i) => i % step === 0)
      kept.push(ring[ring.length - 1])
      return kept.map(([x, y]) => [r3(y), r3(x)] as [number, number])
    })
}

/** Ponto para o nome: o meio da maior parte do território. */
function labelPoint(rs: [number, number][][], props?: any): [number, number] {
  if (typeof props?.latitude === 'number' && typeof props?.longitude === 'number') return [r3(props.latitude), r3(props.longitude)]
  const big = [...rs].sort((a, b) => b.length - a.length)[0] ?? []
  if (!big.length) return [0, 0]
  // Centroide simples dos vértices (bom o bastante para posicionar um nome).
  const lat = big.reduce((s, p) => s + p[0], 0) / big.length
  const lng = big.reduce((s, p) => s + p[1], 0) / big.length
  return [r3(lat), r3(lng)]
}

export interface Region {
  /** Nome */
  n: string
  /** Código ISO 3166-2 (ex.: BR-RJ) */
  c: string
  /** Ponto do nome [lat, lng] */
  p: [number, number]
  /** Anéis [lat, lng][] */
  r: [number, number][][]
}

/** Estados e províncias do mundo (Natural Earth 1:50 mi: os países grandes). */
export function states(): Promise<Region[]> {
  return diskCached('divisas-estados', 120, async () => {
    const geo = await getJson(`${NE}/ne_50m_admin_1_states_provinces.geojson`, 90_000)
    return (geo.features ?? [])
      .map((f: any): Region => {
        const p = f.properties ?? {}
        const rs = rings(f.geometry, 160)
        return { n: String(p.name_pt ?? p.name ?? ''), c: String(p.iso_3166_2 ?? ''), p: labelPoint(rs, p), r: rs }
      })
      .filter((x: Region) => x.n && x.r.length)
  })
}

/** Cidades do mundo: [nome, lat, lng, importância (0 = capital mundial … 10 = cidade pequena), país]. */
export function cities(): Promise<[string, number, number, number, string][]> {
  return diskCached('divisas-cidades', 120, async () => {
    const geo = await getJson(`${NE}/ne_10m_populated_places_simple.geojson`, 90_000)
    return (geo.features ?? [])
      .map((f: any) => {
        const p = f.properties ?? {}
        const [lng, lat] = f.geometry?.coordinates ?? []
        return [String(p.name ?? ''), r3(lat), r3(lng), Number(p.scalerank ?? 10), String(p.iso_a2 ?? p.adm0_a3 ?? '')] as [string, number, number, number, string]
      })
      .filter((c: any[]) => c[0] && Number.isFinite(c[1]))
      .sort((a: any[], b: any[]) => a[3] - b[3])
  })
}

const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO']

/** Municípios de um estado do Brasil (IBGE): divisas e nomes. */
export function municipalities(ufIn: string): Promise<Region[]> {
  const uf = ufIn.toUpperCase().replace(/^BR-/, '')
  if (!UFS.includes(uf)) return Promise.reject(new Error('estado desconhecido'))
  return diskCached(`divisas-municipios-${uf}`, 365, async () => {
    const [geo, names] = await Promise.all([
      getJson(`https://servicodados.ibge.gov.br/api/v3/malhas/estados/${uf}?formato=application/vnd.geo%2Bjson&intrarregiao=municipio&qualidade=minima`),
      getJson(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${uf}/municipios`)
    ])
    const byId = new Map<string, string>((names ?? []).map((m: any) => [String(m.id), String(m.nome)]))
    return (geo.features ?? [])
      .map((f: any): Region => {
        const id = String(f.properties?.codarea ?? '')
        const rs = rings(f.geometry, 60, 3)
        return { n: byId.get(id) ?? id, c: id, p: labelPoint(rs, f.properties?.centroide ? { latitude: f.properties.centroide[1], longitude: f.properties.centroide[0] } : undefined), r: rs }
      })
      .filter((x: Region) => x.r.length)
  })
}

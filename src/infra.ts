// Data centers, barragens e áreas militares do mundo (trazidos do horizonte).
//   data centers e barragens → OpenStreetMap / Open Infrastructure Map (ODbL), arquivo em src/data/infra.json
//   áreas militares          → OpenStreetMap via Overture (ODbL), do pacote do God's Eye View que o
//                              horizonte instala neste PC (~36 mil). Sem ele, a camada avisa.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const INFRA_FILE = fileURLToPath(new URL('./data/infra.json', import.meta.url))

export interface Infra {
  k: 'dc' | 'dam'
  x: number
  y: number
  n?: string
  o?: string
  w?: string
  a?: number
  l?: number
  p?: number
  s?: string
  wd?: string
  wo?: string
  wp?: string
  d?: string
  ow?: string
  h?: number
  al?: string
}

let infraMem: Infra[] | null = null
export function infra(): Infra[] {
  infraMem ??= JSON.parse(readFileSync(INFRA_FILE, 'utf-8')) as Infra[]
  return infraMem
}

/** [id, nome, lon, lat, oeste, sul, leste, norte, tipo, área m²] */
export type MilRecord = [string, string, number, number, number, number, number, number, number, number]
let milMem: { classes: string[]; records: MilRecord[] } | null = null

function militaryFile(): string {
  const own = process.env.KAIROS_MILITARES?.trim()
  if (own) return own
  return join(process.env.LOCALAPPDATA ?? '', 'horizonte', 'gev', 'src', 'data', 'local_data', 'osm_military_names', 'names.json')
}

export function military(): { classes: string[]; records: MilRecord[] } {
  if (milMem) return milMem
  const file = militaryFile()
  if (!existsSync(file)) throw new Error('as áreas militares vêm do pacote do God\'s Eye View que o horizonte baixa; não achei ele neste PC (ou ponha o caminho do names.json em KAIROS_MILITARES)')
  const j = JSON.parse(readFileSync(file, 'utf-8'))
  milMem = { classes: j.classes, records: j.records }
  return milMem
}

const plain = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
const km = (lat1: number, lon1: number, lat2: number, lon2: number) => {
  const r = Math.PI / 180
  const h = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Data centers/barragens pelo nome ou perto de um ponto. */
export function findInfra(q: { name?: string; near?: { lat: number; lng: number }; kind?: 'dc' | 'dam'; maxKm?: number }) {
  const list = infra()
    .map((p, i) => ({ i, p }))
    .filter(({ p }) => !q.kind || p.k === q.kind)
  if (q.name) {
    const words = plain(q.name).split(/\s+/).filter((w) => w.length > 1)
    return list.filter(({ p }) => words.every((w) => plain(`${p.n ?? ''} ${p.o ?? ''}`).includes(w)))
  }
  if (q.near) return list.map((x) => ({ ...x, km: km(q.near!.lat, q.near!.lng, x.p.y, x.p.x) })).filter((x) => x.km <= (q.maxKm ?? 300)).sort((a, b) => a.km - b.km)
  return list
}

// Oceanos, mares, serras, regiões, rios e lagos (Natural Earth, domínio público; nomes em português),
// do planeta do horizonte. [nome, tipo, água (0/1), nível de zoom em que aparece, lat, lon, tamanho]
let naturalMem: unknown = null
let riversMem: unknown = null
export function natural(): unknown {
  naturalMem ??= JSON.parse(readFileSync(fileURLToPath(new URL('./data/natural.json', import.meta.url)), 'utf-8'))
  return naturalMem
}
/** { f: [nome, tipo, wikidata, lat, lon, zoom][], t: [{ z, lines: [lon, lat, …][], ids }] } */
export function rivers(): unknown {
  riversMem ??= JSON.parse(readFileSync(fileURLToPath(new URL('./data/rios.json', import.meta.url)), 'utf-8'))
  return riversMem
}

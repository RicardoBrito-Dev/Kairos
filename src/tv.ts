// TV ao vivo e filmes, só de fontes legais e grátis.
//
//   Canais: iptv-org (github.com/iptv-org), lista aberta de transmissões públicas e gratuitas.
//           Os arquivos são grandes: baixados uma vez por dia e guardados em disco já juntados
//           (canal + link), sem os canais adultos.
//   Filmes: Internet Archive, coleção de longas em domínio público ou liberados (feature_films).
//
// Muitos canais não mandam o cabeçalho CORS, e aí o navegador não toca. Por isso o vídeo passa
// pelo servidor do Kairos (repasse), mas SÓ para endereços da lista de canais e os que as
// próprias playlists deles apontam: não é um proxy aberto.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir } from './memory.ts'

const API = 'https://iptv-org.github.io/api'
const DAY = 24 * 3600_000
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

export interface Channel {
  id: string
  name: string
  logo: string
  country: string
  categories: string[]
  streams: { url: string; quality: string; referrer?: string; userAgent?: string }[]
}

let channels: Channel[] | null = null
let channelsAt = 0
const fileOf = () => join(dataDir(), 'tv-canais.json')

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: { 'User-Agent': 'Kairos/1.0' }, signal: AbortSignal.timeout(60_000) })
  if (!res.ok) throw new Error(`${new URL(url).host} respondeu ${res.status}`)
  return res.json()
}

/** Junta canais, links e logos do iptv-org (uma vez por dia). */
export async function allChannels(): Promise<Channel[]> {
  if (channels && Date.now() - channelsAt < DAY) return channels
  try {
    if (existsSync(fileOf())) {
      const saved = JSON.parse(readFileSync(fileOf(), 'utf-8'))
      if (Date.now() - saved.at < DAY && Array.isArray(saved.list)) {
        channels = saved.list
        channelsAt = saved.at
        rememberHosts(saved.list)
        return saved.list
      }
    }
  } catch {
    /* arquivo estragado: baixa de novo */
  }
  const [rawChannels, rawStreams, rawLogos] = await Promise.all([
    getJson(`${API}/channels.json`),
    getJson(`${API}/streams.json`),
    getJson(`${API}/logos.json`).catch(() => [])
  ])
  const logos = new Map<string, string>()
  for (const l of rawLogos as any[]) if (l.channel && l.url && !logos.has(l.channel)) logos.set(l.channel, l.url)
  const streamsBy = new Map<string, Channel['streams']>()
  for (const s of rawStreams as any[]) {
    if (!s.channel || !/^https?:\/\//.test(s.url ?? '')) continue
    const list = streamsBy.get(s.channel) ?? []
    list.push({ url: s.url, quality: String(s.quality ?? ''), referrer: s.referrer || undefined, userAgent: s.user_agent || undefined })
    streamsBy.set(s.channel, list)
  }
  const list: Channel[] = []
  for (const c of rawChannels as any[]) {
    // Sem adulto e só o que tem link; canais fechados (closed) também saem.
    if (c.is_nsfw || c.closed || !streamsBy.has(c.id)) continue
    list.push({
      id: String(c.id),
      name: String(c.name),
      logo: c.logo ?? logos.get(c.id) ?? '',
      country: String(c.country ?? ''),
      categories: (c.categories ?? []).map(String),
      streams: streamsBy.get(c.id)!
    })
  }
  list.sort((a, b) => a.name.localeCompare(b.name))
  channels = list
  channelsAt = Date.now()
  rememberHosts(list)
  try {
    writeFileSync(fileOf(), JSON.stringify({ at: channelsAt, list }), 'utf-8')
  } catch {
    /* sem disco: só na memória */
  }
  return list
}

export const CATEGORIES: Record<string, string> = {
  general: 'Geral',
  news: 'Notícias',
  sports: 'Esportes',
  movies: 'Filmes',
  series: 'Séries',
  music: 'Música',
  kids: 'Infantil',
  animation: 'Animação',
  documentary: 'Documentários',
  entertainment: 'Entretenimento',
  education: 'Educação',
  religious: 'Religião',
  culture: 'Cultura',
  comedy: 'Comédia',
  lifestyle: 'Estilo de vida',
  cooking: 'Culinária',
  travel: 'Viagem',
  science: 'Ciência',
  auto: 'Carros',
  business: 'Negócios',
  weather: 'Clima',
  outdoor: 'Natureza',
  classic: 'Clássicos'
}

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

export async function searchChannels(opts: { country?: string; category?: string; q?: string; limit?: number }): Promise<{ list: Channel[]; total: number }> {
  const all = await allChannels()
  const q = plain(opts.q ?? '').trim()
  const cat = opts.category && opts.category !== 'all' ? opts.category : ''
  const cc = (opts.country ?? '').toUpperCase()
  const list = all.filter((c) => (!cc || c.country === cc) && (!cat || c.categories.includes(cat)) && (!q || plain(c.name).includes(q)))
  return { list: list.slice(0, opts.limit ?? 300), total: list.length }
}

/** Países com quantos canais cada um tem (para o filtro). */
export async function channelCountries(): Promise<{ code: string; count: number }[]> {
  const counts = new Map<string, number>()
  for (const c of await allChannels()) if (c.country) counts.set(c.country, (counts.get(c.country) ?? 0) + 1)
  return [...counts].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count)
}

export const channelById = async (id: string) => (await allChannels()).find((c) => c.id === id) ?? null

// ---------------------------------------------------------------------------
// Repasse do vídeo (só para endereços conhecidos)
// ---------------------------------------------------------------------------

/** Hosts liberados e os cabeçalhos que cada um exige (alguns canais pedem Referer/User-Agent). */
const hosts = new Map<string, { referrer?: string; userAgent?: string }>()

function rememberHosts(list: Channel[]): void {
  for (const c of list)
    for (const s of c.streams) {
      try {
        const h = new URL(s.url).host
        if (!hosts.has(h) || s.referrer || s.userAgent) hosts.set(h, { referrer: s.referrer, userAgent: s.userAgent })
      } catch {
        /* link quebrado */
      }
    }
}

export const proxyAllowed = (url: string): boolean => {
  try {
    const u = new URL(url)
    return (u.protocol === 'http:' || u.protocol === 'https:') && hosts.has(u.host)
  } catch {
    return false
  }
}

/**
 * Reescreve uma playlist HLS para que tudo (sub-playlists, pedaços, chaves) passe pelo repasse.
 * Os links levam o token (o player do navegador não manda cabeçalhos próprios).
 */
export function rewritePlaylist(text: string, base: string, token = ''): string {
  const proxied = (abs: string) => `/api/tv/repasse?u=${encodeURIComponent(abs)}${token ? `&token=${token}` : ''}`
  const parentHeaders = hosts.get(new URL(base).host) ?? {}
  const fix = (uri: string) => {
    const abs = new URL(uri, base).toString()
    // Os endereços que a playlist aponta herdam a liberação (e os cabeçalhos) do canal.
    const h = new URL(abs).host
    if (!hosts.has(h)) hosts.set(h, parentHeaders)
    return proxied(abs)
  }
  return text
    .split(/\r?\n/)
    .map((line) => {
      const t = line.trim()
      if (!t) return line
      if (t.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_, uri) => `URI="${fix(uri)}"`)
      return fix(t)
    })
    .join('\n')
}

/** Busca o endereço com os cabeçalhos que o canal exige. */
export async function fetchForProxy(url: string): Promise<Response> {
  const extra = hosts.get(new URL(url).host) ?? {}
  return fetch(url, {
    headers: { 'User-Agent': extra.userAgent ?? UA, ...(extra.referrer ? { Referer: extra.referrer } : {}) },
    redirect: 'follow',
    signal: AbortSignal.timeout(20_000)
  })
}

// ---------------------------------------------------------------------------
// Filmes (Internet Archive)
// ---------------------------------------------------------------------------

export interface Movie {
  id: string
  title: string
  year: string
  description: string
  poster: string
  embed: string
}

export const GENRES: Record<string, string> = {
  todos: '',
  terror: 'horror',
  faroeste: 'western',
  ficcao: 'science fiction',
  comedia: 'comedy',
  drama: 'drama',
  acao: 'action',
  suspense: 'thriller',
  romance: 'romance',
  animacao: 'animation',
  guerra: 'war',
  documentario: 'documentary',
  noir: 'film noir'
}

const movieCache = new Map<string, { at: number; value: { list: Movie[]; total: number } }>()

const stripHtml = (s: string) =>
  s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()

export async function searchMovies(opts: { q?: string; genre?: string; page?: number }): Promise<{ list: Movie[]; total: number }> {
  const parts = ['collection:(feature_films)', 'mediatype:(movies)']
  const g = GENRES[opts.genre ?? ''] ?? ''
  if (g) parts.push(`subject:("${g}")`)
  const q = (opts.q ?? '').replace(/["()]/g, ' ').trim()
  if (q) parts.push(`(title:(${q}) OR subject:(${q}))`)
  const params = new URLSearchParams({ q: parts.join(' AND '), rows: '48', page: String(Math.max(1, opts.page ?? 1)), output: 'json' })
  for (const f of ['identifier', 'title', 'year', 'description', 'downloads']) params.append('fl[]', f)
  params.append('sort[]', 'downloads desc')
  const key = params.toString()
  const hit = movieCache.get(key)
  if (hit && Date.now() - hit.at < 6 * 3600_000) return hit.value
  const data = await getJson(`https://archive.org/advancedsearch.php?${key}`)
  const value = {
    total: Number(data?.response?.numFound) || 0,
    list: (data?.response?.docs ?? []).map((d: any) => ({
      id: String(d.identifier),
      title: String(Array.isArray(d.title) ? d.title[0] : d.title ?? d.identifier),
      year: String(d.year ?? ''),
      description: stripHtml(String(Array.isArray(d.description) ? d.description[0] : d.description ?? '')).slice(0, 400),
      poster: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
      embed: `https://archive.org/embed/${encodeURIComponent(d.identifier)}`
    }))
  }
  movieCache.set(key, { at: Date.now(), value })
  return value
}

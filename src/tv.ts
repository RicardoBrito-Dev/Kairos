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
  streams: { url: string; quality: string; referrer?: string; userAgent?: string; geoBlocked?: boolean; not247?: boolean }[]
  /** Preenchido na hora de responder: resultado do teste dos links. */
  status?: ChannelStatus
}

/** ok = algum link respondeu; off = todos falharam; checking = ainda testando. */
export type ChannelStatus = 'ok' | 'off' | 'checking'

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
    // A própria lista marca no título: "[Geo-blocked]" (só abre no país) e "[Not 24/7]" (não transmite o dia todo).
    const title = String(s.title ?? '')
    list.push({
      url: s.url,
      quality: String(s.quality ?? ''),
      referrer: s.referrer || undefined,
      userAgent: s.user_agent || undefined,
      geoBlocked: /geo-?blocked/i.test(title) || undefined,
      not247: /not 24\/7/i.test(title) || undefined
    })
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
  const found = all.filter((c) => (!cc || c.country === cc) && (!cat || c.categories.includes(cat)) && (!q || plain(c.name).includes(q)))
  const list = found.slice(0, opts.limit ?? 300)
  // Testa em segundo plano os que ainda não foram testados (ou o teste venceu).
  checkChannels(list)
  // Os que funcionam primeiro; dentro de cada grupo, a ordem alfabética.
  const order: Record<ChannelStatus, number> = { ok: 0, checking: 1, off: 2 }
  const withStatus = list.map((c) => ({ ...c, status: channelStatus(c), streams: sortStreams(c.streams) }))
  withStatus.sort((a, b) => order[a.status!] - order[b.status!])
  return { list: withStatus, total: found.length }
}

// ---------------------------------------------------------------------------
// Teste dos links (em segundo plano, guardado por 6 h)
// ---------------------------------------------------------------------------

const CHECK_TTL = 6 * 3600_000
const CHECK_TIMEOUT = 7000
const CHECK_PARALLEL = 16
const streamOk = new Map<string, { ok: boolean; at: number }>()
const queue: string[] = []
const queued = new Set<string>()
let running = 0

const fresh = (url: string) => {
  const r = streamOk.get(url)
  return r && Date.now() - r.at < CHECK_TTL ? r : null
}

export function channelStatus(c: Channel): ChannelStatus {
  const results = c.streams.slice(0, 3).map((s) => fresh(s.url))
  if (results.some((r) => r?.ok)) return 'ok'
  if (results.every((r) => r && !r.ok)) return 'off'
  return 'checking'
}

/** Links que responderam primeiro, depois os não testados, por último os que falharam. */
function sortStreams(streams: Channel['streams']): Channel['streams'] {
  const rank = (s: Channel['streams'][number]) => {
    const r = fresh(s.url)
    return r?.ok ? 0 : r ? 2 : 1
  }
  return [...streams].sort((a, b) => rank(a) - rank(b))
}

/** Um link responde? Playlist HLS tem que começar com #EXTM3U; vídeo direto, responder 200 com vídeo. */
async function probe(url: string): Promise<boolean> {
  try {
    const res = await fetchForProxy(url, CHECK_TIMEOUT)
    if (!res.ok || !res.body) return false
    const type = res.headers.get('content-type') ?? ''
    if (/video|octet-stream|mp2t/i.test(type) && !/mpegurl/i.test(type)) {
      await res.body.cancel()
      return true
    }
    // Lê só o começo (algumas "playlists" são páginas de erro em HTML).
    const reader = res.body.getReader()
    const { value } = await reader.read()
    await reader.cancel()
    return new TextDecoder().decode(value ?? new Uint8Array()).trimStart().startsWith('#EXTM3U')
  } catch {
    return false
  }
}

function pump(): void {
  while (running < CHECK_PARALLEL && queue.length) {
    const url = queue.shift()!
    running++
    probe(url)
      .then((ok) => streamOk.set(url, { ok, at: Date.now() }))
      .finally(() => {
        running--
        queued.delete(url)
        pump()
      })
  }
}

/** Põe na fila os links (até 3 por canal) que ainda não têm resultado válido. */
export function checkChannels(list: Channel[]): void {
  for (const c of list)
    for (const s of c.streams.slice(0, 3))
      if (!fresh(s.url) && !queued.has(s.url)) {
        queued.add(s.url)
        queue.push(s.url)
      }
  pump()
}

/** Situação atual de alguns canais (a página pergunta enquanto o teste anda). */
export async function channelsStatus(ids: string[]): Promise<{ status: Record<string, ChannelStatus>; pending: number }> {
  const all = await allChannels()
  const byId = new Map(all.map((c) => [c.id, c]))
  const status: Record<string, ChannelStatus> = {}
  for (const id of ids) {
    const c = byId.get(id)
    if (c) status[id] = channelStatus(c)
  }
  return { status, pending: queue.length + running }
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
export async function fetchForProxy(url: string, timeoutMs = 20_000): Promise<Response> {
  const extra = hosts.get(new URL(url).host) ?? {}
  return fetch(url, {
    headers: { 'User-Agent': extra.userAgent ?? UA, ...(extra.referrer ? { Referer: extra.referrer } : {}) },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs)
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
  /** Áudio em português (pelo idioma que o acervo informa). */
  portuguese?: boolean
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

export async function searchMovies(opts: { q?: string; genre?: string; page?: number; portuguese?: boolean; newest?: boolean }): Promise<{ list: Movie[]; total: number }> {
  const parts = ['collection:(feature_films)', 'mediatype:(movies)']
  // Em português: filmes brasileiros/portugueses e os marcados como dublados ou legendados.
  if (opts.portuguese) parts.push('(language:(portuguese OR por OR "português") OR subject:(dublado OR legendado OR brasil OR brazil OR "cinema brasileiro"))')
  const g = GENRES[opts.genre ?? ''] ?? ''
  if (g) parts.push(`subject:("${g}")`)
  const q = (opts.q ?? '').replace(/["()]/g, ' ').trim()
  if (q) parts.push(`(title:(${q}) OR subject:(${q}))`)
  const params = new URLSearchParams({ q: parts.join(' AND '), rows: '48', page: String(Math.max(1, opts.page ?? 1)), output: 'json' })
  for (const f of ['identifier', 'title', 'year', 'description', 'downloads', 'language']) params.append('fl[]', f)
  params.append('sort[]', opts.newest ? 'year desc' : 'downloads desc')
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
      embed: `https://archive.org/embed/${encodeURIComponent(d.identifier)}`,
      portuguese: /portug|^por$|^pt/i.test(String(Array.isArray(d.language) ? d.language.join(' ') : d.language ?? ''))
    }))
  }
  movieCache.set(key, { at: Date.now(), value })
  return value
}

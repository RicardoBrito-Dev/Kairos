// Conteúdo: o que está dando mais visualização nos temas do seu trabalho (YouTube, TikTok e
// Instagram) e a melhor ideia de post, reels ou short para você fazer a partir disso.
//
// - YouTube: sempre. Com YOUTUBE_KEY no .env usa a API oficial; sem ela, lê a página de busca.
// - TikTok e Instagram: não têm API grátis para isso. Com um token do Apify (KAIROS_APIFY, conta
//   grátis com crédito mensal) o Kairos usa os coletores públicos deles; sem token, essas duas
//   ficam de fora (e a tela mostra links para abrir as hashtags no site).
// A IA (Groq) junta tudo: formatos que mais dão views, a melhor opção para você agora e ideias.
// Temas, hashtags, o "sobre você" e as ideias salvas ficam em conteudo.json (pasta de dados).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { dataDir } from './memory.ts'
import { chat } from './groq.ts'

export type Platform = 'youtube' | 'tiktok' | 'instagram'
export type Format = 'curto' | 'longo' | 'foto'

export interface Item {
  platform: Platform
  id: string
  title: string
  author: string
  views: number
  likes: number
  comments: number
  /** Dias desde a publicação (aproximado; 999 = desconhecido). */
  ageDays: number
  format: Format
  seconds: number
  topic: string
  url: string
  thumb: string
  lang: 'pt' | 'en' | '?'
}

export interface FormatInsight {
  name: string
  why: string
  examples: string[]
  avgViews: number
  platforms: string
}

export interface IdeaC {
  id?: string
  kind: string
  title: string
  hook: string
  script: string[]
  caption: string
  platform: string
  basedOn?: string
  why?: string
  created?: number
}

interface Store {
  topics: string[]
  hashtags: string[]
  about: string
  ideas: IdeaC[]
}

export const DEFAULT_TOPICS = ['beat boombap', 'produção musical ableton', 'type beat', 'como fazer beat']

const FILE = () => join(dataDir(), 'conteudo.json')
export function loadContent(): Store {
  try {
    const s = JSON.parse(readFileSync(FILE(), 'utf-8'))
    return {
      topics: Array.isArray(s.topics) && s.topics.length ? s.topics : DEFAULT_TOPICS,
      hashtags: Array.isArray(s.hashtags) ? s.hashtags : [],
      about: String(s.about ?? ''),
      ideas: Array.isArray(s.ideas) ? s.ideas : []
    }
  } catch {
    return { topics: DEFAULT_TOPICS, hashtags: [], about: '', ideas: [] }
  }
}
function save(s: Store): void {
  if (!existsSync(dataDir())) mkdirSync(dataDir(), { recursive: true })
  writeFileSync(FILE(), JSON.stringify(s, null, 2), 'utf-8')
}

const cleanTag = (t: string) =>
  String(t)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 40)

export function setTopics(topics: string[], about?: string, hashtags?: string[]): Store {
  const s = loadContent()
  const clean = [...new Set(topics.map((t) => String(t).trim().slice(0, 60)).filter(Boolean))].slice(0, 8)
  if (clean.length) s.topics = clean
  if (about !== undefined) s.about = String(about).slice(0, 800)
  if (hashtags !== undefined) s.hashtags = [...new Set(hashtags.map(cleanTag).filter(Boolean))].slice(0, 8)
  save(s)
  return s
}

/** Hashtags para TikTok/Instagram: as escolhidas ou, sem elas, os temas juntos ("beat boombap" → beatboombap). */
export const hashtagsFor = (s: Store) => (s.hashtags.length ? s.hashtags : s.topics.map(cleanTag).filter(Boolean)).slice(0, 5)

export function saveIdeaC(idea: IdeaC): IdeaC {
  const s = loadContent()
  const i: IdeaC = { ...idea, id: randomUUID().slice(0, 6), created: Date.now() }
  s.ideas.unshift(i)
  s.ideas = s.ideas.slice(0, 200)
  save(s)
  return i
}

export function removeIdeaC(id: string): boolean {
  const s = loadContent()
  const n = s.ideas.length
  s.ideas = s.ideas.filter((i) => i.id !== id)
  if (n === s.ideas.length) return false
  save(s)
  return true
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

/** "1,2 mi de visualizações", "345 mil", "12.345 views", "1.2M views" → número. */
export function parseViews(text: string): number {
  const s = String(text ?? '').toLowerCase().replace(/\s+/g, ' ')
  if (/nenhuma|no views/.test(s)) return 0
  const m = s.match(/([\d.,]+)\s*(mi|mil|bi|k|m|b)?\b/)
  if (!m) return 0
  const unit = m[2]
  let num = m[1]
  if (unit) num = num.replace(',', '.')
  else num = num.replace(/[.,]/g, '')
  const n = Number(num)
  const mult = unit === 'mi' || unit === 'm' ? 1e6 : unit === 'mil' || unit === 'k' ? 1e3 : unit === 'bi' || unit === 'b' ? 1e9 : 1
  return Math.round(n * mult)
}

/** "há 3 dias", "há 2 semanas", "3 days ago" → dias. */
export function parseAge(text: string): number {
  const s = String(text ?? '').toLowerCase()
  const m = s.match(/(\d+)\s*(segundo|second|minuto|minute|hora|hour|dia|day|semana|week|m[eê]s|month|ano|year)/)
  if (!m) return 999
  const n = Number(m[1])
  const u = m[2]
  if (/segundo|second|minuto|minute|hora|hour/.test(u)) return 0
  if (/dia|day/.test(u)) return n
  if (/semana|week/.test(u)) return n * 7
  if (/m[eê]s|month/.test(u)) return n * 30
  return n * 365
}

/** Português ou inglês pelo jeito do texto (palavras comuns e acentos). */
export function langOf(text: string): Item['lang'] {
  const s = ` ${String(text).toLowerCase()} `
  const pt = (s.match(/ (de|do|da|que|como|pra|para|você|voce|não|nao|meu|minha|com|um|uma|beat de|fiz|fazer) |ção|ões|ã|õ|é /g) ?? []).length
  const en = (s.match(/ (the|how|to|with|my|your|making|made|from|in|for|and|i|this|of) /g) ?? []).length
  return pt > en ? 'pt' : en > pt ? 'en' : '?'
}

export const ageFromIso = (iso: string) => {
  const t = Date.parse(iso)
  return Number.isFinite(t) ? Math.max(0, Math.floor((Date.now() - t) / 86_400_000)) : 999
}

export const fmtViews = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} mi` : n >= 1e3 ? `${Math.round(n / 1e3)} mil` : String(n))

/** Views por dia desde a publicação: mostra o que está crescendo rápido agora. */
export const perDay = (i: Item) => Math.round(i.views / Math.max(1, i.ageDays === 999 ? 30 : i.ageDays))
/** Curtidas + comentários por view (quando a plataforma informa). */
export const engagement = (i: Item) => (i.views > 0 && (i.likes || i.comments) ? (i.likes + i.comments) / i.views : 0)

const parseLength = (t: string) => String(t ?? '').split(':').map(Number).reduce((a, b) => a * 60 + b, 0)
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36'

function findAll(node: any, key: string, out: any[] = []): any[] {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const x of node) findAll(x, key, out)
    return out
  }
  for (const [k, v] of Object.entries(node)) {
    if (k === key) out.push(v)
    else findAll(v, key, out)
  }
  return out
}

function jsonAfter(html: string, marker: string): any {
  const at = html.indexOf(marker)
  if (at < 0) return null
  const start = html.indexOf('{', at)
  let depth = 0
  let inStr = false
  for (let i = start; i < html.length; i++) {
    const c = html[i]
    if (inStr) {
      if (c === '\\') i++
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) {
      try {
        return JSON.parse(html.slice(start, i + 1))
      } catch {
        return null
      }
    }
  }
  return null
}

const txt = (t: any) => (t?.simpleText ?? (t?.runs ?? []).map((r: any) => r.text).join('') ?? '') as string

// ---------------------------------------------------------------------------
// YouTube
// ---------------------------------------------------------------------------

/** Filtro da busca: mais vistos + data de envio (hoje, semana, mês, ano) + só vídeos. */
function spFor(days: number): string {
  const when = days <= 1 ? 2 : days <= 7 ? 3 : days <= 31 ? 4 : 5
  return encodeURIComponent(Buffer.from([0x08, 0x03, 0x12, 0x04, 0x08, when, 0x10, 0x01]).toString('base64'))
}

async function scrapeYoutube(query: string, topic: string, days: number): Promise<Item[]> {
  const res = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=${spFor(days)}&hl=pt-BR&gl=BR`, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9', Cookie: 'CONSENT=YES+1' },
    signal: AbortSignal.timeout(15_000)
  })
  if (!res.ok) throw new Error(`o YouTube respondeu ${res.status}`)
  const data = jsonAfter(await res.text(), 'ytInitialData')
  if (!data) throw new Error('não consegui ler a busca do YouTube')
  const out: Item[] = []
  for (const v of findAll(data, 'videoRenderer')) {
    if (!v?.videoId) continue
    const seconds = parseLength(txt(v.lengthText))
    const url = v.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url ?? ''
    const title = txt(v.title)
    out.push({
      platform: 'youtube',
      id: `yt:${v.videoId}`,
      title,
      author: txt(v.ownerText ?? v.longBylineText),
      views: parseViews(txt(v.viewCountText)),
      likes: 0,
      comments: 0,
      ageDays: parseAge(txt(v.publishedTimeText)),
      format: url.startsWith('/shorts/') || (seconds > 0 && seconds <= 60) ? 'curto' : 'longo',
      seconds,
      topic,
      url: `https://www.youtube.com${url.startsWith('/') ? url : `/watch?v=${v.videoId}`}`,
      thumb: `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`,
      lang: langOf(title)
    })
  }
  for (const r of findAll(data, 'reelItemRenderer')) {
    if (!r?.videoId) continue
    const title = txt(r.headline)
    out.push({
      platform: 'youtube',
      id: `yt:${r.videoId}`,
      title,
      author: '',
      views: parseViews(txt(r.viewCountText)),
      likes: 0,
      comments: 0,
      ageDays: parseAge(txt(r.publishedTimeText)),
      format: 'curto',
      seconds: 0,
      topic,
      url: `https://www.youtube.com/shorts/${r.videoId}`,
      thumb: `https://i.ytimg.com/vi/${r.videoId}/mqdefault.jpg`,
      lang: langOf(title)
    })
  }
  return out
}

async function apiYoutube(topic: string, days: number, key: string): Promise<Item[]> {
  const after = new Date(Date.now() - days * 86_400_000).toISOString()
  const s: any = await (
    await fetch(
      `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&order=viewCount&maxResults=30&regionCode=BR&relevanceLanguage=pt&publishedAfter=${after}&q=${encodeURIComponent(topic)}&key=${key}`,
      { signal: AbortSignal.timeout(15_000) }
    )
  ).json()
  if (s.error) throw new Error(s.error.message ?? 'erro na API do YouTube')
  const ids = (s.items ?? []).map((i: any) => i.id?.videoId).filter(Boolean)
  if (!ids.length) return []
  const v: any = await (await fetch(`https://www.googleapis.com/youtube/v3/videos?part=statistics,contentDetails,snippet&id=${ids.join(',')}&key=${key}`, { signal: AbortSignal.timeout(15_000) })).json()
  return (v.items ?? []).map((i: any): Item => {
    const d = String(i.contentDetails?.duration ?? '')
    const m = d.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/) ?? []
    const seconds = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)
    const title = String(i.snippet?.title ?? '')
    return {
      platform: 'youtube',
      id: `yt:${i.id}`,
      title,
      author: String(i.snippet?.channelTitle ?? ''),
      views: Number(i.statistics?.viewCount ?? 0),
      likes: Number(i.statistics?.likeCount ?? 0),
      comments: Number(i.statistics?.commentCount ?? 0),
      ageDays: ageFromIso(i.snippet?.publishedAt),
      format: seconds > 0 && seconds <= 60 ? 'curto' : 'longo',
      seconds,
      topic,
      url: `https://www.youtube.com/watch?v=${i.id}`,
      thumb: `https://i.ytimg.com/vi/${i.id}/mqdefault.jpg`,
      lang: langOf(title)
    }
  })
}

async function youtube(topic: string, days: number): Promise<Item[]> {
  const key = process.env.YOUTUBE_KEY?.trim()
  if (key) return apiYoutube(topic, days, key).catch(() => scrapeYoutube(topic, topic, days))
  // Duas buscas: a normal e uma puxando os Shorts.
  const [a, b] = await Promise.all([scrapeYoutube(topic, topic, days), scrapeYoutube(`${topic} #shorts`, topic, days).catch(() => [] as Item[])])
  return [...a, ...b]
}

// ---------------------------------------------------------------------------
// TikTok e Instagram (Apify, opcional)
// ---------------------------------------------------------------------------

export const apifyToken = () => process.env.KAIROS_APIFY?.trim() || ''

async function apify(actor: string, input: object): Promise<any[]> {
  const res = await fetch(`https://api.apify.com/v2/acts/${actor}/run-sync-get-dataset-items?token=${encodeURIComponent(apifyToken())}&timeout=150`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(170_000)
  })
  if (res.status === 401) throw new Error('o token do Apify (KAIROS_APIFY) não foi aceito')
  if (res.status === 402) throw new Error('acabou o crédito grátis do Apify deste mês')
  if (!res.ok) throw new Error(`o Apify respondeu ${res.status}`)
  const j = await res.json()
  return Array.isArray(j) ? j : []
}

async function tiktok(tags: string[], perTag: number): Promise<Item[]> {
  const rows = await apify('clockworks~tiktok-scraper', { hashtags: tags, resultsPerPage: perTag, shouldDownloadVideos: false, shouldDownloadCovers: false, shouldDownloadSubtitles: false })
  return rows
    .filter((r) => r && (r.id || r.webVideoUrl))
    .map((r): Item => {
      const title = String(r.text ?? '')
      const tag = (r.searchHashtag?.name ?? r.input ?? tags[0] ?? '') as string
      return {
        platform: 'tiktok',
        id: `tt:${r.id ?? r.webVideoUrl}`,
        title: title.slice(0, 200),
        author: String(r.authorMeta?.name ?? r.authorMeta?.nickName ?? ''),
        views: Number(r.playCount ?? 0),
        likes: Number(r.diggCount ?? 0),
        comments: Number(r.commentCount ?? 0),
        ageDays: r.createTimeISO ? ageFromIso(r.createTimeISO) : r.createTime ? ageFromIso(new Date(Number(r.createTime) * 1000).toISOString()) : 999,
        format: 'curto',
        seconds: Number(r.videoMeta?.duration ?? 0),
        topic: `#${String(tag).replace(/^#/, '')}`,
        url: String(r.webVideoUrl ?? ''),
        thumb: String(r.videoMeta?.coverUrl ?? ''),
        lang: langOf(title)
      }
    })
}

async function instagram(tags: string[], perTag: number): Promise<Item[]> {
  const rows = await apify('apify~instagram-hashtag-scraper', { hashtags: tags, resultsLimit: perTag })
  return rows
    .filter((r) => r && (r.id || r.url))
    .map((r): Item => {
      const title = String(r.caption ?? '')
      const isVideo = /video|clip|reel/i.test(String(r.type ?? r.productType ?? ''))
      return {
        platform: 'instagram',
        id: `ig:${r.id ?? r.shortCode ?? r.url}`,
        title: title.slice(0, 200),
        author: String(r.ownerUsername ?? ''),
        views: Number(r.videoPlayCount ?? r.videoViewCount ?? 0),
        likes: Math.max(0, Number(r.likesCount ?? 0)),
        comments: Number(r.commentsCount ?? 0),
        ageDays: r.timestamp ? ageFromIso(r.timestamp) : 999,
        format: isVideo ? 'curto' : 'foto',
        seconds: Number(r.videoDuration ?? 0),
        topic: `#${String(r.hashtags?.[0] ?? r.inputUrl?.split('/tags/')[1]?.replace(/\/.*/, '') ?? tags[0] ?? '').replace(/^#/, '')}`,
        url: String(r.url ?? (r.shortCode ? `https://www.instagram.com/p/${r.shortCode}/` : '')),
        thumb: String(r.displayUrl ?? ''),
        lang: langOf(title)
      }
    })
}

// ---------------------------------------------------------------------------
// Juntar tudo
// ---------------------------------------------------------------------------

const cache = new Map<string, { at: number; items: Item[] }>()

async function cached(key: string, ttl: number, load: () => Promise<Item[]>): Promise<Item[]> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < ttl) return hit.items
  const items = await load()
  cache.set(key, { at: Date.now(), items })
  return items
}

export interface FetchResult {
  items: Item[]
  errors: string[]
  notes: string[]
  days: number
  platforms: Platform[]
}

export async function fetchContent(days = 30, platforms: Platform[] = ['youtube', 'tiktok', 'instagram']): Promise<FetchResult> {
  const s = loadContent()
  const errors: string[] = []
  const notes: string[] = []
  const jobs: Promise<Item[]>[] = []
  const d = Math.max(1, Math.min(90, days))
  if (platforms.includes('youtube'))
    for (const t of s.topics.slice(0, 8))
      jobs.push(
        cached(`yt|${t}|${d}`, 6 * 3_600_000, () => youtube(t, d)).catch((e) => {
          errors.push(`YouTube "${t}": ${(e as Error).message}`)
          return []
        })
      )
  const tags = hashtagsFor(s)
  const wantsSocial = platforms.filter((p) => p !== 'youtube')
  if (wantsSocial.length && !apifyToken()) notes.push('TikTok e Instagram precisam do token grátis do Apify (KAIROS_APIFY no .env). Por enquanto: só YouTube.')
  else {
    // Cache longo: o crédito grátis do Apify é mensal.
    if (platforms.includes('tiktok'))
      jobs.push(
        cached(`tt|${tags.join(',')}`, 12 * 3_600_000, () => tiktok(tags, 20)).catch((e) => {
          errors.push(`TikTok: ${(e as Error).message}`)
          return []
        })
      )
    if (platforms.includes('instagram'))
      jobs.push(
        cached(`ig|${tags.join(',')}`, 12 * 3_600_000, () => instagram(tags, 20)).catch((e) => {
          errors.push(`Instagram: ${(e as Error).message}`)
          return []
        })
      )
  }
  const seen = new Set<string>()
  const items = (await Promise.all(jobs))
    .flat()
    .filter((i) => i.ageDays <= d + 1 && !seen.has(i.id) && seen.add(i.id))
    .sort((a, b) => b.views - a.views)
  return { items, errors, notes, days: d, platforms }
}

export interface Filters {
  format?: 'todos' | Format
  lang?: 'todos' | 'pt'
  minViews?: number
  exclude?: string
  sort?: 'views' | 'velocidade' | 'engajamento'
  platforms?: Platform[]
}

export function applyFilters(items: Item[], f: Filters): Item[] {
  const words = String(f.exclude ?? '')
    .toLowerCase()
    .split(',')
    .map((w) => w.trim())
    .filter(Boolean)
  const list = items.filter(
    (i) =>
      (!f.platforms?.length || f.platforms.includes(i.platform)) &&
      (!f.format || f.format === 'todos' || i.format === f.format) &&
      (!f.lang || f.lang === 'todos' || i.lang !== 'en') &&
      i.views >= (f.minViews ?? 0) &&
      !words.some((w) => `${i.title} ${i.author}`.toLowerCase().includes(w))
  )
  const key = f.sort === 'velocidade' ? perDay : f.sort === 'engajamento' ? engagement : (i: Item) => i.views
  return list.sort((a, b) => key(b) - key(a))
}

// ---------------------------------------------------------------------------
// Análise e ideias (Groq)
// ---------------------------------------------------------------------------

const PLATFORM_NAME: Record<Platform, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram' }

export interface Analysis {
  summary: string
  formats: FormatInsight[]
  best: IdeaC | null
  ideas: IdeaC[]
}

export async function analyze(items: Item[], about: string, focus = ''): Promise<Analysis> {
  if (!items.length) return { summary: 'Sem conteúdo para analisar com esses filtros.', formats: [], best: null, ideas: [] }
  const sample = items.slice(0, 45).map((i) => {
    const eng = engagement(i)
    return `- [${PLATFORM_NAME[i.platform]} ${i.format === 'curto' ? 'curto' : i.format === 'foto' ? 'foto/carrossel' : `vídeo ${Math.round(i.seconds / 60)}min`}] ${fmtViews(i.views)} views (${fmtViews(perDay(i))}/dia${eng ? `, engajamento ${(eng * 100).toFixed(1)}%` : ''}), ${i.ageDays === 999 ? '?' : `${i.ageDays}d`}, "${i.topic}": ${i.title.replace(/\s+/g, ' ').slice(0, 140)}`
  })
  const res = await chat(
    [
      {
        role: 'system',
        content: `Você é um estrategista de conteúdo para criadores brasileiros. Recebe os conteúdos que mais deram resultado no período (com views, views por dia e engajamento) e responde SÓ com um JSON:
{"resumo": "2 ou 3 frases sobre o que está funcionando e onde",
 "formatos": [{"nome": "formato curto (ex.: cookup do zero, sample flip, antes e depois da mix)", "porque": "por que dá resultado, 1 frase", "exemplos": ["título 1", "título 2"], "media_views": número, "plataformas": "onde funciona mais"}],
 "melhor": {"tipo": "reels|short|tiktok|video|post|carrossel", "titulo": "...", "porque": "por que ESTA é a melhor aposta para esta pessoa agora, citando os números", "gancho": "o que mostrar/falar nos 3 primeiros segundos", "roteiro": ["passo 1", "passo 2", "..."], "legenda": "legenda curta com 3 a 6 hashtags", "plataforma": "onde postar primeiro e onde repostar"},
 "ideias": [{"tipo": "...", "titulo": "...", "gancho": "...", "roteiro": ["..."], "legenda": "...", "plataforma": "...", "baseado_em": "qual formato inspirou"}]}
De 4 a 6 formatos (do melhor para o pior) e 5 ideias além da melhor. Dê mais peso a views por dia e engajamento do que a views totais (vídeo velho com muita view nem sempre é tendência). Tudo PARA esta pessoa, com o que ela tem e faz, realista de gravar com celular e PC. Nada de copiar vídeo de ninguém: use o formato como inspiração.`
      },
      {
        role: 'user',
        content: `Sobre mim: ${about.trim() || 'criador de conteúdo de música (produção de beats).'}\n${focus ? `Quero focar em: ${focus}\n` : ''}\nMelhores do período:\n${sample.join('\n')}`
      }
    ],
    [],
    { model: 'openai/gpt-oss-120b' }
  )
  const raw = String(res.content ?? '')
  let j: any = {}
  try {
    j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1))
  } catch {
    return { summary: raw.slice(0, 600), formats: [], best: null, ideas: [] }
  }
  const idea = (i: any): IdeaC => ({
    kind: String(i?.tipo ?? 'reels'),
    title: String(i?.titulo ?? '').slice(0, 120),
    hook: String(i?.gancho ?? '').slice(0, 300),
    script: (Array.isArray(i?.roteiro) ? i.roteiro : []).slice(0, 8).map((x: any) => String(x).slice(0, 200)),
    caption: String(i?.legenda ?? '').slice(0, 600),
    platform: String(i?.plataforma ?? '').slice(0, 80),
    basedOn: String(i?.baseado_em ?? '').slice(0, 80),
    why: i?.porque ? String(i.porque).slice(0, 400) : undefined
  })
  return {
    summary: String(j.resumo ?? ''),
    formats: (j.formatos ?? []).slice(0, 6).map((f: any) => ({
      name: String(f.nome ?? ''),
      why: String(f.porque ?? ''),
      examples: (f.exemplos ?? []).slice(0, 3).map(String),
      avgViews: Number(f.media_views) || 0,
      platforms: String(f.plataformas ?? '')
    })),
    best: j.melhor?.titulo ? idea(j.melhor) : null,
    ideas: (j.ideias ?? []).slice(0, 8).map(idea).filter((i: IdeaC) => i.title)
  }
}

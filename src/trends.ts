// Conteúdo: o que está dando mais visualização nos temas do seu trabalho e ideias de post,
// reels e shorts a partir disso.
//
// Os números vêm do YouTube (vídeos e Shorts): os mais vistos de cada tema nos últimos 7 ou 30
// dias. Com YOUTUBE_KEY no .env usa a API oficial; sem ela, lê a página de busca do YouTube.
// Instagram e TikTok não têm um jeito grátis e permitido de ler os números, então o YouTube
// serve de termômetro (o que bomba lá costuma bombar nos Reels e no TikTok também).
// A IA (Groq) junta tudo em formatos que funcionam e ideias feitas para você.
// Temas, o "sobre você" e as ideias salvas ficam em conteudo.json (pasta de dados do Kairos).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { dataDir } from './memory.ts'
import { chat } from './groq.ts'

export interface TrendVideo {
  id: string
  title: string
  channel: string
  views: number
  /** Dias desde a publicação (aproximado). */
  ageDays: number
  short: boolean
  seconds: number
  topic: string
  url: string
  thumb: string
}

export interface Format {
  name: string
  why: string
  examples: string[]
  avgViews: number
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
  created?: number
}

interface Store {
  topics: string[]
  about: string
  ideas: IdeaC[]
}

export const DEFAULT_TOPICS = ['beat boombap', 'produção musical ableton', 'type beat', 'como fazer beat']

const FILE = () => join(dataDir(), 'conteudo.json')
export function loadContent(): Store {
  try {
    const s = JSON.parse(readFileSync(FILE(), 'utf-8'))
    return { topics: Array.isArray(s.topics) && s.topics.length ? s.topics : DEFAULT_TOPICS, about: String(s.about ?? ''), ideas: Array.isArray(s.ideas) ? s.ideas : [] }
  } catch {
    return { topics: DEFAULT_TOPICS, about: '', ideas: [] }
  }
}
function save(s: Store): void {
  if (!existsSync(dataDir())) mkdirSync(dataDir(), { recursive: true })
  writeFileSync(FILE(), JSON.stringify(s, null, 2), 'utf-8')
}

export function setTopics(topics: string[], about?: string): Store {
  const s = loadContent()
  const clean = [...new Set(topics.map((t) => String(t).trim().slice(0, 60)).filter(Boolean))].slice(0, 8)
  if (clean.length) s.topics = clean
  if (about !== undefined) s.about = String(about).slice(0, 800)
  save(s)
  return s
}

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
// Ler o YouTube
// ---------------------------------------------------------------------------

/** "1,2 mi de visualizações", "345 mil", "12.345 views", "1.2M views" → número. */
export function parseViews(text: string): number {
  const s = String(text ?? '').toLowerCase().replace(/\s+/g, ' ')
  if (/nenhuma|no views/.test(s)) return 0
  const m = s.match(/([\d.,]+)\s*(mi|mil|bi|k|m|b)?\b/)
  if (!m) return 0
  const unit = m[2]
  let num = m[1]
  // Com sufixo, a vírgula/ponto é decimal ("1,2 mi"); sem sufixo, é separador de milhar ("12.345").
  if (unit) num = num.replace(',', '.')
  else num = num.replace(/[.,]/g, '')
  const n = Number(num)
  const mult = unit === 'mi' || unit === 'm' ? 1e6 : unit === 'mil' || unit === 'k' ? 1e3 : unit === 'bi' || unit === 'b' ? 1e9 : 1
  return Math.round(n * mult)
}

/** "há 3 dias", "há 2 semanas", "3 days ago", "Transmitido há 5 horas" → dias. */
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

const text = (t: any) => (t?.simpleText ?? (t?.runs ?? []).map((r: any) => r.text).join('') ?? '') as string

/** Busca no YouTube ordenando pelos mais vistos do período (filtro da própria página). */
async function scrapeSearch(topic: string, days: 7 | 30): Promise<TrendVideo[]> {
  // sp: "mais vistos" + "esta semana"/"este mês" + só vídeos.
  const sp = days === 7 ? 'CAMSBAgDEAE%3D' : 'CAMSBAgEEAE%3D'
  const res = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(topic)}&sp=${sp}&hl=pt-BR&gl=BR`, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9', Cookie: 'CONSENT=YES+1' },
    signal: AbortSignal.timeout(15_000)
  })
  if (!res.ok) throw new Error(`o YouTube respondeu ${res.status}`)
  const data = jsonAfter(await res.text(), 'ytInitialData')
  if (!data) throw new Error('não consegui ler a busca do YouTube')
  const out: TrendVideo[] = []
  for (const v of findAll(data, 'videoRenderer')) {
    if (!v?.videoId) continue
    const seconds = parseLength(text(v.lengthText))
    const url = v.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url ?? ''
    out.push({
      id: v.videoId,
      title: text(v.title),
      channel: text(v.ownerText ?? v.longBylineText),
      views: parseViews(text(v.viewCountText)),
      ageDays: parseAge(text(v.publishedTimeText)),
      short: url.startsWith('/shorts/') || (seconds > 0 && seconds <= 60),
      seconds,
      topic,
      url: `https://www.youtube.com${url.startsWith('/') ? url : `/watch?v=${v.videoId}`}`,
      thumb: `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`
    })
  }
  // Shorts aparecem numa prateleira à parte.
  for (const r of findAll(data, 'reelItemRenderer')) {
    if (!r?.videoId) continue
    out.push({
      id: r.videoId,
      title: text(r.headline),
      channel: '',
      views: parseViews(text(r.viewCountText)),
      ageDays: parseAge(text(r.publishedTimeText)),
      short: true,
      seconds: 0,
      topic,
      url: `https://www.youtube.com/shorts/${r.videoId}`,
      thumb: `https://i.ytimg.com/vi/${r.videoId}/mqdefault.jpg`
    })
  }
  return out
}

async function apiSearch(topic: string, days: 7 | 30, key: string): Promise<TrendVideo[]> {
  const after = new Date(Date.now() - days * 86_400_000).toISOString()
  const s: any = await (
    await fetch(
      `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&order=viewCount&maxResults=25&regionCode=BR&relevanceLanguage=pt&publishedAfter=${after}&q=${encodeURIComponent(topic)}&key=${key}`,
      { signal: AbortSignal.timeout(15_000) }
    )
  ).json()
  if (s.error) throw new Error(s.error.message ?? 'erro na API do YouTube')
  const ids = (s.items ?? []).map((i: any) => i.id?.videoId).filter(Boolean)
  if (!ids.length) return []
  const v: any = await (await fetch(`https://www.googleapis.com/youtube/v3/videos?part=statistics,contentDetails,snippet&id=${ids.join(',')}&key=${key}`, { signal: AbortSignal.timeout(15_000) })).json()
  return (v.items ?? []).map((i: any) => {
    const d = String(i.contentDetails?.duration ?? '')
    const m = d.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/) ?? []
    const seconds = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)
    return {
      id: i.id,
      title: i.snippet?.title ?? '',
      channel: i.snippet?.channelTitle ?? '',
      views: Number(i.statistics?.viewCount ?? 0),
      ageDays: Math.floor((Date.now() - Date.parse(i.snippet?.publishedAt)) / 86_400_000),
      short: seconds > 0 && seconds <= 60,
      seconds,
      topic,
      url: `https://www.youtube.com/watch?v=${i.id}`,
      thumb: `https://i.ytimg.com/vi/${i.id}/mqdefault.jpg`
    }
  })
}

const cache = new Map<string, { at: number; list: TrendVideo[] }>()

export async function topVideos(topic: string, days: 7 | 30 = 30): Promise<TrendVideo[]> {
  const key = `${topic.toLowerCase()}|${days}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < 6 * 3_600_000) return hit.list
  const yt = process.env.YOUTUBE_KEY?.trim()
  let list = yt ? await apiSearch(topic, days, yt).catch(() => scrapeSearch(topic, days)) : await scrapeSearch(topic, days)
  // Garante o período mesmo se o filtro da página não pegar, e tira repetidos.
  const seen = new Set<string>()
  list = list.filter((v) => v.ageDays <= days + 1 && !seen.has(v.id) && seen.add(v.id)).sort((a, b) => b.views - a.views)
  cache.set(key, { at: Date.now(), list })
  return list
}

export async function trends(topics: string[], days: 7 | 30 = 30): Promise<{ videos: TrendVideo[]; errors: string[] }> {
  const errors: string[] = []
  const all = await Promise.all(
    topics.slice(0, 8).map((t) =>
      topVideos(t, days).catch((e) => {
        errors.push(`${t}: ${(e as Error).message}`)
        return [] as TrendVideo[]
      })
    )
  )
  const seen = new Set<string>()
  const videos = all
    .flat()
    .filter((v) => !seen.has(v.id) && seen.add(v.id))
    .sort((a, b) => b.views - a.views)
  return { videos, errors }
}

// ---------------------------------------------------------------------------
// Análise e ideias (Groq)
// ---------------------------------------------------------------------------

export const fmtViews = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} mi` : n >= 1e3 ? `${Math.round(n / 1e3)} mil` : String(n))

export async function analyze(videos: TrendVideo[], about: string, focus = ''): Promise<{ formats: Format[]; ideas: IdeaC[]; summary: string }> {
  if (!videos.length) return { formats: [], ideas: [], summary: 'Sem vídeos para analisar.' }
  const sample = videos.slice(0, 45).map((v) => `- [${v.short ? 'SHORT' : `vídeo ${Math.round(v.seconds / 60)}min`}] ${fmtViews(v.views)} views, ${v.ageDays}d, tema "${v.topic}": ${v.title}${v.channel ? ` (${v.channel})` : ''}`)
  const res = await chat(
    [
      {
        role: 'system',
        content: `Você é um estrategista de conteúdo para criadores brasileiros. Analise os vídeos mais vistos do período e responda SÓ com um JSON neste formato:
{"resumo": "2 frases sobre o que está funcionando", "formatos": [{"nome": "nome curto do formato (ex.: cookup do zero, sample flip, antes e depois da mix)", "porque": "por que dá views, 1 frase", "exemplos": ["título 1", "título 2"], "media_views": número}], "ideias": [{"tipo": "reels" | "short" | "video" | "post" | "carrossel", "titulo": "título/tema", "gancho": "o que falar/mostrar nos 3 primeiros segundos", "roteiro": ["passo 1", "passo 2", "passo 3"], "legenda": "legenda curta com 3 a 6 hashtags", "plataforma": "Instagram, TikTok, YouTube…", "baseado_em": "qual formato inspirou"}]}
De 4 a 6 formatos (do que mais dá views para o que menos) e 6 ideias. As ideias têm que ser feitas PARA esta pessoa, com o que ela tem e faz, realistas de gravar com celular e o PC. Nada de copiar vídeo de ninguém: inspire-se no formato.`
      },
      {
        role: 'user',
        content: `Sobre mim: ${about.trim() || 'criador de conteúdo de música (produção de beats).'}\n${focus ? `Quero focar em: ${focus}\n` : ''}\nMais vistos do período:\n${sample.join('\n')}`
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
    return { formats: [], ideas: [], summary: raw.slice(0, 600) }
  }
  const formats: Format[] = (j.formatos ?? []).slice(0, 6).map((f: any) => ({
    name: String(f.nome ?? ''),
    why: String(f.porque ?? ''),
    examples: (f.exemplos ?? []).slice(0, 3).map(String),
    avgViews: Number(f.media_views) || 0
  }))
  const ideas: IdeaC[] = (j.ideias ?? []).slice(0, 8).map((i: any) => ({
    kind: String(i.tipo ?? 'reels'),
    title: String(i.titulo ?? '').slice(0, 120),
    hook: String(i.gancho ?? '').slice(0, 300),
    script: (Array.isArray(i.roteiro) ? i.roteiro : []).slice(0, 8).map((x: any) => String(x).slice(0, 200)),
    caption: String(i.legenda ?? '').slice(0, 600),
    platform: String(i.plataforma ?? '').slice(0, 60),
    basedOn: String(i.baseado_em ?? '').slice(0, 80)
  }))
  return { formats, ideas, summary: String(j.resumo ?? '') }
}

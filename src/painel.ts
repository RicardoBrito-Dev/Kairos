// Dados do Painel do dia, todos grátis e sem chave:
//   Clima:     Open-Meteo
//   Cotações:  AwesomeAPI (dólar, euro, bitcoin em reais)
//   Notícias:  Google Notícias (RSS, Brasil)
//   PC:        o próprio Node (memória, processador, tempo ligado)

import { cpus, freemem, totalmem, uptime } from 'node:os'
import { geocode } from './geo.ts'

const cache = new Map<string, { at: number; value: unknown }>()
async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T
  const value = await load()
  cache.set(key, { at: Date.now(), value })
  return value
}

async function get(url: string): Promise<Response> {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Kairos/0.7' }, signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`${new URL(url).host} respondeu ${res.status}`)
  return res
}

// ---------------------------------------------------------------------------
// Clima
// ---------------------------------------------------------------------------

export const WEATHER: Record<number, [string, string]> = {
  0: ['céu limpo', '☀️'], 1: ['quase limpo', '🌤️'], 2: ['parcialmente nublado', '⛅'], 3: ['nublado', '☁️'],
  45: ['neblina', '🌫️'], 48: ['neblina', '🌫️'], 51: ['garoa fraca', '🌦️'], 53: ['garoa', '🌦️'], 55: ['garoa forte', '🌧️'],
  61: ['chuva fraca', '🌦️'], 63: ['chuva', '🌧️'], 65: ['chuva forte', '🌧️'], 80: ['pancadas de chuva', '🌦️'],
  81: ['pancadas de chuva', '🌧️'], 82: ['pancadas fortes', '⛈️'], 95: ['trovoadas', '⛈️'], 96: ['trovoadas com granizo', '⛈️'], 99: ['trovoadas com granizo', '⛈️']
}

export interface Weather {
  city: string
  now: { temp: number; feels: number; humidity: number; wind: number; desc: string; icon: string }
  days: { date: string; min: number; max: number; rain: number; desc: string; icon: string }[]
}

export function weather(cityName: string): Promise<Weather | null> {
  return cached(`weather:${cityName}`, 10 * 60_000, async () => {
    const place = await geocode(cityName)
    if (!place) return null
    const res = await get(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lng}` +
        '&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code' +
        '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&forecast_days=5&timezone=auto'
    )
    const w: any = await res.json()
    const [desc, icon] = WEATHER[w.current.weather_code] ?? ['tempo variável', '🌡️']
    return {
      city: place.name,
      now: {
        temp: Math.round(w.current.temperature_2m),
        feels: Math.round(w.current.apparent_temperature),
        humidity: Math.round(w.current.relative_humidity_2m),
        wind: Math.round(w.current.wind_speed_10m),
        desc,
        icon
      },
      days: (w.daily.time as string[]).map((date, i) => {
        const [d, ic] = WEATHER[w.daily.weather_code[i]] ?? ['tempo variável', '🌡️']
        return { date, min: Math.round(w.daily.temperature_2m_min[i]), max: Math.round(w.daily.temperature_2m_max[i]), rain: w.daily.precipitation_probability_max[i] ?? 0, desc: d, icon: ic }
      })
    }
  })
}

// ---------------------------------------------------------------------------
// Cotações
// ---------------------------------------------------------------------------

export interface Quote {
  code: string
  name: string
  value: number
  changePct: number
  high: number
  low: number
}

const PAIRS: Record<string, string> = { USDBRL: 'Dólar', EURBRL: 'Euro', BTCBRL: 'Bitcoin', ETHBRL: 'Ethereum' }

export function quotes(): Promise<Quote[]> {
  return cached('quotes', 60_000, async () => {
    const data: any = await (await get('https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL,BTC-BRL,ETH-BRL')).json()
    return Object.entries(PAIRS)
      .filter(([key]) => data[key])
      .map(([key, name]) => ({
        code: key.slice(0, 3),
        name,
        value: Number(data[key].bid),
        changePct: Number(data[key].pctChange),
        high: Number(data[key].high),
        low: Number(data[key].low)
      }))
  })
}

// ---------------------------------------------------------------------------
// Notícias
// ---------------------------------------------------------------------------

export interface News {
  title: string
  source: string
  url: string
  at: number
}

function stripXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim()
}

/** Manchetes do Brasil, ou de um assunto (busca no Google Notícias). */
export function news(topic = ''): Promise<News[]> {
  const t = topic.trim()
  return cached(`news:${t.toLowerCase()}`, 10 * 60_000, async () => {
    const url = t
      ? `https://news.google.com/rss/search?q=${encodeURIComponent(t)}&hl=pt-BR&gl=BR&ceid=BR:pt-419`
      : 'https://news.google.com/rss?hl=pt-BR&gl=BR&ceid=BR:pt-419'
    const xml = await (await get(url)).text()
    return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 15).map(([, item]) => {
      const tag = (name: string) => stripXml(item.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1] ?? '')
      const source = tag('source')
      // O título do Google vem como "Manchete - Jornal": tira o jornal do fim.
      const title = source && tag('title').endsWith(` - ${source}`) ? tag('title').slice(0, -(source.length + 3)) : tag('title')
      return { title, source, url: tag('link'), at: Date.parse(tag('pubDate')) || Date.now() }
    })
  })
}

// ---------------------------------------------------------------------------
// PC
// ---------------------------------------------------------------------------

function cpuTimes() {
  return cpus().reduce(
    (acc, c) => {
      const total = Object.values(c.times).reduce((a, b) => a + b, 0)
      return { idle: acc.idle + c.times.idle, total: acc.total + total }
    },
    { idle: 0, total: 0 }
  )
}

export interface PcStatus {
  cpuPct: number
  cpuModel: string
  cores: number
  ramUsedGb: number
  ramTotalGb: number
  ramPct: number
  uptimeH: number
}

/** Uso do processador medido em 300 ms (o Windows não tem "loadavg"). */
export async function pcStatus(): Promise<PcStatus> {
  const a = cpuTimes()
  await new Promise((r) => setTimeout(r, 300))
  const b = cpuTimes()
  const busy = 1 - (b.idle - a.idle) / Math.max(1, b.total - a.total)
  const used = totalmem() - freemem()
  return {
    cpuPct: Math.round(busy * 100),
    cpuModel: cpus()[0]?.model.trim() ?? '',
    cores: cpus().length,
    ramUsedGb: Math.round((used / 1024 ** 3) * 10) / 10,
    ramTotalGb: Math.round((totalmem() / 1024 ** 3) * 10) / 10,
    ramPct: Math.round((used / totalmem()) * 100),
    uptimeH: Math.floor(uptime() / 3600)
  }
}

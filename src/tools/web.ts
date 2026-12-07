// Internet: abrir sites e pesquisar.

import { openUrl } from '../os.ts'
import { text, tool } from './tool.ts'

export const abrirSite = tool(
  'abrir_site',
  'Abre um site no navegador. Use só quando o usuário pedir para abrir algo, nunca para responder uma pergunta.',
  { url: text('Endereço completo, ex.: https://www.youtube.com') },
  ['url'],
  async ({ url }) => {
    let address = String(url ?? '').trim()
    if (!/^https?:\/\//i.test(address)) address = `https://${address}`
    try {
      new URL(address)
    } catch {
      return `Endereço inválido: ${url}`
    }
    await openUrl(address)
    return `Abri ${address} no navegador.`
  }
)

// ---------------------------------------------------------------------------
// Pesquisa na internet, sem chave.
//
// Os buscadores grátis às vezes bloqueiam programas (devolvem um "prove que é humano").
// Por isso tenta várias fontes em ordem e usa a primeira que trouxer resultado:
//   1. DuckDuckGo (versão HTML)   2. DuckDuckGo Lite
//   3. Google Notícias (RSS)      4. Wikipédia
// ---------------------------------------------------------------------------

interface Result {
  title: string
  url: string
  snippet: string
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

function stripHtml(s: string): string {
  return s
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** O DuckDuckGo embrulha o link verdadeiro em /l/?uddg=... */
function realUrl(href: string): string {
  const wrapped = href.match(/uddg=([^&]+)/)
  const url = wrapped ? decodeURIComponent(wrapped[1]) : href.startsWith('//') ? `https:${href}` : href
  return url.replace(/&amp;/g, '&')
}

async function fetchText(url: string, init: RequestInit = {}): Promise<string> {
  const res = await fetch(url, { ...init, headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9', ...init.headers }, signal: AbortSignal.timeout(12_000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.text()
}

async function duckHtml(query: string): Promise<Result[]> {
  const html = await fetchText('https://html.duckduckgo.com/html/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ q: query, kl: 'br-pt' })
  })
  const results: Result[] = []
  const block = /<a[^>]+class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div)>/g
  for (const m of html.matchAll(block)) results.push({ title: stripHtml(m[2]), url: realUrl(m[1]), snippet: stripHtml(m[3]) })
  return results
}

async function duckLite(query: string): Promise<Result[]> {
  const html = await fetchText(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}&kl=br-pt`)
  const links = [...html.matchAll(/<a[^>]+href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/g)]
  const snippets = [...html.matchAll(/class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/g)]
  return links.map((m, i) => ({ title: stripHtml(m[2]), url: realUrl(m[1]), snippet: stripHtml(snippets[i]?.[1] ?? '') }))
}

async function googleNews(query: string): Promise<Result[]> {
  const xml = await fetchText(`https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=pt-BR&gl=BR&ceid=BR:pt-419`)
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => {
    const tag = (name: string) => stripHtml(item.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1] ?? '')
    const date = tag('pubDate')
    return {
      title: tag('title'),
      url: tag('link'),
      snippet: `Notícia de ${tag('source') || 'fonte desconhecida'}${date ? `, ${new Date(date).toLocaleDateString('pt-BR')}` : ''}`
    }
  })
}

async function wikipedia(query: string): Promise<Result[]> {
  const data = JSON.parse(
    await fetchText(`https://pt.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=4&srsearch=${encodeURIComponent(query)}`)
  )
  return (data?.query?.search ?? []).map((r: any) => ({
    title: `${r.title} (Wikipédia)`,
    url: `https://pt.wikipedia.org/wiki/${encodeURIComponent(r.title.replace(/ /g, '_'))}`,
    snippet: stripHtml(r.snippet ?? '')
  }))
}

const SOURCES: [string, (q: string) => Promise<Result[]>][] = [
  ['DuckDuckGo', duckHtml],
  ['DuckDuckGo Lite', duckLite],
  ['Google Notícias', googleNews],
  ['Wikipédia', wikipedia]
]

/** Tenta as fontes em ordem. Devolve os resultados e o que deu errado em cada uma (para depurar). */
async function search(query: string): Promise<{ results: Result[]; source?: string; problems: string[] }> {
  const problems: string[] = []
  for (const [name, source] of SOURCES) {
    try {
      const results = (await source(query)).filter((r) => r.title && /^https?:\/\//.test(r.url)).slice(0, 6)
      if (results.length) return { results, source: name, problems }
      problems.push(`${name}: nada (talvez bloqueado)`)
    } catch (e) {
      problems.push(`${name}: ${(e as Error).message}`)
    }
  }
  return { results: [], problems }
}

export const pesquisarWeb = tool(
  'pesquisar_web',
  'Pesquisa na internet. Use para fatos recentes, preços, notícias, lançamentos, "quem é", "quando é". Faça no máximo 2 buscas por pergunta.',
  { consulta: text('O que pesquisar, curto, com as palavras importantes da pergunta') },
  ['consulta'],
  async ({ consulta }) => {
    const { results, source, problems } = await search(String(consulta))
    if (!results.length) {
      if (process.env.KAIROS_DEBUG) console.log(`  [busca] ${problems.join(' | ')}`)
      return 'A pesquisa não trouxe resultados agora (os buscadores podem estar bloqueando). NÃO tente de novo: diga ao usuário que a busca falhou e responda só se tiver certeza, avisando que pode estar desatualizado.'
    }
    return `Resultados (${source}):\n` + results.map((r) => `- ${r.title} (${r.url})\n  ${r.snippet}`).join('\n')
  }
)

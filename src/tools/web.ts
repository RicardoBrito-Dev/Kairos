// Internet: abrir sites e pesquisar.

import { openUrl } from '../os.ts'
import { text, tool } from './tool.ts'
import { fetchPage, focus } from './pagina.ts'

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
// Por isso tenta mais de uma fonte:
//   1. DuckDuckGo (versão HTML)   2. DuckDuckGo Lite   3. Google Notícias (só se as outras falharem)
// Junto, sempre lê o trecho mais relevante do artigo da Wikipédia (português, depois inglês):
// as manchetes sozinhas não trazem o conteúdo, e o artigo traz.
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

/**
 * Procura o artigo na Wikipédia e devolve os trechos que mais batem com a pergunta.
 * Lê a página inteira em HTML (as tabelas, como a de vencedores, só existem nela).
 */
async function wikipediaPassage(query: string, lang: 'pt' | 'en'): Promise<Result | null> {
  const found = JSON.parse(
    await fetchText(`https://${lang}.wikipedia.org/w/api.php?format=json&formatversion=2&action=query&list=search&srlimit=1&srsearch=${encodeURIComponent(query)}`)
  )
  const title: string | undefined = found?.query?.search?.[0]?.title
  if (!title) return null
  const path = encodeURIComponent(title.replace(/ /g, '_'))
  const lines = await fetchPage(`https://${lang}.wikipedia.org/api/rest_v1/page/html/${path}`)
  if (!lines.length) return null
  return { title: `${title} (Wikipédia ${lang})`, url: `https://${lang}.wikipedia.org/wiki/${path}`, snippet: focus(lines, query, 2200) }
}

async function wikipedia(query: string): Promise<Result | null> {
  try {
    return (await wikipediaPassage(query, 'pt')) ?? (await wikipediaPassage(query, 'en'))
  } catch {
    return null
  }
}

async function firstWorking(sources: [string, (q: string) => Promise<Result[]>][], query: string, problems: string[]) {
  for (const [name, source] of sources) {
    try {
      const results = (await source(query)).filter((r) => r.title && /^https?:\/\//.test(r.url)).slice(0, 5)
      if (results.length) return { name, results }
      problems.push(`${name}: nada (talvez bloqueado)`)
    } catch (e) {
      problems.push(`${name}: ${(e as Error).message}`)
    }
  }
  return null
}

async function search(query: string): Promise<{ text: string; problems: string[] }> {
  const problems: string[] = []
  // A Wikipédia corre em paralelo com os buscadores.
  const [web, wiki] = await Promise.all([
    firstWorking([['DuckDuckGo', duckHtml], ['DuckDuckGo Lite', duckLite], ['Google Notícias', googleNews]], query, problems),
    wikipedia(query)
  ])
  const parts: string[] = []
  if (wiki) parts.push(`Artigo: ${wiki.title} (${wiki.url})\n${wiki.snippet}`)
  else problems.push('Wikipédia: nada')
  if (web) parts.push(`Resultados (${web.name}):\n` + web.results.map((r) => `- ${r.title} (${r.url})${r.snippet ? `\n  ${r.snippet}` : ''}`).join('\n'))
  return { text: parts.join('\n\n'), problems }
}

export const pesquisarWeb = tool(
  'pesquisar_web',
  'Pesquisa na internet. Use para fatos recentes, preços, notícias, lançamentos, "quem é", "quando é". Uma busca por pergunta costuma bastar; nunca repita a mesma consulta.',
  { consulta: text('O que pesquisar, curto, com as palavras importantes (ex.: "Grammy 2026 álbum do ano")') },
  ['consulta'],
  async ({ consulta }) => {
    const { text: found, problems } = await search(String(consulta))
    if (process.env.KAIROS_DEBUG) console.log(`  [busca] ${problems.join(' | ') || 'ok'}`)
    if (!found) {
      return 'A pesquisa não trouxe resultados agora (os buscadores podem estar bloqueando). NÃO tente de novo: diga ao usuário que a busca falhou e responda só se tiver certeza, avisando que pode estar desatualizado.'
    }
    return `${found}\n\nResponda com base nisso. Se o detalhe não estiver aqui, use ler_pagina num dos links; não repita a mesma busca.`
  }
)

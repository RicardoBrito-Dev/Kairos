// Ler páginas da internet: baixa o HTML, transforma em linhas de texto (tabelas incluídas)
// e pega só os trechos que interessam à pergunta, para não gastar tokens à toa.

import { normalize, text, tool } from './tool.ts'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', ndash: '–', mdash: '—', hellip: '…' }

function decode(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m)
}

/** HTML → linhas de texto. Células de tabela viram "a | b", itens de lista viram "• item". */
export function htmlToLines(html: string): string[] {
  const body = html
    // Atributos com dados internos (a Wikipédia guarda JSON com ">" dentro deles) quebram a limpeza.
    .replace(/\s(?:data-[\w-]+|typeof|about|style|class|id|rel|title|alt)\s*=\s*("[^"]*"|'[^']*')/gi, '')
    .replace(/<(script|style|noscript|svg|nav|footer|header|form)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<sup[\s\S]*?<\/sup>/gi, '') // notas de rodapé [1]
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<(br|\/p|\/div|\/tr|\/h[1-6]|\/li|\/ul|\/ol|\/table|\/caption|\/dd|\/dt)[^>]*>/gi, '\n')
    .replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, ' ')
  return decode(body)
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').replace(/(\s*\|\s*)+$/, '').trim())
    .filter((l) => l.length > 1)
}

const STOP = new Set(
  'o a os as de do da dos das e em no na nos nas um uma quem qual quais quando onde como que por para com sobre the of and in on for who what when is was ultimo ultima vencedor vencedores ganhou'.split(' ')
)

export function keywords(query: string): string[] {
  return normalize(query).split(' ').filter((w) => w.length > 1 && !STOP.has(w))
}

/**
 * Escolhe os trechos com mais palavras da pergunta, cada um com algumas linhas de contexto
 * depois (numa tabela, o nome da categoria vem numa linha e o vencedor nas seguintes).
 */
export function focus(lines: string[], query: string, maxChars = 3000): string {
  const words = keywords(query)
  const introIndex = lines.findIndex((l) => l.length > 80)
  const intro = introIndex >= 0 ? [lines[introIndex]] : []
  if (!words.length) return lines.join('\n').slice(0, maxChars)
  const scored = lines
    .map((l, i) => ({ i, score: words.filter((w) => normalize(l).includes(w)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
  const picked = new Set<number>()
  for (const { i } of scored.slice(0, 6)) for (let j = i; j < Math.min(lines.length, i + 5); j++) picked.add(j)
  picked.delete(introIndex) // o resumo do começo já entra uma vez
  const chosen = [...picked].sort((a, b) => a - b)
  // Junta os trechos, marcando os saltos com "…".
  const parts: string[] = []
  chosen.forEach((idx, k) => {
    if (k > 0 && idx !== chosen[k - 1] + 1) parts.push('…')
    parts.push(lines[idx])
  })
  return [...intro, ...parts].join('\n').slice(0, maxChars)
}

export async function fetchPage(url: string): Promise<string[]> {
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9' }, redirect: 'follow', signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`a página respondeu ${res.status}`)
  const type = res.headers.get('content-type') ?? ''
  const body = await res.text()
  return type.includes('html') || body.trimStart().startsWith('<') ? htmlToLines(body) : body.split('\n')
}

export const lerPagina = tool(
  'ler_pagina',
  'Abre uma página da internet e lê o texto dela (tabelas incluídas). Use depois de pesquisar_web para ler um dos links e achar o detalhe que faltou.',
  {
    url: text('Endereço completo da página (um dos links dos resultados)'),
    foco: text('O que procurar na página, para trazer só os trechos certos (ex.: "álbum do ano")')
  },
  ['url'],
  async ({ url, foco }) => {
    const address = String(url ?? '').trim()
    if (!/^https?:\/\//i.test(address)) return 'Endereço inválido: precisa começar com http:// ou https://'
    const lines = await fetchPage(address)
    if (!lines.length) return 'A página veio vazia (pode precisar de JavaScript ou de login).'
    return focus(lines, String(foco ?? ''), 3500)
  }
)

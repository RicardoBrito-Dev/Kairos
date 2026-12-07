// Resumo de vídeo do YouTube: pega a legenda do vídeo (a feita pelo autor ou a automática), e o
// Groq resume em português, com os pontos principais e os minutos de cada parte.
// Sem legenda (o YouTube às vezes bloqueia), resume pelo título, descrição e capítulos, avisando.

import { chat } from './groq.ts'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36'

export function videoId(input: string): string | null {
  const s = input.trim()
  if (/^[\w-]{11}$/.test(s)) return s
  const m = s.match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([\w-]{11})/)
  return m ? m[1] : null
}

/** Acha o JSON que começa logo depois de "marker" (contando chaves). */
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

interface Track {
  baseUrl: string
  languageCode: string
  kind?: string
}

function pickTrack(tracks: Track[]): Track | undefined {
  const by = (lang: string, asr: boolean) => tracks.find((t) => t.languageCode.startsWith(lang) && (t.kind === 'asr') === asr)
  return by('pt', false) ?? by('pt', true) ?? by('en', false) ?? by('en', true) ?? tracks.find((t) => t.kind !== 'asr') ?? tracks[0]
}

async function captionText(track: Track): Promise<{ text: string; lines: { t: number; s: string }[] }> {
  const url = `${track.baseUrl}${track.baseUrl.includes('fmt=') ? '' : '&fmt=json3'}`
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15_000) })
  const raw = await res.text()
  const lines: { t: number; s: string }[] = []
  if (raw.trim().startsWith('{')) {
    const j = JSON.parse(raw)
    for (const e of j.events ?? []) {
      const s = (e.segs ?? []).map((x: any) => x.utf8 ?? '').join('').replace(/\s+/g, ' ').trim()
      if (s) lines.push({ t: Math.floor((e.tStartMs ?? 0) / 1000), s })
    }
  } else {
    for (const m of raw.matchAll(/<text start="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g)) {
      const s = m[2].replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;|&gt;/g, '').replace(/<[^>]+>/g, '').trim()
      if (s) lines.push({ t: Math.floor(Number(m[1])), s })
    }
  }
  return { text: lines.map((l) => l.s).join(' '), lines }
}

/** Segundo caminho: a API interna do app Android do YouTube costuma liberar a legenda. */
async function androidTracks(id: string): Promise<Track[]> {
  const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'com.google.android.youtube/19.44.38 (Linux; U; Android 14) gzip' },
    body: JSON.stringify({ videoId: id, context: { client: { clientName: 'ANDROID', clientVersion: '19.44.38', androidSdkVersion: 34, hl: 'pt', gl: 'BR' } } }),
    signal: AbortSignal.timeout(15_000)
  })
  const j: any = await res.json().catch(() => ({}))
  return j.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

export async function summarizeVideo(input: string, focus = ''): Promise<string> {
  const id = videoId(input)
  if (!id) return 'Não reconheci o link do YouTube.'
  const html = await (
    await fetch(`https://www.youtube.com/watch?v=${id}&hl=pt-BR`, { headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9', Cookie: 'CONSENT=YES+1' }, signal: AbortSignal.timeout(15_000) })
  ).text()
  const player = jsonAfter(html, 'ytInitialPlayerResponse')
  const details = player?.videoDetails ?? {}
  const title = String(details.title ?? '')
  if (!title) return 'Não consegui abrir esse vídeo (pode ser privado, com restrição de idade ou o link está errado).'
  const author = String(details.author ?? '')
  const seconds = Number(details.lengthSeconds ?? 0)
  const description = String(details.shortDescription ?? '').slice(0, 3000)

  let transcript = { text: '', lines: [] as { t: number; s: string }[] }
  const tracks: Track[] = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []
  for (const getTracks of [async () => tracks, () => androidTracks(id)]) {
    try {
      const list = await getTracks()
      const t = pickTrack(list)
      if (!t) continue
      transcript = await captionText(t)
      if (transcript.text.length > 200) break
    } catch {
      /* tenta o próximo caminho */
    }
  }

  // O plano grátis do Groq tem limite de tokens por minuto: no máximo ~14 mil caracteres,
  // pegando trechos espalhados pelo vídeo inteiro quando a fala é longa.
  const MAX = 14_000
  let body = ''
  if (transcript.lines.length) {
    const withTime = transcript.lines.map((l) => `[${mmss(l.t)}] ${l.s}`)
    const full = withTime.join('\n')
    if (full.length <= MAX) body = full
    else {
      const parts = 8
      const per = Math.floor(MAX / parts)
      const chunk = Math.floor(withTime.length / parts)
      body = Array.from({ length: parts }, (_, i) => withTime.slice(i * chunk, (i + 1) * chunk).join('\n').slice(0, per)).join('\n[…]\n')
    }
  }

  const prompt = [
    `Vídeo: "${title}" de ${author} (${seconds ? mmss(seconds) : 'duração desconhecida'}).`,
    description ? `Descrição:\n${description}` : '',
    body ? `Transcrição (com o minuto de cada fala):\n${body}` : 'Sem transcrição disponível: resuma só pelo título e pela descrição, deixando claro que não deu para ouvir o vídeo.',
    focus ? `O usuário quer saber principalmente: ${focus}` : ''
  ]
    .filter(Boolean)
    .join('\n\n')

  const res = await chat(
    [
      {
        role: 'system',
        content:
          'Você resume vídeos em português do Brasil, em texto puro (sem Markdown, sem emojis). Formato: uma frase dizendo do que se trata; depois de 3 a 7 pontos principais, cada um numa linha começando com "- " e, quando houver, o minuto entre parênteses; no fim, uma linha "Vale ver se:" dizendo para quem o vídeo é útil. Para tutoriais (produção musical, programação), destaque as técnicas, plugins, configurações e números exatos citados. Não invente o que não está no material.'
      },
      { role: 'user', content: prompt }
    ],
    [],
    { model: 'openai/gpt-oss-120b' }
  )
  const summary = String(res.content ?? '').trim()
  return `${title} — ${author}${seconds ? ` (${mmss(seconds)})` : ''}\n${body ? '' : '(Sem legenda disponível: resumo só pelo título e descrição.)\n'}${summary}`
}

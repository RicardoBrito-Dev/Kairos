// Lives do YouTube como câmeras ao vivo do mundo (vídeo de verdade, diferente das fotos do Windy).
// Usa a API de dados do YouTube: chave grátis no Google Cloud (YouTube Data API v3), no .env como
// YOUTUBE_KEY. A cota grátis é de 10.000 unidades por dia e cada busca gasta 100: as buscas ficam
// guardadas por 30 min para render bastante.

import type { Camera } from './cameras.ts'

export const youtubeKey = (): string => process.env.YOUTUBE_KEY?.trim() ?? ''

const cache = new Map<string, { at: number; value: Camera[] }>()

const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')

/** Lives ao vivo agora que batem com o lugar ("live cam Tóquio", "câmera ao vivo Copacabana"). */
export async function liveCams(place: string): Promise<Camera[]> {
  const key = youtubeKey()
  if (!key) throw new Error('Para vídeo ao vivo do mundo, falta a chave grátis do YouTube (YOUTUBE_KEY no .env).')
  const where = place.trim()
  const id = where.toLowerCase()
  const hit = cache.get(id)
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.value
  const q = where ? `${where} live cam | câmera ao vivo | webcam` : 'live cam 24/7 city webcam'
  const params = new URLSearchParams({
    part: 'snippet',
    type: 'video',
    eventType: 'live',
    videoEmbeddable: 'true',
    maxResults: '24',
    q,
    key
  })
  const res = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`, { signal: AbortSignal.timeout(15_000) })
  if (res.status === 403) {
    const data: any = await res.json().catch(() => ({}))
    const reason = data?.error?.errors?.[0]?.reason ?? ''
    throw new Error(reason === 'quotaExceeded' ? 'a cota diária grátis do YouTube acabou (volta amanhã)' : 'o YouTube recusou a chave (confira YOUTUBE_KEY e se a "YouTube Data API v3" está ativada)')
  }
  if (!res.ok) throw new Error(`o YouTube respondeu ${res.status}`)
  const data: any = await res.json()
  // Só o que o título diz ser câmera; tira música, games, rádio e jornal (que também usam "24/7" e "ao vivo").
  const looksLikeCam = /\bcam\b|cams\b|câmera|camera|webcam|live view|vista ao vivo|crossing|praia|beach|street view/i
  const notCam = /lofi|lo-fi|music|música|musica|radio|rádio|beats|game|gameplay|jogo|news|notícias|noticias|jornal|podcast|missa|culto|church|igreja|stream de/i
  const value: Camera[] = (data.items ?? [])
    .filter((it: any) => {
      const title = decode(String(it.snippet?.title ?? ''))
      return it.id?.videoId && looksLikeCam.test(title) && !notCam.test(title)
    })
    .map((it: any) => ({
      id: `yt-${it.id.videoId}`,
      name: decode(String(it.snippet.title)).replace(/\s+/g, ' ').trim(),
      city: decode(String(it.snippet.channelTitle ?? '')),
      source: 'YouTube',
      kind: 'youtube' as const,
      url: it.id.videoId,
      snapshot: it.snippet.thumbnails?.high?.url ?? it.snippet.thumbnails?.medium?.url,
      link: `https://www.youtube.com/watch?v=${it.id.videoId}`
    }))
  cache.set(id, { at: Date.now(), value })
  return value
}

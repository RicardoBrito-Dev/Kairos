// Câmeras ao vivo para a aba Câmeras e a ferramenta cameras.
//
// Fontes:
//   Censanet: câmeras públicas de Campos dos Goytacazes (lista do site + vídeo MJPEG do ZoneMinder).
//             A senha de acesso do vídeo muda de tempos em tempos, por isso a lista é relida a cada 10 min.
//   Minhas câmeras: links que o usuário cola (live do YouTube, MJPEG, foto JPG, HLS .m3u8),
//             guardados em cameras.json na pasta de dados do Kairos.

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir } from './memory.ts'

export type CameraKind = 'mjpeg' | 'image' | 'youtube' | 'hls'

export interface Camera {
  id: string
  name: string
  city: string
  source: string
  kind: CameraKind
  /** Vídeo ao vivo (ou a foto, no tipo image). */
  url: string
  /** Foto parada, leve, para o mosaico (quando a fonte tem). */
  snapshot?: string
  lat?: number
  lng?: number
  /** Player ao vivo ou timelapse (Windy), para a tela grande. */
  player?: string
  /** Página da câmera na fonte (crédito). */
  link?: string
  /** Só para as do Windy: true quando a câmera tem vídeo ao vivo (a maioria é foto). */
  isLive?: boolean
}

// ---------------------------------------------------------------------------
// Censanet (Campos dos Goytacazes)
// ---------------------------------------------------------------------------

const CENSANET_API = 'https://cameras.censanet.net.br/api/cameras.php'
const CENSANET_ZM = 'https://zm01.censanet.net.br/cgi-bin/zms'
let censanetCache: { at: number; list: Camera[] } | null = null

/** O "fetch failed" do Node esconde o motivo: ele fica em error.cause. */
function reason(e: unknown): string {
  const err = e as Error & { cause?: { code?: string; message?: string } }
  const code = err.cause?.code ?? ''
  const why: Record<string, string> = {
    ENOTFOUND: 'endereço não encontrado (DNS)',
    ECONNREFUSED: 'conexão recusada',
    ECONNRESET: 'conexão cortada',
    ETIMEDOUT: 'sem resposta',
    UND_ERR_CONNECT_TIMEOUT: 'sem resposta',
    TimeoutError: 'sem resposta em 15 s'
  }
  return why[code] ?? why[err.name] ?? (code ? `${code}${err.cause?.message ? `: ${err.cause.message}` : ''}` : err.cause?.message ?? err.message)
}

const isTlsError = (e: unknown): boolean => /CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)/i.test(String((e as any)?.cause?.code ?? (e as any)?.cause?.message ?? ''))

async function censanetList(): Promise<any[]> {
  const get = (url: string) => fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
  let res: Response
  try {
    res = await get(CENSANET_API)
  } catch (e) {
    // O Node é mais exigente com certificados que o navegador (não completa a cadeia sozinho).
    // A lista é pública e sem senha do usuário: se o problema for o certificado, tenta sem HTTPS.
    if (!isTlsError(e)) throw new Error(`Censanet: ${reason(e)}`)
    try {
      res = await get(CENSANET_API.replace('https://', 'http://'))
    } catch (e2) {
      throw new Error(`Censanet: certificado recusado e sem resposta por http (${reason(e2)})`)
    }
  }
  if (!res.ok) throw new Error(`Censanet respondeu ${res.status}`)
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('Censanet mudou o formato da lista (não veio JSON)')
  }
}

export async function censanet(): Promise<Camera[]> {
  if (censanetCache && Date.now() - censanetCache.at < 10 * 60_000) return censanetCache.list
  let rows: any[]
  try {
    rows = await censanetList()
  } catch (e) {
    // Uma segunda tentativa resolve a maioria das falhas passageiras.
    await new Promise((r) => setTimeout(r, 1500))
    rows = await censanetList().catch(() => {
      throw e
    })
  }
  const list = rows
    .filter((c) => !c.Manutencao && c.Monitor != null && c.Hash)
    .map((c) => ({
      id: `censanet-${c.Idcamera}`,
      name: String(c.Nome ?? 'Câmera').trim(),
      city: 'Campos dos Goytacazes',
      source: 'Censanet',
      kind: 'mjpeg' as const,
      url: `${CENSANET_ZM}?mode=jpeg&monitor=${c.Monitor}&maxfps=5&auth=${c.Hash}`,
      snapshot: `${CENSANET_ZM}?mode=single&monitor=${c.Monitor}&auth=${c.Hash}`,
      lat: Number(c.Googlex) || undefined,
      lng: Number(c.Googley) || undefined
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  censanetCache = { at: Date.now(), list }
  return list
}

// ---------------------------------------------------------------------------
// Minhas câmeras
// ---------------------------------------------------------------------------

function userFile(): string {
  const dir = dataDir()
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return join(dir, 'cameras.json')
}

export function userCameras(): Camera[] {
  try {
    const list = JSON.parse(readFileSync(userFile(), 'utf-8'))
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

const YT = /(?:youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?(?:.*&)?v=|live\/|shorts\/)|youtu\.be\/)([\w-]{11})/

/** Descobre o tipo pelo endereço. */
export function kindOf(url: string): { kind: CameraKind; url: string } {
  const yt = url.match(YT)
  if (yt) return { kind: 'youtube', url: yt[1] }
  if (/\.m3u8(\?|$)/i.test(url)) return { kind: 'hls', url }
  if (/\.(jpe?g|png|webp)(\?|$)|snapshot|mode=single|image\.php/i.test(url)) return { kind: 'image', url }
  return { kind: 'mjpeg', url }
}

export function addUserCamera(name: string, rawUrl: string, city = ''): Camera {
  const url = rawUrl.trim()
  if (!/^https?:\/\/[^\s]+$/i.test(url)) throw new Error('o link precisa começar com http:// ou https://')
  const { kind, url: target } = kindOf(url)
  const cam: Camera = {
    id: `minha-${randomUUID().slice(0, 8)}`,
    name: name.trim().slice(0, 80) || (kind === 'youtube' ? 'Live do YouTube' : 'Minha câmera'),
    city: city.trim().slice(0, 60),
    source: 'Minhas câmeras',
    kind,
    url: target
  }
  writeFileSync(userFile(), JSON.stringify([...userCameras(), cam], null, 2), 'utf-8')
  return cam
}

export function removeUserCamera(id: string): boolean {
  const list = userCameras()
  const next = list.filter((c) => c.id !== id)
  writeFileSync(userFile(), JSON.stringify(next, null, 2), 'utf-8')
  return next.length !== list.length
}

// ---------------------------------------------------------------------------

export interface CameraGroup {
  key: string
  label: string
  cameras: Camera[]
  error?: string
}

/** Todas as câmeras, por grupo. Se uma fonte falhar, as outras aparecem. */
export async function allCameras(refresh = false): Promise<CameraGroup[]> {
  if (refresh) censanetCache = null
  const groups: CameraGroup[] = []
  try {
    groups.push({ key: 'campos', label: 'Campos dos Goytacazes', cameras: await censanet() })
  } catch (e) {
    groups.push({ key: 'campos', label: 'Campos dos Goytacazes', cameras: [], error: (e as Error).message })
  }
  groups.push({ key: 'minhas', label: 'Minhas câmeras', cameras: userCameras() })
  return groups
}

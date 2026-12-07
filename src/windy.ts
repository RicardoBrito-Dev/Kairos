// Câmeras do mundo todo pelo Windy Webcams (API v3). Chave grátis em api.windy.com/keys,
// no .env como WINDY_KEY. No plano grátis, os links das imagens vencem em 10 minutos:
// por isso a lista é guardada por só 8 minutos e pedida de novo depois.

import type { Camera } from './cameras.ts'
import { geocode } from './geo.ts'

const API = 'https://api.windy.com/webcams/api/v3/webcams'

export const windyKey = (): string => process.env.WINDY_KEY?.trim() ?? ''

export class NoWindyKey extends Error {
  constructor() {
    super('Falta a chave grátis do Windy: crie em api.windy.com/keys (Webcams API) e coloque WINDY_KEY=... no .env.')
  }
}

const cache = new Map<string, { at: number; value: WorldCams }>()

export interface WorldCams {
  cameras: Camera[]
  total: number
  /** Onde foi a busca, em palavras ("Japão", "perto de Paris", "mais vistas do mundo"). */
  where: string
}

function toCamera(w: any): Camera | null {
  const loc = w.location ?? {}
  const img = w.images?.current?.preview ?? w.images?.current?.thumbnail ?? w.images?.daylight?.preview
  if (!img || typeof loc.latitude !== 'number') return null
  const player = w.player?.live || w.player?.day || ''
  return {
    id: `windy-${w.webcamId}`,
    name: String(w.title ?? 'Câmera').replace(/\s+/g, ' ').trim(),
    city: [loc.city, loc.country].filter(Boolean).join(', '),
    source: 'Windy',
    kind: 'image',
    url: img,
    snapshot: img,
    player: player || undefined,
    isLive: Boolean(w.player?.live),
    lat: loc.latitude,
    lng: loc.longitude,
    link: w.urls?.detail
  }
}

async function query(params: Record<string, string>, where: string): Promise<WorldCams> {
  const key = windyKey()
  if (!key) throw new NoWindyKey()
  const qs = new URLSearchParams({ lang: 'pt', limit: '50', include: 'images,location,player,urls', ...params })
  const id = qs.toString()
  const hit = cache.get(id)
  if (hit && Date.now() - hit.at < 8 * 60_000) return hit.value
  const res = await fetch(`${API}?${qs}`, { headers: { 'x-windy-api-key': key }, signal: AbortSignal.timeout(15_000) })
  if (res.status === 401 || res.status === 403) throw new Error('o Windy recusou a chave (confira WINDY_KEY no .env)')
  if (!res.ok) throw new Error(`o Windy respondeu ${res.status}`)
  const data: any = await res.json()
  const value = {
    cameras: (data.webcams ?? []).filter((w: any) => w.status !== 'inactive').map(toCamera).filter(Boolean) as Camera[],
    total: Number(data.total) || 0,
    where
  }
  cache.set(id, { at: Date.now(), value })
  return value
}

/** As mais vistas do mundo. */
export const popularCams = () => query({ sortKey: 'popularity', sortDirection: 'desc' }, 'as mais vistas do mundo')

/** Em volta de um ponto (raio em km, até 250). */
export const camsNear = (lat: number, lng: number, km = 100, where = 'perto do ponto escolhido') =>
  query({ nearby: `${lat.toFixed(4)},${lng.toFixed(4)},${Math.min(250, Math.max(1, Math.round(km)))}`, sortKey: 'popularity', sortDirection: 'desc' }, where)

/** De um país, pelo código (JP, FR, US…). */
export const camsInCountry = (code: string, name: string) => query({ countries: code.toUpperCase(), sortKey: 'popularity', sortDirection: 'desc' }, name)

/** Por nome de lugar: país inteiro ou cidade (num raio de 40 km). */
export async function camsForPlace(name: string): Promise<WorldCams> {
  const place = await geocode(name)
  if (!place) throw new Error(`não encontrei o lugar "${name}"`)
  if (place.isCountry && place.countryCode) return camsInCountry(place.countryCode, place.name)
  return camsNear(place.lat, place.lng, 40, `perto de ${place.name}`)
}

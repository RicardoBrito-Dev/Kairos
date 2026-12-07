// Encomendas: guarda os códigos de rastreio e, com a chave grátis do 17TRACK (KAIROS_17TRACK no
// .env, 100 encomendas por mês de graça), confere sozinho a cada 2 h e avisa quando o status muda.
// Funciona com Correios, Jadlog, Loggi, AliExpress/Cainiao, Shopee e mais de 3.000 transportadoras.
// Sem a chave, o Kairos guarda a lista e abre o rastreio no site.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir } from './memory.ts'
import { notify } from './reminders.ts'
import { emitUi } from './ui.ts'

export interface TrackEvent {
  at: string
  text: string
  where: string
}

export interface Package {
  code: string
  name: string
  added: number
  /** NotFound, InfoReceived, InTransit, AvailableForPickup, OutForDelivery, DeliveryFailure, Delivered, Exception, Expired */
  status: string
  carrier?: string
  last?: TrackEvent
  events: TrackEvent[]
  checked?: number
  error?: string
}

const FILE = () => join(dataDir(), 'encomendas.json')
function load(): Package[] {
  try {
    const list = JSON.parse(readFileSync(FILE(), 'utf-8'))
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}
function save(list: Package[]): void {
  if (!existsSync(dataDir())) mkdirSync(dataDir(), { recursive: true })
  writeFileSync(FILE(), JSON.stringify(list, null, 2), 'utf-8')
}

export const STATUS_PT: Record<string, string> = {
  NotFound: 'ainda sem informação',
  InfoReceived: 'etiqueta criada (aguardando postagem)',
  InTransit: 'em trânsito',
  AvailableForPickup: 'aguardando retirada',
  OutForDelivery: 'saiu para entrega',
  DeliveryFailure: 'tentativa de entrega sem sucesso',
  Delivered: 'entregue',
  Exception: 'problema na entrega',
  Expired: 'rastreio expirado',
  Pending: 'aguardando a primeira consulta'
}

export const apiKey = () => process.env.KAIROS_17TRACK?.trim() || ''
export const trackUrl = (code: string) => (/^[A-Z]{2}\d{9}[A-Z]{2}$/.test(code) && code.endsWith('BR') ? `https://rastreamento.correios.com.br/app/index.php?objetos=${code}` : `https://t.17track.net/pt#nums=${code}`)

export function cleanCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 40)
}

export const listPackages = (): Package[] => load()

async function api(path: string, body: unknown): Promise<any> {
  const res = await fetch(`https://api.17track.net/track/v2.2/${path}`, {
    method: 'POST',
    headers: { '17token': apiKey(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000)
  })
  if (res.status === 401) throw new Error('a chave do 17TRACK (KAIROS_17TRACK) não foi aceita')
  if (!res.ok) throw new Error(`o 17TRACK respondeu ${res.status}`)
  const j = await res.json()
  if (j.code !== 0) throw new Error(`o 17TRACK recusou (código ${j.code})`)
  return j.data ?? {}
}

export async function addPackage(codeIn: string, name: string): Promise<Package> {
  const code = cleanCode(codeIn)
  if (code.length < 8) throw new Error('Código de rastreio inválido.')
  const list = load()
  let p = list.find((x) => x.code === code)
  if (p) {
    if (name) p.name = name.slice(0, 60)
  } else {
    p = { code, name: name.slice(0, 60) || code, added: Date.now(), status: 'Pending', events: [] }
    list.push(p)
  }
  save(list)
  if (apiKey()) {
    try {
      const r = await api('register', [{ number: code }])
      const rej = r.rejected?.[0]
      // -18019901: já estava cadastrado (tudo bem).
      if (rej && rej.error?.code !== -18019901) p.error = rej.error?.message ?? 'não aceito'
      await refreshPackages([code]).catch(() => {})
    } catch (e) {
      p.error = (e as Error).message
      save(list.map((x) => (x.code === code ? p! : x)))
    }
  }
  emitUi({ tab: '', packages: 'changed' })
  return load().find((x) => x.code === code) ?? p
}

export function removePackages(query: string): Package[] {
  const q = query.trim().toLowerCase()
  const list = load()
  const gone = list.filter((p) => p.code.toLowerCase() === cleanCode(q).toLowerCase() || (q.length >= 3 && p.name.toLowerCase().includes(q)))
  save(list.filter((p) => !gone.includes(p)))
  if (gone.length) {
    emitUi({ tab: '', packages: 'changed' })
    if (apiKey()) void api('stoptrack', gone.map((p) => ({ number: p.code }))).catch(() => {})
  }
  return gone
}

function readEvent(e: any): TrackEvent {
  const where = [e?.location, e?.address?.city, e?.address?.state].find((x) => typeof x === 'string' && x.trim()) ?? ''
  return { at: String(e?.time_iso ?? e?.time_utc ?? ''), text: String(e?.description ?? '').trim(), where: String(where).trim() }
}

/** Consulta o 17TRACK (não gasta a cota: só o cadastro gasta). Avisa o que mudou. */
export async function refreshPackages(codes?: string[]): Promise<Package[]> {
  if (!apiKey()) return load()
  const list = load()
  const targets = list.filter((p) => (codes ? codes.includes(p.code) : p.status !== 'Delivered'))
  for (let i = 0; i < targets.length; i += 40) {
    const chunk = targets.slice(i, i + 40)
    const data = await api('gettrackinfo', chunk.map((p) => ({ number: p.code })))
    for (const item of data.accepted ?? []) {
      const p = list.find((x) => x.code === String(item.number))
      if (!p) continue
      const info = item.track_info ?? {}
      const before = p.status
      const beforeLast = p.last?.text
      p.status = String(info.latest_status?.status ?? p.status ?? 'NotFound')
      p.carrier = info.tracking?.providers?.[0]?.provider?.name ?? p.carrier
      p.events = (info.tracking?.providers?.[0]?.events ?? []).slice(0, 30).map(readEvent)
      p.last = info.latest_event ? readEvent(info.latest_event) : p.events[0]
      p.checked = Date.now()
      p.error = undefined
      const changed = before !== 'Pending' && (before !== p.status || (p.last?.text && p.last.text !== beforeLast))
      if (changed) {
        const status = STATUS_PT[p.status] ?? p.status
        notify(`📦 ${p.name}`, `${status[0].toUpperCase()}${status.slice(1)}${p.last?.text ? `: ${p.last.text}` : ''}${p.last?.where ? ` (${p.last.where})` : ''}`, { kind: 'encomenda' })
      }
    }
    for (const item of data.rejected ?? []) {
      const p = list.find((x) => x.code === String(item.number))
      if (p) p.error = item.error?.message ?? 'não encontrado'
    }
  }
  save(list)
  emitUi({ tab: '', packages: 'changed' })
  return list
}

export function describePackage(p: Package): string {
  const status = STATUS_PT[p.status] ?? p.status
  const when = p.last?.at ? new Date(p.last.at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''
  return `${p.name} (${p.code}${p.carrier ? `, ${p.carrier}` : ''}): ${status}${p.last?.text ? ` — ${p.last.text}${p.last.where ? `, ${p.last.where}` : ''}${when ? ` em ${when}` : ''}` : ''}${p.error ? ` [${p.error}]` : ''}`
}

let clock: NodeJS.Timeout | null = null
export function startPackages(): void {
  if (clock || !apiKey()) return
  // Primeira conferida 1 min depois de abrir, depois de 2 em 2 horas.
  setTimeout(() => void refreshPackages().catch(() => {}), 60_000).unref?.()
  clock = setInterval(() => void refreshPackages().catch(() => {}), 2 * 3_600_000)
  clock.unref?.()
}

// Modo celular: um segundo endereço do Kairos, aberto na rede (Wi-Fi de casa ou Tailscale),
// que só existe quando é ligado no PC.
//
// Segurança: na rede, ninguém entra sem parear. O PC mostra um QR code com um código de
// pareamento; o celular que abre esse link ganha uma sessão (cookie) que vale 30 dias.
// "Desconectar celulares" troca o código e derruba todas as sessões.

import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage } from 'node:http'
import { dataDir } from './memory.ts'

export const LAN_PORT = Number(process.env.KAIROS_CELULAR_PORTA) || 3738
const COOKIE = 'kairos_s'
const SESSION_DAYS = 30

let pairingCode = randomBytes(16).toString('hex')

interface Session {
  id: string
  at: number
  device: string
}

const file = () => join(dataDir(), 'celulares.json')

function loadSessions(): Session[] {
  try {
    if (!existsSync(file())) return []
    const list: Session[] = JSON.parse(readFileSync(file(), 'utf-8'))
    return list.filter((s) => Date.now() - s.at < SESSION_DAYS * 86400_000)
  } catch {
    return []
  }
}

function saveSessions(list: Session[]): void {
  try {
    writeFileSync(file(), JSON.stringify(list, null, 2), 'utf-8')
  } catch {
    /* sem disco: as sessões valem até fechar o Kairos */
  }
}

let sessions = loadSessions()

export const currentCode = (): string => pairingCode

/** Pareamento: código certo cria uma sessão nova e devolve o cookie para o celular guardar. */
export function pair(code: string, req: IncomingMessage): string | null {
  if (!code || code !== pairingCode) return null
  const ua = String(req.headers['user-agent'] ?? '')
  const device = /android/i.test(ua) ? 'Android' : /iphone|ipad/i.test(ua) ? 'iPhone' : /windows/i.test(ua) ? 'Windows' : 'Navegador'
  const session: Session = { id: randomBytes(24).toString('hex'), at: Date.now(), device }
  sessions = [...sessions, session].slice(-10)
  saveSessions(sessions)
  // Lax (e não Strict): o link do QR é aberto pelo app da câmera, e no Strict o navegador não manda
  // o cookie nessa primeira abertura. Lax ainda bloqueia envios vindos de outros sites (POST etc.).
  return `${COOKIE}=${session.id}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}`
}

/** Sessão para um aparelho que provou quem é de outro jeito (o app da TV, com a chave dele).
 *  Troca a sessão antiga do mesmo aparelho, para não empurrar os celulares para fora. */
export function pairTrusted(device: string): string {
  const session: Session = { id: randomBytes(24).toString('hex'), at: Date.now(), device }
  sessions = [...sessions.filter((s) => s.device !== device), session].slice(-10)
  saveSessions(sessions)
  return `${COOKIE}=${session.id}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}`
}

/** O pedido vem de um celular pareado? */
export function isPaired(req: IncomingMessage): boolean {
  const cookie = String(req.headers.cookie ?? '')
  const id = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]+)`))?.[1]
  return Boolean(id && sessions.some((s) => s.id === id))
}

/** Troca o código e derruba todos os celulares conectados. */
export function disconnectAll(): void {
  pairingCode = randomBytes(16).toString('hex')
  sessions = []
  saveSessions(sessions)
}

export const devices = (): { device: string; since: number }[] => sessions.map((s) => ({ device: s.device, since: s.at }))

/** Endereços deste PC na rede: o Wi-Fi/cabo de casa e o do Tailscale (100.64.0.0/10), se tiver. */
export function lanAddresses(): { ip: string; kind: 'wifi' | 'tailscale' | 'outra' }[] {
  const out: { ip: string; kind: 'wifi' | 'tailscale' | 'outra' }[] = []
  for (const [name, list] of Object.entries(networkInterfaces()))
    for (const net of list ?? []) {
      if (net.family !== 'IPv4' || net.internal) continue
      const [a, b] = net.address.split('.').map(Number)
      const tailscale = (a === 100 && b >= 64 && b <= 127) || /tailscale/i.test(name)
      const privateLan = a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)
      // Redes de máquinas virtuais (Hyper-V, WSL, VirtualBox) não servem para o celular.
      if (/vethernet|wsl|virtualbox|vmware|hyper-v/i.test(name)) continue
      out.push({ ip: net.address, kind: tailscale ? 'tailscale' : privateLan ? 'wifi' : 'outra' })
    }
  const order = { wifi: 0, tailscale: 1, outra: 2 }
  return out.sort((x, y) => order[x.kind] - order[y.kind])
}

/** Página para quem chega pela rede sem estar pareado. */
export const notPairedPage = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kairos</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#05080f;color:#dbe7f5;font:16px 'Segoe UI',system-ui,sans-serif;text-align:center;padding:24px}b{color:#38e1ff;letter-spacing:.3em}p{color:#7f93ab;line-height:1.6;max-width:340px}</style></head>
<body><div><b>KAIROS</b><p>Este aparelho ainda não está conectado.<br>No PC, abra o Kairos, clique em <strong>📱 Celular</strong> e escaneie o QR code com a câmera.</p></div></body></html>`

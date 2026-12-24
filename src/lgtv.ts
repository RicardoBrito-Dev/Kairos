// Controle da TV LG (webOS) pela rede de casa: o mesmo protocolo (SSAP) do app LG ThinQ / controle
// pelo celular. Na TV precisa estar ligado: "LG Connect Apps" e, para ligar pelo Kairos, "Ligar com
// Wi-Fi" (ou "Ligar via rede"/"Mobile TV On").
//
// Primeira vez: o Kairos acha a TV na rede (SSDP), a TV mostra um aviso pedindo para permitir e,
// ao aceitar no controle, ela devolve uma chave que fica em tv-lg.json (pasta de dados do Kairos).
// O pedido de registro (manifesto e assinatura) é o público usado por apps de controle da LG;
// copiado da biblioteca aiowebostv (Apache 2.0, github.com/home-assistant-libs/aiowebostv).

import { createSocket } from 'node:dgram'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { networkInterfaces } from 'node:os'
import { dataDir } from './memory.ts'
import { isWindows, run } from './os.ts'
import { openSocket, type MiniSocket } from './ws.ts'
import { connect as netConnect } from 'node:net'

const SIGNATURE =
  'eyJhbGdvcml0aG0iOiJSU0EtU0hBMjU2Iiwia2V5SWQiOiJ0ZXN0LXNpZ25pbmctY2VydCIsInNpZ25hdHVyZVZlcnNpb24iOjF9.hrVRgjCwXVvE2OOSpDZ58hR' +
  '+59aFNwYDyjQgKk3auukd7pcegmE2CzPCa0bJ0ZsRAcKkCTJrWo5iDzNhMBWRyaMOv5zWSrthlf7G128qvIlpMT0YNY+n/FaOHE73uLrS/g7swl3/qH/BGFG2Hu4' +
  'RlL48eb3lLKqTt2xKHdCs6Cd4RMfJPYnzgvI4BNrFUKsjkcu+WD4OO2A27Pq1n50cMchmcaXadJhGrOqH5YmHdOCj5NSHzJYrsW0HPlpuAx/ECMeIZYDh6RMqaFM' +
  '2DXzdKX9NmmyqzJ3o/0lkk/N97gfVRLW5hA29yeAwaCViZNCP8iC9aO0q9fQojoa7NQnAtw=='

const PERMISSIONS = [
  'LAUNCH', 'LAUNCH_WEBAPP', 'APP_TO_APP', 'CLOSE', 'TEST_OPEN', 'TEST_PROTECTED', 'CONTROL_AUDIO', 'CONTROL_DISPLAY',
  'CONTROL_INPUT_JOYSTICK', 'CONTROL_INPUT_MEDIA_RECORDING', 'CONTROL_INPUT_MEDIA_PLAYBACK', 'CONTROL_INPUT_TV', 'CONTROL_POWER',
  'CONTROL_TV_SCREEN', 'READ_APP_STATUS', 'READ_CURRENT_CHANNEL', 'READ_INPUT_DEVICE_LIST', 'READ_NETWORK_STATE', 'READ_RUNNING_APPS',
  'READ_TV_CHANNEL_LIST', 'WRITE_NOTIFICATION_TOAST', 'READ_POWER_STATE', 'READ_COUNTRY_INFO', 'CONTROL_INPUT_TEXT',
  'CONTROL_MOUSE_AND_KEYBOARD', 'READ_INSTALLED_APPS', 'READ_SETTINGS'
]
const SIGNED_PERMISSIONS = [
  'TEST_SECURE', 'CONTROL_INPUT_TEXT', 'CONTROL_MOUSE_AND_KEYBOARD', 'READ_INSTALLED_APPS', 'READ_LGE_SDX', 'READ_NOTIFICATIONS',
  'SEARCH', 'WRITE_SETTINGS', 'WRITE_NOTIFICATION_ALERT', 'CONTROL_POWER', 'READ_CURRENT_CHANNEL', 'READ_RUNNING_APPS',
  'READ_UPDATE_INFO', 'UPDATE_FROM_REMOTE_APP', 'READ_LGE_TV_INPUT_EVENTS', 'READ_TV_CURRENT_TIME'
]

function registration(clientKey: string | undefined, signed: boolean): object {
  const manifest: Record<string, unknown> = signed
    ? {
        appVersion: '1.1',
        manifestVersion: 1,
        permissions: PERMISSIONS,
        signatures: [{ signature: SIGNATURE, signatureVersion: 1 }],
        signed: {
          appId: 'com.lge.test',
          created: '20140509',
          localizedAppNames: { '': 'LG Remote App', 'ko-KR': '리모컨 앱', 'zxx-XX': 'ЛГ Rэмotэ AПП' },
          localizedVendorNames: { '': 'LG Electronics' },
          permissions: SIGNED_PERMISSIONS,
          serial: '2f930e2d2cfe083771f68e4fe7bb07',
          vendorId: 'com.lge'
        }
      }
    : // Firmwares mais novos recusam a assinatura: vai sem ela, com todas as permissões juntas.
      { appVersion: '1.1', manifestVersion: 1, permissions: [...new Set([...PERMISSIONS, ...SIGNED_PERMISSIONS])].sort() }
  return { type: 'register', id: 'register_0', payload: { forcePairing: false, pairingType: 'PROMPT', manifest, 'client-key': clientKey || undefined } }
}

// ---------------------------------------------------------------------------
// Configuração guardada
// ---------------------------------------------------------------------------

interface Saved {
  ip?: string
  mac?: string
  clientKey?: string
  name?: string
  /** Última porta que funcionou: 3001 (segura) ou 3000. */
  secure?: boolean
}

const FILE = () => join(dataDir(), 'tv-lg.json')
function load(): Saved {
  try {
    return JSON.parse(readFileSync(FILE(), 'utf-8'))
  } catch {
    return {}
  }
}
function save(s: Saved): void {
  if (!existsSync(dataDir())) mkdirSync(dataDir(), { recursive: true })
  writeFileSync(FILE(), JSON.stringify(s, null, 2), 'utf-8')
}

export function savedTv(): Saved {
  const s = load()
  const ip = process.env.KAIROS_TV_IP?.trim() || s.ip
  const mac = process.env.KAIROS_TV_MAC?.trim() || s.mac
  return { ...s, ip, mac }
}

// ---------------------------------------------------------------------------
// Achar a TV na rede (SSDP)
// ---------------------------------------------------------------------------

/** Endereços IPv4 da rede de casa (sem Tailscale, VPNs e adaptadores virtuais). */
export function homeAddresses(): { address: string; netmask: string }[] {
  const out: { address: string; netmask: string }[] = []
  for (const [name, list] of Object.entries(networkInterfaces()))
    for (const a of list ?? [])
      if (a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address) && !/tailscale|vethernet|virtualbox|vmware|hyper-v|wsl|radmin|zerotier|hamachi|vpn/i.test(name))
        out.push({ address: a.address, netmask: a.netmask })
  return out
}

/**
 * Acha TVs LG: pergunta por SSDP em cada placa de rede de casa (no Windows, com Tailscale ou
 * VPN instalados, a pergunta saía pela placa errada) e, se ninguém responder, testa as portas
 * da TV (3001/3000) em cada endereço da rede.
 */
export async function discover(waitMs = 3000): Promise<{ ip: string; name: string }[]> {
  const viaSsdp = await ssdp(waitMs)
  if (viaSsdp.length) return viaSsdp
  return sweep()
}

function ssdp(waitMs: number): Promise<{ ip: string; name: string }[]> {
  const found = new Map<string, string>()
  const query = (st: string) =>
    Buffer.from(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${st}\r\n\r\n`)
  const addrs = homeAddresses().map((a) => a.address)
  const binds = addrs.length ? addrs : ['0.0.0.0']
  return new Promise((resolve) => {
    const socks = binds.map((addr) => {
      const sock = createSocket({ type: 'udp4', reuseAddr: true })
      sock.on('error', () => {})
      sock.on('message', (msg, rinfo) => {
        const text = msg.toString('latin1')
        if (/webos-second-screen|webOS|LG Smart|LGE|\bLG\b/i.test(text)) found.set(rinfo.address, text.match(/^SERVER:\s*(.+)$/im)?.[1]?.trim() ?? 'TV LG')
      })
      sock.bind(0, addr === '0.0.0.0' ? undefined : addr, () => {
        try {
          if (addr !== '0.0.0.0') sock.setMulticastInterface(addr)
        } catch {
          /* sem multicast nessa placa */
        }
        for (let i = 0; i < 3; i++)
          setTimeout(() => {
            for (const st of ['urn:lge-com:service:webos-second-screen:1', 'urn:schemas-upnp-org:device:MediaRenderer:1'])
              sock.send(query(st), 1900, '239.255.255.250', () => {})
          }, i * 300)
      })
      return sock
    })
    setTimeout(() => {
      for (const s of socks)
        try {
          s.close()
        } catch {
          /* já fechado */
        }
      resolve([...found].map(([ip, name]) => ({ ip, name })))
    }, waitMs)
  })
}

/** Testa as portas 3001/3000 em todos os endereços da rede de casa (/24), 48 de cada vez. */
export async function sweep(bases?: string[]): Promise<{ ip: string; name: string }[]> {
  const nets = bases ?? [...new Set(homeAddresses().map((a) => a.address.replace(/\.\d+$/, '')))]
  const mine = new Set(homeAddresses().map((a) => a.address))
  const targets = nets.flatMap((n) => Array.from({ length: 254 }, (_, i) => `${n}.${i + 1}`)).filter((ip) => !mine.has(ip))
  const hits: { ip: string; name: string }[] = []
  for (let i = 0; i < targets.length; i += 48) {
    const chunk = targets.slice(i, i + 48)
    const res = await Promise.all(chunk.map(async (ip) => ((await portOpen(ip, 3001, 600)) || (await portOpen(ip, 3000, 600)) ? ip : '')))
    for (const ip of res) if (ip) hits.push({ ip, name: 'TV LG (achada pelas portas)' })
  }
  return hits
}

// ---------------------------------------------------------------------------
// Ligar pela rede (Wake-on-LAN) e achar o MAC
// ---------------------------------------------------------------------------

export function normalizeMac(mac: string): string {
  const hex = String(mac ?? '').replace(/[^0-9a-f]/gi, '').toUpperCase()
  return hex.length === 12 ? hex.match(/../g)!.join(':') : ''
}

/** "Pacote mágico": 6 x FF e 16 x o MAC, mandado para a rede toda. */
export function wake(mac: string, ip?: string): Promise<void> {
  const m = normalizeMac(mac)
  if (!m) return Promise.reject(new Error('MAC inválido'))
  const bytes = Buffer.from(m.replace(/:/g, ''), 'hex')
  const packet = Buffer.concat([Buffer.alloc(6, 0xff), ...Array.from({ length: 16 }, () => bytes)])
  const targets = new Set(['255.255.255.255'])
  // O endereço de "todos" da rede de casa (ex.: 192.168.0.255) funciona em mais roteadores.
  for (const list of Object.values(networkInterfaces()))
    for (const a of list ?? [])
      if (a.family === 'IPv4' && !a.internal && /^(10|172|192)\./.test(a.address) && a.netmask) {
        const ipN = a.address.split('.').map(Number)
        const mask = a.netmask.split('.').map(Number)
        targets.add(ipN.map((o, i) => (o & mask[i]) | (~mask[i] & 255)).join('.'))
      }
  if (ip && /^\d+\.\d+\.\d+\.\d+$/.test(ip)) targets.add(ip.replace(/\.\d+$/, '.255'))
  return new Promise((resolve) => {
    const sock = createSocket('udp4')
    sock.on('error', () => resolve())
    sock.bind(0, () => {
      sock.setBroadcast(true)
      let pending = targets.size * 2
      const done = () => {
        if (--pending > 0) return
        sock.close()
        resolve()
      }
      for (const t of targets) for (const port of [9, 7]) sock.send(packet, port, t, done)
    })
  })
}

/** MAC de um IP da rede pela tabela do Windows (a TV precisa ter respondido há pouco). */
export async function macOf(ip: string): Promise<string> {
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return ''
  const r = isWindows ? await run('arp.exe', ['-a', ip], 8000) : await run('ip', ['neigh', 'show', ip], 8000)
  const m = r.output.match(/([0-9a-f]{2}[:-]){5}[0-9a-f]{2}/i)
  return m ? normalizeMac(m[0]) : ''
}

// ---------------------------------------------------------------------------
// Conexão
// ---------------------------------------------------------------------------

type Pending = { resolve: (p: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }

class Tv {
  ip: string
  sock: MiniSocket | null = null
  pending = new Map<string, Pending>()
  seq = 0
  idle: NodeJS.Timeout | null = null
  pointer: MiniSocket | null = null
  constructor(ip: string) {
    this.ip = ip
  }

  private async connectSocket(): Promise<MiniSocket> {
    const s = load()
    const order = s.secure === false ? [false, true] : [true, false]
    let last: Error | null = null
    for (const secure of order) {
      try {
        const sock = await openSocket(secure ? `wss://${this.ip}:3001` : `ws://${this.ip}:3000`, 6000)
        if (s.secure !== secure) save({ ...load(), secure })
        return sock
      } catch (e) {
        last = e as Error
      }
    }
    throw new Error(`não consegui falar com a TV em ${this.ip} (${last?.message}). Ela está ligada e com "LG Connect Apps" ativo?`)
  }

  private connecting: Promise<void> | null = null
  private pointerOpening: Promise<MiniSocket> | null = null

  /** Conecta e registra (um pedido por vez: botão, status e apps juntos não abrem várias conexões). */
  async connect(onPrompt?: () => void): Promise<void> {
    if (this.sock?.open) return this.touch()
    this.connecting ??= this.doConnect(onPrompt).finally(() => (this.connecting = null))
    return this.connecting
  }

  /** onPrompt é chamado quando a TV mostra o pedido de permissão. */
  private async doConnect(onPrompt?: () => void): Promise<void> {
    if (this.sock?.open) return this.touch()
    const sock = await this.connectSocket()
    this.sock = sock
    sock.onClose = () => {
      this.sock = null
      for (const p of this.pending.values()) p.reject(new Error('a conexão com a TV caiu'))
      this.pending.clear()
    }
    sock.onMessage = (text) => this.onMessage(text)
    const saved = load()
    // Alguns firmwares pedem as informações do sistema antes do registro.
    await this.raw({ id: 'sysinfo', type: 'request', uri: 'ssap://system/getSystemInfo', payload: {} }, 5000).catch(() => null)
    let reply = await this.raw({ ...(registration(saved.clientKey, true) as object), id: 'register_0' }, 10_000, true)
    if (reply.type === 'error') reply = await this.raw({ ...(registration(saved.clientKey, false) as object), id: 'register_0' }, 10_000, true)
    if (reply.type === 'response' && reply.payload?.pairingType === 'PROMPT') {
      onPrompt?.()
      reply = await this.waitFor('register_0', 60_000)
    }
    if (reply.type !== 'registered') {
      this.close()
      throw new Error(reply.error ? `a TV recusou (${reply.error})` : 'a TV não aceitou o Kairos (o pedido na tela foi recusado ou expirou)')
    }
    const key = reply.payload?.['client-key']
    if (key && key !== saved.clientKey) save({ ...load(), ip: this.ip, clientKey: key })
    else if (load().ip !== this.ip) save({ ...load(), ip: this.ip })
    this.touch()
  }

  /** Fecha sozinho depois de 2 min sem uso. */
  private touch() {
    if (this.idle) clearTimeout(this.idle)
    this.idle = setTimeout(() => this.close(), 120_000)
    this.idle.unref?.()
  }

  close() {
    this.pointer?.close()
    this.pointer = null
    this.sock?.close()
    this.sock = null
  }

  private onMessage(text: string) {
    let msg: any
    try {
      msg = JSON.parse(text)
    } catch {
      return
    }
    const p = this.pending.get(String(msg.id))
    if (!p) return
    // O registro manda primeiro "response" (pedido na tela) e depois "registered".
    if (msg.id === 'register_0' && msg.type === 'response' && msg.payload?.pairingType === 'PROMPT' && !(p as any).acceptPrompt) return
    clearTimeout(p.timer)
    this.pending.delete(String(msg.id))
    p.resolve(msg)
  }

  private raw(msg: any, timeoutMs = 8000, acceptPrompt = false): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.sock?.open) return reject(new Error('sem conexão com a TV'))
      const timer = setTimeout(() => {
        this.pending.delete(String(msg.id))
        reject(new Error('a TV não respondeu a tempo'))
      }, timeoutMs)
      const entry: any = { resolve, reject, timer, acceptPrompt }
      this.pending.set(String(msg.id), entry)
      this.sock.send(JSON.stringify(msg))
    })
  }

  private waitFor(id: string, timeoutMs: number): Promise<any> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('ninguém aceitou o pedido na TV a tempo (60 s)'))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
    })
  }

  async request(uri: string, payload: object = {}): Promise<any> {
    await this.connect()
    const id = `k${++this.seq}`
    const reply = await this.raw({ id, type: 'request', uri: `ssap://${uri}`, payload })
    if (reply.type === 'error') throw new Error(reply.error || 'a TV recusou o comando')
    if (reply.payload?.returnValue === false) throw new Error(reply.payload.errorText || 'a TV recusou o comando')
    this.touch()
    return reply.payload ?? {}
  }

  /** Canal dos botões e do mouse (setinha da Magic Remote): uma segunda conexão. */
  private async pointerSocket(): Promise<MiniSocket> {
    await this.connect()
    if (this.pointer?.open) {
      this.touch()
      return this.pointer
    }
    this.pointerOpening ??= this.openPointer().finally(() => (this.pointerOpening = null))
    return this.pointerOpening
  }

  private async openPointer(): Promise<MiniSocket> {
    if (!this.pointer?.open) {
      const r = await this.request('com.webos.service.networkinput/getPointerInputSocket')
      const path = String(r.socketPath ?? '')
      if (!path) throw new Error('a TV não abriu o canal dos botões')
      // A TV às vezes devolve wss:// com a porta 3001; usa o que ela mandar.
      this.pointer = await openSocket(path, 5000)
    }
    this.touch()
    return this.pointer
  }

  /** Botões do controle (setas, OK, voltar, home, números…). */
  async button(name: string): Promise<void> {
    ;(await this.pointerSocket()).send(`type:button\nname:${name}\n\n`)
  }

  /** Mouse: mexe a setinha, clica ou rola. */
  async mouse(kind: 'move' | 'click' | 'scroll', dx = 0, dy = 0): Promise<void> {
    const sock = await this.pointerSocket()
    if (kind === 'click') sock.send('type:click\n\n')
    else if (kind === 'scroll') sock.send(`type:scroll\ndx:0\ndy:${Math.round(dy)}\n\n`)
    else sock.send(`type:move\ndx:${Math.round(dx)}\ndy:${Math.round(dy)}\ndown:0\n\n`)
  }
}

let tv: Tv | null = null

/** A TV (acha na rede se ainda não souber o IP; se o IP guardado parou de responder, procura de novo). */
export async function getTv(): Promise<Tv> {
  const t = await getTvRaw()
  if (t.sock?.open || process.env.KAIROS_TV_IP?.trim()) return t
  // O roteador pode ter dado outro IP para a TV: confere se a porta responde antes de usar.
  if (await portOpen(t.ip, 3001, 1500) || await portOpen(t.ip, 3000, 1500)) return t
  const found = await discover()
  if (found.length && found[0].ip !== t.ip) {
    save({ ...load(), ip: found[0].ip, name: found[0].name })
    return getTvRaw()
  }
  return t
}

async function getTvRaw(): Promise<Tv> {
  const s = savedTv()
  let ip = s.ip
  if (!ip) {
    const found = await discover()
    if (!found.length) throw new Error('não achei nenhuma TV LG na rede. Confira se a TV está ligada, no mesmo Wi-Fi, com "LG Connect Apps" ativo, ou ponha o IP dela em KAIROS_TV_IP no .env.')
    ip = found[0].ip
    save({ ...load(), ip, name: found[0].name })
  }
  if (!tv || tv.ip !== ip) {
    tv?.close()
    tv = new Tv(ip)
  }
  return tv
}

/** Guarda o MAC (para ligar pela rede depois), se ainda não tiver. */
async function rememberMac(ip: string): Promise<void> {
  if (savedTv().mac) return
  const mac = await macOf(ip).catch(() => '')
  if (mac) save({ ...load(), mac })
}

export async function pair(onPrompt: () => void): Promise<string> {
  const t = await getTv()
  await t.connect(onPrompt)
  void rememberMac(t.ip)
  const info = await t.request('system/getSystemInfo').catch(() => ({}))
  return `${info.modelName ? `TV ${info.modelName}` : 'TV LG'} em ${t.ip}`
}

export async function powerOn(): Promise<string> {
  const s = savedTv()
  if (!s.mac) throw new Error('ainda não sei o MAC da TV para ligar pela rede. Conecte uma vez com ela ligada (ou ponha KAIROS_TV_MAC no .env).')
  // Tenta algumas vezes: o Wi-Fi da TV demora a acordar.
  for (let i = 0; i < 3; i++) {
    await wake(s.mac, s.ip)
    await new Promise((r) => setTimeout(r, 1500))
  }
  return 'Mandei o sinal para ligar. Se não ligar em alguns segundos, confira "Ligar com Wi-Fi" (ou "Mobile TV On") nas configurações da TV.'
}

// ---------------------------------------------------------------------------
// Comandos prontos
// ---------------------------------------------------------------------------

export const BUTTONS = ['UP', 'DOWN', 'LEFT', 'RIGHT', 'ENTER', 'BACK', 'HOME', 'EXIT', 'MENU', 'INFO', 'PLAY', 'PAUSE', 'STOP', 'REWIND', 'FASTFORWARD', 'VOLUMEUP', 'VOLUMEDOWN', 'MUTE', 'CHANNELUP', 'CHANNELDOWN', 'RED', 'GREEN', 'YELLOW', 'BLUE', 'NETFLIX', 'AMAZON', 'GUIDE', 'DASH', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9']

export interface TvApp {
  id: string
  title: string
  icon?: string
  /** Cor de fundo do ícone, quando a TV informa. */
  color?: string
}

export async function apps(): Promise<TvApp[]> {
  const t = await getTv()
  const r = await t.request('com.webos.applicationManager/listLaunchPoints')
  return (r.launchPoints ?? []).map((a: any) => {
    const icon = a.largeIcon || a.mediumLargeIcon || a.icon || a.extraLargeIcon
    return { id: String(a.id), title: String(a.title), icon: icon ? String(icon) : undefined, color: typeof a.iconColor === 'string' ? a.iconColor : undefined }
  })
}

/** Mouse da TV (a setinha da Magic Remote). */
export async function mouse(kind: 'move' | 'click' | 'scroll', dx = 0, dy = 0): Promise<void> {
  await (await getTv()).mouse(kind, dx, dy)
}

/**
 * Digitar na TV: o texto vai para o campo que está aberto na tela (busca da Netflix, do YouTube…).
 * A TV só aceita com o teclado dela aberto (clique no campo de busca antes).
 */
export async function typeText(text: string, opts: { enter?: boolean; erase?: number } = {}): Promise<void> {
  const t = await getTv()
  if (opts.erase) await t.request('com.webos.service.ime/deleteCharacters', { count: opts.erase })
  if (text) await t.request('com.webos.service.ime/insertText', { text, replace: 0 })
  if (opts.enter) await t.request('com.webos.service.ime/sendEnterKey')
}

export async function setVolume(volume: number): Promise<void> {
  await (await getTv()).request('audio/setVolume', { volume: Math.max(0, Math.min(100, Math.round(volume))) })
}

/** Ícone de um app (vem da própria TV; às vezes em https com certificado dela, por isso passa por aqui). */
const iconCache = new Map<string, { type: string; body: Buffer } | null>()

function getUrl(u: URL): Promise<{ type: string; body: Buffer } | null> {
  return import(u.protocol === 'https:' ? 'node:https' : 'node:http').then(
    ({ request }) =>
      new Promise((resolve) => {
        const req = request(u, { rejectUnauthorized: false, timeout: 6000 } as any, (res: any) => {
          const chunks: Buffer[] = []
          res.on('data', (c: Buffer) => chunks.push(c))
          res.on('end', () => {
            const type = String(res.headers['content-type'] ?? '')
            const body = Buffer.concat(chunks)
            // Algumas TVs mandam o PNG sem content-type: confere pelos bytes.
            const image = /^image\//.test(type) || body.subarray(1, 4).toString('latin1') === 'PNG' || (body[0] === 0xff && body[1] === 0xd8)
            resolve(res.statusCode === 200 && body.length && image ? { type: /^image\//.test(type) ? type : 'image/png', body } : null)
          })
        })
        req.on('error', () => resolve(null))
        req.on('timeout', () => (req.destroy(), resolve(null)))
        req.end()
      })
  )
}

const privateHost = (h: string) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|localhost$)/.test(h)

export async function appIcon(url: string): Promise<{ type: string; body: Buffer } | null> {
  const ip = savedTv().ip
  if (!ip || !url) return null
  if (iconCache.has(url)) return iconCache.get(url)!
  let u: URL
  try {
    // Caminho sem endereço ("/resources/…"): é do servidor da TV.
    u = new URL(url.startsWith('/') ? `http://${ip}:3000${url}` : url)
  } catch {
    return null
  }
  // Só busca na própria TV (ou num endereço da rede de casa que ela informou).
  if (u.hostname === 'localhost' || u.hostname.startsWith('127.')) u.hostname = ip
  if (u.hostname !== ip && !privateHost(u.hostname)) return null
  let img = await getUrl(u)
  if (!img) {
    // A TV às vezes informa http na 3000 e só serve em https na 3001 (ou o contrário).
    const alt = new URL(u.href)
    alt.protocol = u.protocol === 'https:' ? 'http:' : 'https:'
    alt.port = u.protocol === 'https:' ? '3000' : '3001'
    img = await getUrl(alt)
  }
  if (iconCache.size > 150) iconCache.clear()
  iconCache.set(url, img)
  return img
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '')

/** Apelidos dos apps mais comuns → id na TV. */
const APP_ALIASES: Record<string, string> = {
  youtube: 'youtube.leanback.v4',
  netflix: 'netflix',
  primevideo: 'amazon',
  prime: 'amazon',
  amazon: 'amazon',
  disney: 'com.disney.disneyplus-prod',
  globoplay: 'globoplay',
  spotify: 'spotify-beehive',
  navegador: 'com.webos.app.browser',
  browser: 'com.webos.app.browser',
  internet: 'com.webos.app.browser',
  tvaovivo: 'com.webos.app.livetv',
  tv: 'com.webos.app.livetv',
  hdmi1: 'com.webos.app.hdmi1',
  hdmi2: 'com.webos.app.hdmi2',
  hdmi3: 'com.webos.app.hdmi3'
}

export async function launch(name: string, params?: object): Promise<string> {
  const t = await getTv()
  const n = norm(name)
  let id = APP_ALIASES[n]
  let title = name
  const list = await apps().catch(() => [] as TvApp[])
  const hit = list.find((a) => a.id === id) ?? list.find((a) => norm(a.title) === n) ?? list.find((a) => norm(a.title).includes(n) || n.includes(norm(a.title)))
  if (hit) {
    id = hit.id
    title = hit.title
  }
  if (!id) throw new Error(`não achei o app "${name}" na TV${list.length ? `. Tem: ${list.slice(0, 15).map((a) => a.title).join(', ')}` : ''}`)
  await t.request('system.launcher/launch', { id, ...(params ?? {}) })
  return title
}

/** Acha um vídeo no YouTube pelo texto (sem chave: lê a página de resultados). */
export async function youtubeSearch(query: string): Promise<{ id: string; title: string } | null> {
  const key = process.env.YOUTUBE_KEY?.trim()
  if (key) {
    const r = await fetch(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=1&q=${encodeURIComponent(query)}&key=${key}`, { signal: AbortSignal.timeout(10_000) })
    const j: any = await r.json().catch(() => ({}))
    const it = j.items?.[0]
    if (it?.id?.videoId) return { id: it.id.videoId, title: it.snippet?.title ?? query }
  }
  const html = await (
    await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=pt-BR`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36', 'Accept-Language': 'pt-BR,pt;q=0.9', Cookie: 'CONSENT=YES+1' },
      signal: AbortSignal.timeout(12_000)
    })
  ).text()
  const m = html.match(/"videoRenderer":\{"videoId":"([\w-]{11})"[\s\S]{0,800}?"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/)
  if (m) return { id: m[1], title: JSON.parse(`"${m[2]}"`) }
  const id = html.match(/"videoId":"([\w-]{11})"/)?.[1]
  return id ? { id, title: query } : null
}

export async function playYoutube(query: string): Promise<string> {
  const v = /^[\w-]{11}$/.test(query) ? { id: query, title: query } : await youtubeSearch(query)
  if (!v) throw new Error(`não achei "${query}" no YouTube`)
  const t = await getTv()
  await t.request('system.launcher/launch', { id: 'youtube.leanback.v4', contentId: v.id })
  return v.title
}

export async function status(): Promise<{ ip: string; volume?: number; muted?: boolean; app?: string; appId?: string; model?: string }> {
  const t = await getTv()
  const [vol, app, info] = await Promise.all([
    t.request('audio/getVolume').catch(() => ({})),
    t.request('com.webos.applicationManager/getForegroundAppInfo').catch(() => ({})),
    t.request('system/getSystemInfo').catch(() => ({}))
  ])
  const volume = vol.volumeStatus?.volume ?? vol.volume
  const muted = vol.volumeStatus?.muteStatus ?? vol.muted
  const appId = String(app.appId ?? '')
  let appName = appId
  if (appName) {
    const list = await apps().catch(() => [] as TvApp[])
    appName = list.find((a) => a.id === appName)?.title ?? appName
  }
  return { ip: t.ip, volume: typeof volume === 'number' ? volume : undefined, muted: typeof muted === 'boolean' ? muted : undefined, app: appName || undefined, appId: appId || undefined, model: info.modelName }
}

export async function command(uri: string, payload: object = {}): Promise<any> {
  return (await getTv()).request(uri, payload)
}

export async function press(button: string): Promise<void> {
  const b = button.toUpperCase()
  if (!BUTTONS.includes(b)) throw new Error(`botão desconhecido: ${button}`)
  await (await getTv()).button(b)
}

export async function inputs(): Promise<{ id: string; label: string; connected: boolean }[]> {
  const r = await command('tv/getExternalInputList')
  return (r.devices ?? []).map((d: any) => ({ id: String(d.id), label: String(d.label ?? d.id), connected: Boolean(d.connected) }))
}

export function forgetTv(): void {
  tv?.close()
  tv = null
  save({})
}

// ---------------------------------------------------------------------------
// Diagnóstico: testa cada etapa e diz onde parou
// ---------------------------------------------------------------------------

function portOpen(ip: string, port: number, timeoutMs = 2500): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = netConnect({ host: ip, port })
    const done = (ok: boolean) => {
      sock.destroy()
      resolve(ok)
    }
    sock.setTimeout(timeoutMs, () => done(false))
    sock.once('connect', () => done(true))
    sock.once('error', () => done(false))
  })
}

export async function diagnose(): Promise<string[]> {
  const out: string[] = []
  const s = savedTv()
  out.push(`Guardado: IP ${s.ip || '(nenhum)'}${process.env.KAIROS_TV_IP?.trim() ? ' (do .env)' : ''}, chave ${s.clientKey ? 'sim' : 'não'}, MAC ${s.mac || '(nenhum)'}.`)
  const found = await discover(4000)
  out.push(found.length ? `1. Procurando na rede: achei ${found.map((f) => `${f.ip} (${f.name})`).join(', ')}.` : '1. Procurando na rede: nenhuma TV LG respondeu. Pode ser a TV desligada, outra rede Wi-Fi, "LG Connect Apps" desligado ou o firewall do Windows bloqueando o Node.js.')
  const ip = process.env.KAIROS_TV_IP?.trim() || found[0]?.ip || s.ip
  if (!ip) {
    out.push('Sem IP para testar. Veja o IP da TV em Configurações → Rede → Wi-Fi → Avançado e ponha em KAIROS_TV_IP no .env.')
    return out
  }
  if (found.length && s.ip && !found.some((f) => f.ip === s.ip)) out.push(`Atenção: o IP guardado (${s.ip}) não é o que respondeu agora. Vou usar ${ip}.`)
  const [p3001, p3000] = await Promise.all([portOpen(ip, 3001), portOpen(ip, 3000)])
  out.push(`2. Portas da TV em ${ip}: 3001 (segura) ${p3001 ? 'aberta' : 'fechada'}, 3000 ${p3000 ? 'aberta' : 'fechada'}.`)
  if (!p3001 && !p3000) {
    out.push('Nenhuma porta aberta: a TV está desligada/em espera profunda, o IP está errado, ou "LG Connect Apps" está desligado.')
    return out
  }
  for (const [ok, url] of [[p3001, `wss://${ip}:3001`], [p3000, `ws://${ip}:3000`]] as const) {
    if (!ok) continue
    try {
      const sock = await openSocket(url, 6000)
      sock.close()
      out.push(`3. Conexão ${url}: ok.`)
    } catch (e) {
      out.push(`3. Conexão ${url}: falhou (${(e as Error).message}).`)
    }
  }
  try {
    if (found.length && ip !== s.ip && !process.env.KAIROS_TV_IP?.trim()) save({ ...load(), ip })
    const t = await getTvRaw()
    await t.connect(() => out.push('4. A TV mostrou o pedido de permissão na tela: aceite com o controle.'))
    out.push(`4. Pareamento: ok (${load().clientKey ? 'chave guardada' : 'sem chave?'}).`)
    const info = await t.request('system/getSystemInfo').catch(() => ({}))
    out.push(`5. Comando de teste: ok${info.modelName ? `, modelo ${info.modelName}` : ''}.`)
    if (!savedTv().mac) {
      const mac = await macOf(ip)
      if (mac) save({ ...load(), mac })
      out.push(mac ? `MAC ${mac} guardado (agora dá para ligar a TV pelo Kairos).` : 'Não consegui o MAC (para "ligar"). Veja na TV em Rede → Wi-Fi → Avançado e ponha em KAIROS_TV_MAC.')
    }
  } catch (e) {
    out.push(`4. Pareamento: falhou (${(e as Error).message}).`)
  }
  return out
}

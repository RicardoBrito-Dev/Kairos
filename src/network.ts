// Rede de casa: "quem está no meu Wi-Fi?". Descoberta leve, só na rede local do PC:
//   1. a rede principal (pela rota padrão, ignorando VPNs como o Tailscale);
//   2. um ping rápido em cada endereço da rede (/24), para o Windows anotar quem respondeu;
//   3. a tabela de vizinhos do Windows dá IP + MAC;
//   4. nome pelo DNS do roteador e pelo NetBIOS (nome de PCs Windows);
//   5. fabricante pelo começo do MAC (oui.json, tabela pública do IEEE).
// Nada de varrer portas nem tentar entrar em aparelho nenhum. Também liga aparelhos pela rede
// (Wake-on-LAN) e guarda apelidos ("TV da sala", "PC do quarto") em dispositivos.json.

import { execFile } from 'node:child_process'
import { createSocket } from 'node:dgram'
import { promises as dns } from 'node:dns'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir } from './memory.ts'
import { isWindows } from './os.ts'
import { normalizeMac, wake } from './lgtv.ts'

const OUI = JSON.parse(readFileSync(new URL('./oui.json', import.meta.url), 'utf-8')) as Record<string, string>

export interface Device {
  ip: string
  mac: string
  vendor: string
  /** MAC aleatório (celulares modernos usam um diferente por rede). */
  random: boolean
  hostname?: string
  nickname?: string
  online: boolean
  self?: boolean
  gateway?: boolean
}

export interface Scan {
  iface: { alias: string; ip: string; prefix: number; gateway: string; mac: string }
  devices: Device[]
  at: number
  ms: number
}

let ouiMap: Map<string, string> | null = null
export const isRandomMac = (mac: string) => {
  const first = parseInt(normalizeMac(mac).slice(0, 2), 16)
  return Number.isFinite(first) && (first & 0x02) !== 0
}
export function vendorOf(mac: string): string {
  const n = normalizeMac(mac)
  if (!n) return 'desconhecido'
  if (isRandomMac(n)) return 'MAC privado (provavelmente celular)'
  if (!ouiMap) {
    ouiMap = new Map()
    for (const [name, list] of Object.entries(OUI)) for (let i = 0; i < list.length; i += 6) ouiMap.set(list.slice(i, i + 6), name)
  }
  return ouiMap.get(n.replace(/:/g, '').slice(0, 6)) ?? 'fabricante desconhecido'
}

// ---------------------------------------------------------------------------
// Apelidos
// ---------------------------------------------------------------------------

const NICK_FILE = () => join(dataDir(), 'dispositivos.json')
export function nicknames(): Record<string, string> {
  try {
    return JSON.parse(readFileSync(NICK_FILE(), 'utf-8'))
  } catch {
    return {}
  }
}
export function setNickname(mac: string, name: string): void {
  const m = normalizeMac(mac)
  if (!m) throw new Error('MAC inválido')
  const all = nicknames()
  if (name.trim()) all[m] = name.trim().slice(0, 40)
  else delete all[m]
  if (!existsSync(dataDir())) mkdirSync(dataDir(), { recursive: true })
  writeFileSync(NICK_FILE(), JSON.stringify(all, null, 2), 'utf-8')
}

// ---------------------------------------------------------------------------
// Varredura (PowerShell com script fixo: nada de fora entra nele)
// ---------------------------------------------------------------------------

const SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$vpn = 'Radmin|Tailscale|ZeroTier|Hamachi|VPN|vEthernet|VirtualBox|VMware|WSL|Loopback|Bluetooth|TAP-|WireGuard|NordLynx|Hyper-V'
function IsPriv([string]$a) { $a -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)' }
$best = $null
foreach ($r in @(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -AddressFamily IPv4)) {
  if (-not (IsPriv $r.NextHop)) { continue }
  if ($r.InterfaceAlias -match $vpn) { continue }
  $if = Get-NetIPInterface -InterfaceIndex $r.ifIndex -AddressFamily IPv4
  if (-not $if -or [string]$if.ConnectionState -ne 'Connected') { continue }
  $ad = Get-NetAdapter -InterfaceIndex $r.ifIndex
  if ($ad -and $ad.InterfaceDescription -match $vpn) { continue }
  $ip = @(Get-NetIPAddress -InterfaceIndex $r.ifIndex -AddressFamily IPv4 | Where-Object { IsPriv $_.IPAddress })[0]
  if (-not $ip) { continue }
  $m = [int]$r.RouteMetric + [int]$if.InterfaceMetric
  if (-not $best -or $m -lt $best.m) {
    $best = @{ m = $m; idx = $r.ifIndex; alias = [string]$r.InterfaceAlias; ip = [string]$ip.IPAddress; prefix = [int]$ip.PrefixLength; gateway = [string]$r.NextHop; mac = $(if ($ad) { [string]$ad.MacAddress } else { '' }) }
  }
}
if (-not $best) { '{"error":"sem rede local"}'; exit }
$o = $best.ip.Split('.')
$p = [Math]::Max(24, $best.prefix)
$size = [int][Math]::Pow(2, 32 - $p)
$start = [int]$o[3] - ([int]$o[3] % $size)
$targets = @(($start + 1)..($start + $size - 2) | ForEach-Object { '{0}.{1}.{2}.{3}' -f $o[0], $o[1], $o[2], $_ } | Where-Object { $_ -ne $best.ip })
$alive = New-Object System.Collections.ArrayList
for ($i = 0; $i -lt $targets.Count; $i += 32) {
  $chunk = @($targets[$i..([Math]::Min($i + 31, $targets.Count - 1))])
  $tasks = @(foreach ($t in $chunk) { (New-Object System.Net.NetworkInformation.Ping).SendPingAsync($t, 400) })
  try { [void][System.Threading.Tasks.Task]::WaitAll([System.Threading.Tasks.Task[]]$tasks, 2000) } catch { }
  for ($k = 0; $k -lt $tasks.Count; $k++) {
    if ([string]$tasks[$k].Status -eq 'RanToCompletion' -and [string]$tasks[$k].Result.Status -eq 'Success') { [void]$alive.Add($chunk[$k]) }
  }
}
$nb = @(Get-NetNeighbor -InterfaceIndex $best.idx -AddressFamily IPv4 | Where-Object { $_.LinkLayerAddress -and $_.LinkLayerAddress -ne '00-00-00-00-00-00' -and $_.LinkLayerAddress -ne 'FF-FF-FF-FF-FF-FF' -and @('Reachable','Stale','Delay','Probe') -contains [string]$_.State } | ForEach-Object { @{ ip = [string]$_.IPAddress; mac = [string]$_.LinkLayerAddress; state = [string]$_.State } })
@{ iface = @{ alias = $best.alias; ip = $best.ip; prefix = $best.prefix; gateway = $best.gateway; mac = $best.mac }; alive = @($alive); neighbors = $nb } | ConvertTo-Json -Compress -Depth 4
`

function runScript(): Promise<string> {
  const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64')
  return new Promise((resolve, reject) =>
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 45_000, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8' },
      (err, out) => (err ? reject(new Error('não consegui ler a rede pelo PowerShell')) : resolve(String(out)))
    )
  )
}

const asArray = <T>(v: T | T[] | undefined | null): T[] => (Array.isArray(v) ? v : v ? [v] : [])

export function cleanName(s: string): string {
  return String(s ?? '')
    .replace(/[^\p{L}\p{N} ._-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
}

function sameNet(ip: string, base: string, prefix: number): boolean {
  const toInt = (s: string) => s.split('.').reduce((n, o) => n * 256 + (Number(o) & 255), 0)
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return false
  const size = 2 ** (32 - Math.max(24, prefix))
  const a = toInt(ip)
  const net = toInt(base) - (toInt(base) % size)
  return a > net && a < net + size - 1
}

async function reverseNames(ips: string[], gateway: string): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  const resolver = new dns.Resolver({ timeout: 700, tries: 1 })
  try {
    resolver.setServers([gateway])
  } catch {
    return names
  }
  await Promise.all(
    ips.map(async (ip) => {
      try {
        const [host] = await resolver.reverse(ip)
        const name = cleanName(String(host ?? '').replace(/\.(lan|home|local|localdomain|router|domain|intranet)\.?$/i, ''))
        if (name && !/^\d+[-.]\d+[-.]\d+[-.]\d+/.test(name)) names.set(ip, name)
      } catch {
        /* sem nome no roteador */
      }
    })
  )
  return names
}

/** Pergunta de nome do NetBIOS ("nbtstat -A"): PCs Windows respondem o próprio nome. */
function nbstatPacket(id: number): Buffer {
  const head = Buffer.from([id >> 8, id & 255, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0])
  const raw = Buffer.alloc(16)
  raw[0] = 0x2a
  const name = Buffer.alloc(34)
  name[0] = 0x20
  for (let i = 0; i < 16; i++) {
    name[1 + i * 2] = 0x41 + (raw[i] >> 4)
    name[2 + i * 2] = 0x41 + (raw[i] & 15)
  }
  return Buffer.concat([head, name, Buffer.from([0, 0x21, 0, 1])])
}

function parseNbstat(msg: Buffer): string {
  let off = 12
  if (msg[off] === 0x20) off += 34
  else if ((msg[off] & 0xc0) === 0xc0) off += 2
  else return ''
  off += 10
  const count = msg[off++] ?? 0
  for (let i = 0; i < count && off + 18 <= msg.length; i++, off += 18) {
    if (msg[off + 15] === 0 && (msg[off + 16] & 0x80) === 0) return cleanName(msg.subarray(off, off + 15).toString('latin1'))
  }
  return ''
}

function netbiosNames(ips: string[], waitMs = 1000): Promise<Map<string, string>> {
  return new Promise((resolve) => {
    const names = new Map<string, string>()
    const sock = createSocket('udp4')
    const done = () => {
      try {
        sock.close()
      } catch {
        /* já fechado */
      }
      resolve(names)
    }
    sock.on('error', done)
    sock.on('message', (msg, rinfo) => {
      try {
        const name = parseNbstat(msg)
        if (name && ips.includes(rinfo.address)) names.set(rinfo.address, name)
      } catch {
        /* resposta estranha */
      }
    })
    sock.bind(0, () => {
      ips.forEach((ip, i) => sock.send(nbstatPacket(0x4800 + i), 137, ip, () => {}))
      setTimeout(done, waitMs).unref?.()
    })
  })
}

let lastScan: Scan | null = null
export const cachedScan = () => lastScan

export async function scanNetwork(): Promise<Scan> {
  if (!isWindows) throw new Error('a varredura da rede usa o Windows')
  const t0 = Date.now()
  const out = (await runScript()).trim()
  let data: any
  try {
    data = JSON.parse(out.slice(out.indexOf('{')))
  } catch {
    throw new Error('a leitura da rede voltou num formato inesperado')
  }
  if (data.error || !data.iface) throw new Error('não achei uma rede local ativa (só VPN ou sem cabo/Wi-Fi)')
  return buildScan(data, t0)
}

/** Monta o resultado (separado do PowerShell para dar para testar). */
export async function buildScan(data: any, t0 = Date.now()): Promise<Scan> {
  const iface = { alias: cleanName(data.iface.alias), ip: String(data.iface.ip), prefix: Number(data.iface.prefix) || 24, gateway: String(data.iface.gateway), mac: normalizeMac(data.iface.mac) }
  const alive = new Set(asArray(data.alive).map(String))
  const nick = nicknames()
  const byIp = new Map<string, Device>()
  for (const n of asArray<any>(data.neighbors)) {
    const ip = String(n.ip)
    const mac = normalizeMac(n.mac)
    if (!mac || !sameNet(ip, iface.ip, iface.prefix)) continue
    if (parseInt(mac.slice(0, 2), 16) & 1) continue // endereço de grupo (multicast)
    byIp.set(ip, { ip, mac, vendor: vendorOf(mac), random: isRandomMac(mac), online: alive.has(ip) || n.state !== 'Stale', gateway: ip === iface.gateway || undefined, nickname: nick[mac] })
  }
  if (iface.mac) byIp.set(iface.ip, { ip: iface.ip, mac: iface.mac, vendor: vendorOf(iface.mac), random: isRandomMac(iface.mac), online: true, self: true, nickname: nick[iface.mac] ?? 'Este PC' })
  const others = [...byIp.keys()].filter((ip) => ip !== iface.ip)
  const [ptr, nb] = await Promise.all([reverseNames(others, iface.gateway), netbiosNames(others)])
  for (const [ip, d] of byIp) {
    const name = nb.get(ip) || ptr.get(ip)
    if (name) d.hostname = name
  }
  const order = (ip: string) => Number(ip.split('.')[3] ?? 0)
  const devices = [...byIp.values()].sort((a, b) => Number(Boolean(b.gateway)) - Number(Boolean(a.gateway)) || order(a.ip) - order(b.ip))
  lastScan = { iface, devices, at: Date.now(), ms: Date.now() - t0 }
  return lastScan
}

export function deviceLabel(d: Device): string {
  return d.nickname || d.hostname || (d.gateway ? 'Roteador' : d.vendor)
}

/** Liga um aparelho pela rede (precisa ter Wake-on-LAN ligado nele). */
export async function wakeDevice(query: string): Promise<string> {
  const q = query.trim().toLowerCase()
  const nick = nicknames()
  let mac = normalizeMac(query)
  if (!mac) {
    const byNick = Object.entries(nick).find(([, n]) => n.toLowerCase() === q) ?? Object.entries(nick).find(([, n]) => n.toLowerCase().includes(q))
    if (byNick) mac = byNick[0]
    const d = lastScan?.devices.find((x) => deviceLabel(x).toLowerCase().includes(q) || x.ip === q)
    if (!mac && d) mac = d.mac
  }
  if (!mac) throw new Error(`não sei qual é "${query}". Dê um apelido para o aparelho primeiro (ou diga o MAC).`)
  await wake(mac)
  return nick[mac] ?? mac
}

// ---------------------------------------------------------------------------
// Bloquear um aparelho (no roteador)
// ---------------------------------------------------------------------------
//
// Tirar um aparelho do Wi-Fi de verdade quem faz é o roteador: o Kairos abre a página de
// administração dele e mostra onde bloquear pelo MAC. Nada de deauth/ARP spoofing (ataque de
// rede, instável e ilegal mesmo na própria rede): isso fica de fora de propósito.

/** Pelo fabricante do roteador, o caminho do menu onde fica o bloqueio por MAC. */
const ROUTER_GUIDES: [RegExp, string][] = [
  [/tp-?link/i, 'Entre e vá em Avançado → Segurança → Controle de Acesso (ou Rede → Filtro MAC). Ligue o controle, escolha "Bloquear", some o MAC e salve.'],
  [/d-?link/i, 'Entre e vá em Avançado → Filtro de MAC (ou Controle de Acesso). Adicione o MAC na lista de bloqueados e salve.'],
  [/intelbras/i, 'Entre e vá em Rede sem fio → Controle de acesso MAC (ou Avançado → Firewall → Filtro MAC). Escolha bloquear, some o MAC e salve.'],
  [/huawei/i, 'Entre e vá em Mais funções → Segurança → Filtragem MAC (ou Controle de acesso Wi-Fi). Adicione o MAC à lista negra e salve.'],
  [/zte/i, 'Entre e vá em Gerência de acesso → Filtro MAC (ou Wi-Fi → Controle de acesso). Adicione o MAC e salve.'],
  [/mikrotik|routerboard/i, 'Entre e vá em Wireless → Access List: adicione o MAC com "Authentication" desmarcado, ou use o Firewall para bloqueá-lo.'],
  [/ubiquiti|unifi/i, 'No painel UniFi, abra o cliente e use "Block" (Bloquear).'],
  [/asus/i, 'Entre e vá em Rede sem fio → Filtro de endereço MAC sem fio. Escolha "Rejeitar", some o MAC e aplique.'],
  [/arris|technicolor|sagemcom|askey|fiberhome|nokia/i, 'Procure por "Filtro MAC", "Controle de acesso" ou "Dispositivos" no menu, adicione o MAC à lista de bloqueados e salve. (Roteador da operadora: às vezes o bloqueio fica no app da operadora.)']
]

export function blockGuide(gatewayMac: string): string {
  const vendor = vendorOf(gatewayMac)
  const guide = ROUTER_GUIDES.find(([re]) => re.test(vendor))?.[1]
  return guide ?? 'No menu do roteador, procure por "Filtro MAC", "Controle de acesso", "Lista de bloqueio" ou "Dispositivos conectados", adicione o MAC à lista de bloqueados e salve. (Se o roteador é da operadora, o bloqueio às vezes fica no app dela.)'
}

export interface BlockInfo {
  mac: string
  label: string
  routerUrl: string
  routerVendor: string
  guide: string
}

/** Dados para bloquear um aparelho: o MAC, o endereço do roteador e o passo a passo. */
export function blockInfo(macOrIp: string): BlockInfo {
  const scan = lastScan
  if (!scan) throw new Error('rode "Procurar aparelhos" primeiro')
  const q = macOrIp.trim().toLowerCase()
  const dev = scan.devices.find((d) => d.mac.toLowerCase() === normalizeMac(q).toLowerCase() || d.ip === q || deviceLabel(d).toLowerCase() === q)
  if (!dev) throw new Error(`não achei "${macOrIp}" na rede`)
  if (dev.self) throw new Error('esse é o próprio PC')
  if (dev.gateway) throw new Error('esse é o roteador')
  return {
    mac: dev.mac,
    label: deviceLabel(dev),
    routerUrl: `http://${scan.iface.gateway}`,
    routerVendor: vendorOf(scan.iface.mac),
    guide: blockGuide(scan.iface.mac)
  }
}

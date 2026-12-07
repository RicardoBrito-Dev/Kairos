// App do Kairos na TV LG (webOS), instalado pelo Modo Desenvolvedor da própria LG (o mesmo
// caminho do Free My TV): sem root, sem mexer no sistema da TV.
//
// O app é pequeno: só abre o Kairos deste PC pela rede de casa (a porta do modo celular), já
// conectado. Quem faz tudo continua sendo o Kairos do PC.
//
// Como instala:
//   1. Monta o pacote .ipk aqui mesmo (sem programas extras).
//   2. Pega a chave SSH do Modo Desenvolvedor (http://TV:9991/webos_rsa), abre com a senha que o
//      app Developer Mode mostra na TV e guarda em %APPDATA%\kairos (nunca vai pro GitHub).
//   3. Manda o pacote pela SSH da TV (porta 9922, usuário prisoner) com o ssh.exe do Windows e
//      pede para a TV instalar e abrir.
// Se o ssh do Windows não existir, o .ipk fica salvo e dá para instalar pelo webOS Dev Manager.

import { spawn } from 'node:child_process'
import { createPrivateKey, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync, gzipSync } from 'node:zlib'
import { dataDir } from './memory.ts'
import { LAN_PORT, lanAddresses } from './mobile.ts'

export const APP_ID = 'io.kairos.tv'
const APP_VERSION = '1.0.0'
const isWindows = process.platform === 'win32'

interface TvAppState {
  key: string // chave fixa do app da TV para entrar no Kairos (troca em "Desconectar celulares")
  installed?: number
  ip?: string
}

function inData(name: string): string {
  const dir = dataDir()
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return join(dir, name)
}
const stateFile = () => inData('tv-app.json')
const keyFile = () => inData('tv-dev-key')
export const ipkFile = () => inData('kairos-tv.ipk')

export function tvAppState(): TvAppState {
  try {
    if (existsSync(stateFile())) {
      const s = JSON.parse(readFileSync(stateFile(), 'utf-8'))
      if (s?.key) return s
    }
  } catch {
    /* arquivo quebrado: cria outro */
  }
  const s = { key: randomBytes(24).toString('hex') }
  saveState(s)
  return s
}

function saveState(s: TvAppState): void {
  try {
    writeFileSync(stateFile(), JSON.stringify(s, null, 2), 'utf-8')
  } catch {
    /* sem disco */
  }
}

/** A chave do app da TV confere? */
export const isTvKey = (key: string): boolean => Boolean(key) && key === tvAppState().key

/** "Desconectar celulares" também desconecta a TV (ela volta a funcionar reinstalando o app). */
export function rotateTvKey(): void {
  const s = tvAppState()
  saveState({ ...s, key: randomBytes(24).toString('hex') })
}

export const tvAppInstalled = (): boolean => Boolean(tvAppState().installed)

// ---------------------------------------------------------------------------
// O app (HTML que roda na TV)
// ---------------------------------------------------------------------------

function appHtml(urls: string[]): string {
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Kairos</title>
<style>
html,body{margin:0;height:100%;background:#05080f;color:#dbe7f5;font-family:'Segoe UI',Arial,sans-serif}
body{display:flex;align-items:center;justify-content:center;text-align:center}
.orb{width:180px;height:180px;margin:0 auto 40px;border-radius:50%;background:radial-gradient(circle at 35% 35%,#bff6ff,#38e1ff 30%,#0b4a7a 70%,#05080f 100%);box-shadow:0 0 90px #38e1ff88;animation:p 2.4s ease-in-out infinite}
@keyframes p{50%{transform:scale(1.06);box-shadow:0 0 140px #38e1ffaa}}
b{display:block;letter-spacing:.5em;font-size:44px;color:#38e1ff;margin-bottom:24px}
p{font-size:28px;color:#7f93ab;max-width:1100px;line-height:1.5;margin:0 auto}
button{margin-top:40px;font-size:28px;padding:16px 48px;border-radius:40px;border:2px solid #38e1ff;background:#0b1a2b;color:#dbe7f5}
button:focus{background:#38e1ff;color:#05080f;outline:none}
</style></head>
<body><div><div class="orb"></div><b>KAIROS</b><p id="msg">Conectando ao Kairos do PC…</p><button id="again" style="display:none">Tentar de novo</button></div>
<script>
var URLS = ${JSON.stringify(urls)};
var msg = document.getElementById('msg'), again = document.getElementById('again'), timer = null;
function probe(base, ok, fail) {
  var x = new XMLHttpRequest(), done = false;
  function end(good) { if (done) return; done = true; good ? ok() : fail(); }
  x.onreadystatechange = function () { if (x.readyState === 4) end(x.status > 0); };
  x.onerror = function () { end(false); };
  x.timeout = 4000; x.ontimeout = function () { end(false); };
  try { x.open('GET', base + 'entrar', true); x.send(); } catch (e) { end(false); }
}
function tryAll(i) {
  if (i >= URLS.length) {
    msg.innerHTML = 'O Kairos do PC não respondeu.<br>Ligue o PC e abra o Kairos (com o modo celular ligado). Tento de novo sozinho a cada 10 segundos.';
    again.style.display = 'inline-block'; again.focus();
    timer = setTimeout(function () { start(); }, 10000);
    return;
  }
  var u = URLS[i];
  probe(u.base, function () { location.replace(u.entrar); }, function () { tryAll(i + 1); });
}
function start() { clearTimeout(timer); again.style.display = 'none'; msg.textContent = 'Conectando ao Kairos do PC…'; tryAll(0); }
again.onclick = start;
document.addEventListener('keydown', function (e) { if (e.keyCode === 13 && again.style.display !== 'none') start(); });
start();
</script></body></html>`
}

// ---------------------------------------------------------------------------
// Ícones (PNG feito à mão: uma esfera azul, igual ao ícone do Kairos)
// ---------------------------------------------------------------------------

const crcTable = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

export function orbPng(size: number): Buffer {
  const raw = Buffer.alloc((size * 4 + 1) * size)
  const r0 = size * 0.36
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - size / 2
      const dy = y + 0.5 - size / 2
      const d = Math.hypot(dx, dy)
      let r = 5, g = 8, b = 15
      // brilho em volta
      const glow = Math.max(0, 1 - Math.max(0, d - r0) / (size * 0.14))
      r += 56 * glow * 0.5; g += 225 * glow * 0.5; b += 255 * glow * 0.5
      if (d <= r0) {
        // esfera com luz vindo de cima à esquerda
        const hx = x + 0.5 - size * 0.4
        const hy = y + 0.5 - size * 0.4
        const t = Math.min(1, Math.hypot(hx, hy) / (r0 * 1.5))
        r = 191 + (11 - 191) * t
        g = 246 + (74 - 246) * t
        b = 255 + (122 - 255) * t
        const edge = Math.min(1, (r0 - d) / 1.2)
        r = r * edge + 30 * (1 - edge); g = g * edge + 120 * (1 - edge); b = b * edge + 140 * (1 - edge)
      }
      const i = y * (size * 4 + 1) + 1 + x * 4
      raw[i] = Math.round(Math.min(255, r))
      raw[i + 1] = Math.round(Math.min(255, g))
      raw[i + 2] = Math.round(Math.min(255, b))
      raw[i + 3] = 255
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bits
  ihdr[9] = 6 // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

// ---------------------------------------------------------------------------
// Pacote .ipk (= arquivo "ar" com debian-binary, control.tar.gz e data.tar.gz)
// ---------------------------------------------------------------------------

interface TarEntry {
  name: string
  data?: Buffer // sem data = pasta
}

function tar(entries: TarEntry[]): Buffer {
  const mtime = Math.floor(Date.now() / 1000)
  const parts: Buffer[] = []
  for (const e of entries) {
    const h = Buffer.alloc(512)
    const dir = !e.data
    const name = dir && !e.name.endsWith('/') ? e.name + '/' : e.name
    if (Buffer.byteLength(name) > 100) throw new Error(`nome longo demais no pacote: ${name}`)
    h.write(name, 0, 'utf-8')
    h.write((dir ? '0000755' : '0000644') + '\0', 100, 'ascii')
    h.write('0000000\0', 108, 'ascii')
    h.write('0000000\0', 116, 'ascii')
    h.write((e.data?.length ?? 0).toString(8).padStart(11, '0') + '\0', 124, 'ascii')
    h.write(mtime.toString(8).padStart(11, '0') + '\0', 136, 'ascii')
    h.write('        ', 148, 'ascii')
    h.write(dir ? '5' : '0', 156, 'ascii')
    h.write('ustar\0' + '00', 257, 'ascii')
    h.write('root', 265, 'ascii')
    h.write('root', 297, 'ascii')
    let sum = 0
    for (const b of h) sum += b
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii')
    parts.push(h)
    if (e.data) {
      parts.push(e.data)
      const pad = (512 - (e.data.length % 512)) % 512
      if (pad) parts.push(Buffer.alloc(pad))
    }
  }
  parts.push(Buffer.alloc(1024))
  return Buffer.concat(parts)
}

function ar(files: { name: string; data: Buffer }[]): Buffer {
  const mtime = Math.floor(Date.now() / 1000)
  const parts: Buffer[] = [Buffer.from('!<arch>\n', 'ascii')]
  for (const f of files) {
    const h =
      (f.name + '/').padEnd(16) +
      String(mtime).padEnd(12) +
      '0'.padEnd(6) +
      '0'.padEnd(6) +
      '100644'.padEnd(8) +
      String(f.data.length).padEnd(10) +
      '`\n'
    parts.push(Buffer.from(h, 'ascii'), f.data)
    if (f.data.length % 2) parts.push(Buffer.from('\n', 'ascii'))
  }
  return Buffer.concat(parts)
}

/** Endereços que o app da TV tenta, em ordem (Wi-Fi/cabo de casa primeiro). */
export function tvAppUrls(key = tvAppState().key): { base: string; entrar: string }[] {
  return lanAddresses()
    .filter((a) => a.kind !== 'tailscale')
    .map((a) => {
      const base = `http://${a.ip}:${LAN_PORT}/`
      return { base, entrar: `${base}entrar?tv=${key}` }
    })
}

export function buildIpk(): { file: string; urls: string[]; bytes: number } {
  const urls = tvAppUrls()
  if (!urls.length) throw new Error('não achei o endereço deste PC na rede de casa (o PC está no Wi-Fi ou no cabo?)')
  const dir = `./usr/palm/applications/${APP_ID}/`
  const appinfo = {
    id: APP_ID,
    version: APP_VERSION,
    vendor: 'Kairos',
    type: 'web',
    main: 'index.html',
    title: 'Kairos',
    icon: 'icon.png',
    largeIcon: 'largeIcon.png',
    bgColor: '#05080f',
    resolution: '1920x1080'
  }
  const packageinfo = { app: APP_ID, id: APP_ID, loc_name: 'Kairos', package_format_version: 2, vendor: 'Kairos', version: APP_VERSION }
  const files: TarEntry[] = [
    { name: './' },
    { name: './usr/' },
    { name: './usr/palm/' },
    { name: './usr/palm/applications/' },
    { name: dir },
    { name: dir + 'appinfo.json', data: Buffer.from(JSON.stringify(appinfo, null, 2)) },
    { name: dir + 'index.html', data: Buffer.from(appHtml(urls)) },
    { name: dir + 'icon.png', data: orbPng(80) },
    { name: dir + 'largeIcon.png', data: orbPng(130) },
    { name: './usr/palm/packages/' },
    { name: `./usr/palm/packages/${APP_ID}/` },
    { name: `./usr/palm/packages/${APP_ID}/packageinfo.json`, data: Buffer.from(JSON.stringify(packageinfo, null, 2)) }
  ]
  const size = files.reduce((n, f) => n + (f.data?.length ?? 0), 0)
  const control = [
    `Package: ${APP_ID}`,
    `Version: ${APP_VERSION}`,
    'Section: misc',
    'Priority: optional',
    'Architecture: all',
    `Installed-Size: ${Math.ceil(size / 1024)}`,
    'Maintainer: Kairos <kairos@localhost>',
    'Description: Kairos',
    'webOS-Package-Format-Version: 2',
    'webOS-Packager-Version: x.y.x',
    ''
  ].join('\n')
  const ipk = ar([
    { name: 'debian-binary', data: Buffer.from('2.0\n') },
    { name: 'control.tar.gz', data: gzipSync(tar([{ name: './' }, { name: './control', data: Buffer.from(control) }])) },
    { name: 'data.tar.gz', data: gzipSync(tar(files)) }
  ])
  writeFileSync(ipkFile(), ipk)
  return { file: ipkFile(), urls: urls.map((u) => u.base), bytes: ipk.length }
}

// ---------------------------------------------------------------------------
// Instalar pelo Modo Desenvolvedor
// ---------------------------------------------------------------------------

/** Baixa a chave do Modo Desenvolvedor da TV e abre com a senha (a "Passphrase" do app). */
async function fetchDevKey(ip: string, passphrase: string): Promise<void> {
  let pem: string
  try {
    const r = await fetch(`http://${ip}:9991/webos_rsa`, { signal: AbortSignal.timeout(6000) })
    if (!r.ok) throw new Error(String(r.status))
    pem = await r.text()
  } catch {
    throw new Error('a TV não entregou a chave. No app Developer Mode da TV, ligue o "Key Server" e tente de novo')
  }
  let key
  try {
    key = createPrivateKey({ key: pem, format: 'pem', passphrase: passphrase.trim() })
  } catch {
    throw new Error('a senha não confere. Use a "Passphrase" que aparece no app Developer Mode da TV (6 letras e números)')
  }
  writeFileSync(keyFile(), key.export({ type: 'pkcs1', format: 'pem' }) as string, { mode: 0o600 })
}

function ssh(ip: string, remote: string, opts: { input?: Buffer; until?: RegExp; timeoutMs?: number } = {}): Promise<string> {
  const args = [
    '-i', keyFile(),
    '-p', '9922',
    '-o', 'BatchMode=yes',
    '-o', 'ConnectTimeout=8',
    '-o', 'StrictHostKeyChecking=no',
    '-o', `UserKnownHostsFile=${isWindows ? 'NUL' : '/dev/null'}`,
    '-o', 'LogLevel=ERROR',
    '-o', 'HostKeyAlgorithms=+ssh-rsa',
    '-o', 'PubkeyAcceptedKeyTypes=+ssh-rsa',
    `prisoner@${ip}`,
    remote
  ]
  return new Promise((resolve, reject) => {
    let out = ''
    let finished = false
    const p = spawn('ssh', args, { windowsHide: true })
    const end = (err?: Error) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      try {
        p.kill()
      } catch {
        /* já fechou */
      }
      err ? reject(err) : resolve(out)
    }
    const timer = setTimeout(() => (opts.until ? end(new Error('a TV demorou demais para responder')) : end()), opts.timeoutMs ?? 60_000)
    p.on('error', (e: NodeJS.ErrnoException) =>
      end(new Error(e.code === 'ENOENT' ? 'SEM_SSH' : e.message))
    )
    p.stdout.on('data', (d) => {
      out += d
      if (opts.until?.test(out)) end()
    })
    p.stderr.on('data', (d) => (out += d))
    p.on('close', (code) => {
      if (opts.until && !opts.until.test(out)) return end(new Error(sshError(out, code)))
      if (code && !opts.until) return end(new Error(sshError(out, code)))
      end()
    })
    if (opts.input) p.stdin.end(opts.input)
    else p.stdin.end()
  })
}

function sshError(out: string, code: number | null): string {
  if (/connection refused|timed out|no route|could not resolve/i.test(out))
    return 'a TV recusou a conexão. Confira se o "Dev Mode Status" está ligado no app Developer Mode (e se a TV está ligada)'
  if (/permission denied|publickey/i.test(out)) return 'a TV recusou a chave. Ligue o "Key Server" no app Developer Mode e instale de novo com a senha atual'
  const last = out.trim().split('\n').slice(-2).join(' ').slice(0, 200)
  return last || `o ssh saiu com código ${code}`
}

export interface InstallResult {
  ok: boolean
  text: string
  manual?: boolean
}

/** Instala (ou atualiza) o app do Kairos na TV. passphrase só é necessária na primeira vez. */
export async function installTvApp(ip: string, passphrase = '', onStep: (s: string) => void = () => {}): Promise<InstallResult> {
  if (!ip) return { ok: false, text: 'Ainda não sei o IP da TV. Conecte a TV primeiro no card da TV.' }
  if (!passphrase.trim() && !existsSync(keyFile()))
    return { ok: false, text: 'Na primeira vez preciso da senha (Passphrase) que aparece no app Developer Mode da TV.' }
  const temp = '/media/developer/temp/kairos-tv.ipk'
  try {
    onStep('Montando o app…')
    const built = buildIpk()
    if (passphrase.trim()) {
      onStep('Pegando a chave da TV…')
      await fetchDevKey(ip, passphrase)
    }
    onStep('Mandando o app para a TV…')
    await ssh(ip, `mkdir -p /media/developer/temp && cat > ${temp}`, { input: readFileSync(built.file), timeoutMs: 60_000 })
    onStep('Instalando…')
    const payload = JSON.stringify({ id: 'com.ares.defaultName', ipkUrl: temp, subscribe: true })
    const out = await ssh(ip, `luna-send-pub -i -f luna://com.webos.appInstallService/dev/install '${payload}'`, {
      until: /"state"\s*:\s*"(installed|failed)"|"returnValue"\s*:\s*false/,
      timeoutMs: 90_000
    })
    await ssh(ip, `rm -f ${temp}`, { timeoutMs: 15_000 }).catch(() => '')
    if (!/"state"\s*:\s*"installed"/.test(out)) {
      const why = out.match(/"errorText"\s*:\s*"([^"]+)"/)?.[1] ?? out.match(/"details"[\s\S]{0,200}/)?.[0] ?? 'a TV não aceitou o pacote'
      return { ok: false, text: `A TV não instalou: ${why}` }
    }
    onStep('Abrindo…')
    await ssh(ip, `luna-send-pub -n 1 luna://com.webos.applicationManager/launch '${JSON.stringify({ id: APP_ID })}'`, { timeoutMs: 20_000 }).catch(() => '')
    saveState({ ...tvAppState(), installed: Date.now(), ip })
    return { ok: true, text: 'App do Kairos instalado e aberto na TV! Para abrir depois: lista de apps da TV (ou segure uma tecla numérica do controle para fixar).' }
  } catch (e) {
    const m = (e as Error).message
    if (m === 'SEM_SSH')
      return {
        ok: false,
        manual: true,
        text: 'O Windows deste PC não tem o "Cliente OpenSSH". Ative em Configurações > Sistema > Recursos opcionais > Cliente OpenSSH, ou baixe o .ipk aqui e instale pelo webOS Dev Manager.'
      }
    if (/recusou a chave/.test(m)) {
      try {
        unlinkSync(keyFile())
      } catch {
        /* já não existe */
      }
    }
    return { ok: false, text: `Não deu: ${m}` }
  }
}

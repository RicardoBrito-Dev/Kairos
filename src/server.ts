// Kairos com interface: um servidor local que serve a página (src/web) e conversa com ela.
//
// Segurança: só aceita conexões do próprio PC (127.0.0.1) e toda chamada precisa de um
// token aleatório que só a página do Kairos conhece. Sem isso, qualquer site aberto no
// navegador poderia mandar comandos para o Kairos.

import { lookAtScreen, readImage } from './screen.ts'
import { addCalendarUrl, calendarState, removeCalendarUrls, startCalendar, syncCalendars } from './calendar.ts'
import { cities as worldCities, municipalities, states as worldStates } from './borders.ts'
import * as media from './media.ts'
import { command as tvCommand } from './lgtv.ts'
import * as content from './trends.ts'
import { describeRoutine, listRoutines, removeRoutine, runRoutine, startRoutines } from './routines.ts'
import { cancelTimer, startTimer, timerStatus, type Target } from './sleepTimer.ts'
import * as xm from './xequemate.ts'
import { tvLg } from './tools/tvlg.ts'
import { addPackage, apiKey as trackKey, listPackages, refreshPackages, removePackages, startPackages, STATUS_PT, trackUrl } from './packages.ts'
import { blockInfo, cachedScan, deviceLabel, scanNetwork, setNickname, wakeDevice } from './network.ts'
import { appIcon, apps as tvApps, mouse as tvMouse, savedTv, setVolume as tvSetVolume, status as tvStatus, typeText as tvType } from './lgtv.ts'
import * as tvApp from './tvapp.ts'
import * as earth from './earth.ts'
import { infra, military, natural, rivers } from './infra.ts'
import { describeWatcher, listWatchers, startWatchers, stopWatcher } from './watchers.ts'
import * as bills from './bills.ts'
import { applyUpdate, checkUpdates, startUpdates, updateInfo } from './updates.ts'
import { addReminder, briefing, briefingTime, listReminders, parseWhen, removeReminders, setBriefingTime, snooze, startReminders, type Repeat } from './reminders.ts'
import { cableInfo, cables, launches, satellites, searchPlaces, storms } from './space.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Agent } from './agent.ts'
import { loadFacts, loadHistory } from './memory.ts'
import { isWindows, openUrl } from './os.ts'
import { spawn } from 'node:child_process'
import { emitUi, setUiSink } from './ui.ts'
import { news, quotes, weather } from './painel.ts'
import { pcDetails } from './pc.ts'
import { addUserCamera, allCameras, removeUserCamera } from './cameras.ts'
import { camsForPlace, camsNear, popularCams } from './windy.ts'
import { liveCams, youtubeKey } from './youtube.ts'
import { clickRadio, radioById, radiosCompact, searchRadios } from './radios.ts'
import { CATEGORIES, GENRES, channelById, channelCountries, channelsStatus, fetchForProxy, proxyAllowed, rewritePlaylist, searchChannels, searchMovies } from './tv.ts'
import { Readable } from 'node:stream'
import { addFavorite, listFavorites, removeFavorite, type FavKind } from './favorites.ts'
import { LAN_PORT, currentCode, devices, disconnectAll, isPaired, lanAddresses, notPairedPage, pair, pairTrusted } from './mobile.ts'
import type { Server } from 'node:http'
import { deleteNoteFile, listNoteFiles, newNoteFile, readNoteFile, writeNoteFile } from './tools/notas.ts'
import { country, earthquakes, geocode, iss, nasaEvents, planes, worldPlanes } from './geo.ts'

const PORT = Number(process.env.KAIROS_PORT) || 3737
const TOKEN = randomBytes(24).toString('hex')
const WEB = fileURLToPath(new URL('./web/', import.meta.url))
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' }

// ---------------------------------------------------------------------------
// O agente e a ligação com a página
// ---------------------------------------------------------------------------

type Event = Record<string, unknown> & { type: string }

/** Para onde vão os eventos do pedido em andamento (passos, confirmações). */
let send: ((event: Event) => void) | null = null
/** Confirmações esperando o clique em Sim/Não. */
const pendingConfirms = new Map<string, (approved: boolean) => void>()
/** Páginas abertas ouvindo eventos gerais (ex.: o que ele aprendeu sozinho). */
const listeners = new Set<ServerResponse>()
let busy = false

function broadcast(event: Event): void {
  for (const res of listeners) res.write(`data: ${JSON.stringify(event)}\n\n`)
}

const agent = new Agent({
  onStep: ({ tool, args, result }) => send?.({ type: 'step', tool, args, result: result.slice(0, 300) }),
  onConfirm: ({ title, detail }) =>
    new Promise<boolean>((resolve) => {
      const id = randomUUID()
      pendingConfirms.set(id, resolve)
      send?.({ type: 'confirm', id, title, detail })
    }),
  onLearn: (facts) => broadcast({ type: 'learn', facts })
})

// Ferramentas que mexem na tela (ex.: globo) mandam eventos para a página.
setUiSink((event) => broadcast(event))

/** Dados ao vivo para a aba Globo (a página pede pelo servidor: sem problemas de CORS). */
async function geoRoute(url: URL): Promise<unknown> {
  const layer = url.pathname.split('/').pop()
  if (layer === 'terremotos') return earthquakes()
  if (layer === 'iss') return iss()
  if (layer === 'eventos_nasa') return nasaEvents()
  if (layer === 'avioes') {
    const lat = Number(url.searchParams.get('lat'))
    const lng = Number(url.searchParams.get('lng'))
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error('faltou lat/lng')
    return planes(lat, lng, Math.min(460, Number(url.searchParams.get('raio')) || 450))
  }
  if (layer === 'avioes_mundo') return worldPlanes()
  if (layer === 'pais') return country(String(url.searchParams.get('codigo') ?? ''))
  if (layer === 'estados') return worldStates()
  if (layer === 'cidades_mundo') return worldCities()
  if (layer === 'municipios') return municipalities(String(url.searchParams.get('uf') ?? ''))
  if (layer === 'satelites') return satellites(String(url.searchParams.get('grupo') ?? 'visual'))
  if (layer === 'furacoes') return storms()
  if (layer === 'foguetes') return launches()
  if (layer === 'cabos') return cables()
  if (layer === 'cabo') return cableInfo(String(url.searchParams.get('id') ?? ''))
  if (layer === 'busca') {
    const lat = Number(url.searchParams.get('lat'))
    const lng = Number(url.searchParams.get('lng'))
    return searchPlaces(String(url.searchParams.get('q') ?? ''), Number.isFinite(lat) && Number.isFinite(lng) && url.searchParams.has('lat') ? { lat, lng } : undefined)
  }
  if (layer === 'queimadas') return earth.fires()
  if (layer === 'infra') return infra()
  if (layer === 'natural') return natural()
  if (layer === 'rios') return rivers()
  if (layer === 'militares') return military()
  if (layer === 'vento') return earth.wind()
  if (layer === 'rota') return earth.route(String(url.searchParams.get('de') ?? ''), String(url.searchParams.get('para') ?? ''))
  if (layer === 'cidade') {
    const city = process.env.KAIROS_CITY?.trim()
    return city ? geocode(city) : null
  }
  throw new Error('camada desconhecida')
}

// ---------------------------------------------------------------------------
// Aba Casa: TV LG, encomendas e rede
// ---------------------------------------------------------------------------

async function casaRoute(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const path = url.pathname.slice('/api/casa/'.length)
  if (path === 'tv' && req.method === 'GET') {
    const t = savedTv()
    return json(res, 200, { ip: t.ip ?? '', paired: Boolean(t.clientKey), mac: t.mac ?? '', name: t.name ?? '' })
  }
  // Controle completo: mouse, digitar, apps com ícone, status e volume.
  if (path === 'tv/mouse' && req.method === 'POST') {
    const { tipo, dx, dy } = await readBody(req)
    await tvMouse(tipo === 'click' || tipo === 'scroll' ? tipo : 'move', Number(dx) || 0, Number(dy) || 0)
    return json(res, 200, { ok: true })
  }
  if (path === 'tv/texto' && req.method === 'POST') {
    const { texto, enter, apagar } = await readBody(req)
    await tvType(String(texto ?? '').slice(0, 300), { enter: Boolean(enter), erase: Math.min(200, Number(apagar) || 0) })
    return json(res, 200, { ok: true })
  }
  if (path === 'tv/apps' && req.method === 'GET') {
    const list = await tvApps()
    return json(res, 200, list.map((a) => ({ ...a, icon: a.icon ? `/api/casa/tv/icone?u=${encodeURIComponent(a.icon)}` : '' })))
  }
  if (path === 'tv/icone' && req.method === 'GET') {
    const img = await appIcon(String(url.searchParams.get('u') ?? ''))
    if (!img) return json(res, 404, { error: 'sem ícone' })
    res.writeHead(200, { 'Content-Type': img.type, 'Cache-Control': 'max-age=86400' })
    return void res.end(img.body)
  }
  if (path === 'tv/status' && req.method === 'GET') return json(res, 200, await tvStatus())
  if (path === 'tv/volume' && req.method === 'POST') {
    const { volume } = await readBody(req)
    await tvSetVolume(Number(volume))
    return json(res, 200, { ok: true })
  }
  if (path === 'tv' && req.method === 'POST') {
    const { acao, valor } = await readBody(req)
    // Ações do controle remoto: as mesmas da ferramenta (desligar não pede confirmação: é a TV).
    return json(res, 200, { text: await tvLg.run({ acao: String(acao ?? ''), valor: String(valor ?? '') }) })
  }
  // App do Kairos na TV LG (pelo Modo Desenvolvedor).
  if (path === 'tvapp' && req.method === 'GET') {
    const s = tvApp.tvAppState()
    return json(res, 200, { installed: s.installed ?? 0, tvIp: savedTv().ip ?? '', lan: Boolean(lanServer), urls: tvApp.tvAppUrls().map((u) => u.base) })
  }
  if (path === 'tvapp' && req.method === 'POST') {
    const { senha } = await readBody(req)
    // A TV entra pelo endereço de rede (o mesmo do celular): liga ele junto.
    await startLan()
    const r = await tvApp.installTvApp(savedTv().ip ?? '', String(senha ?? ''), (step) => emitUi({ tab: '', tvapp: step }))
    return json(res, 200, r)
  }
  if (path === 'tvapp/ipk' && req.method === 'GET') {
    tvApp.buildIpk()
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="kairos-tv.ipk"' })
    return void res.end(readFileSync(tvApp.ipkFile()))
  }
  if (path === 'encomendas') {
    if (req.method === 'GET') return json(res, 200, { key: Boolean(trackKey()), status: STATUS_PT, items: listPackages().map((p) => ({ ...p, url: trackUrl(p.code) })) })
    if (req.method === 'POST') {
      const { codigo, nome } = await readBody(req)
      try {
        return json(res, 200, await addPackage(String(codigo ?? ''), String(nome ?? '')))
      } catch (e) {
        return json(res, 400, { error: (e as Error).message })
      }
    }
    if (req.method === 'DELETE') return json(res, 200, { removed: removePackages(url.searchParams.get('codigo') ?? '').length })
  }
  if (path === 'encomendas/atualizar' && req.method === 'POST') {
    try {
      await refreshPackages()
      return json(res, 200, { ok: true })
    } catch (e) {
      return json(res, 502, { error: (e as Error).message })
    }
  }
  if (path === 'rede' && req.method === 'GET') {
    const scan = cachedScan()
    return json(res, 200, scan ? { ...scan, devices: scan.devices.map((d) => ({ ...d, label: deviceLabel(d) })) } : null)
  }
  if (path === 'rede' && req.method === 'POST') {
    try {
      const scan = await scanNetwork()
      return json(res, 200, { ...scan, devices: scan.devices.map((d) => ({ ...d, label: deviceLabel(d) })) })
    } catch (e) {
      return json(res, 502, { error: (e as Error).message })
    }
  }
  if (path === 'rede/apelido' && req.method === 'POST') {
    const { mac, nome } = await readBody(req)
    try {
      setNickname(String(mac ?? ''), String(nome ?? ''))
      return json(res, 200, { ok: true })
    } catch (e) {
      return json(res, 400, { error: (e as Error).message })
    }
  }
  if (path === 'rede/ligar' && req.method === 'POST') {
    const { mac } = await readBody(req)
    try {
      return json(res, 200, { text: `Sinal enviado para ${await wakeDevice(String(mac ?? ''))}.` })
    } catch (e) {
      return json(res, 400, { error: (e as Error).message })
    }
  }
  if (path === 'rede/bloquear' && req.method === 'POST') {
    const { mac } = await readBody(req)
    try {
      const info = blockInfo(String(mac ?? ''))
      // Abre a página do roteador no navegador (só pelo PC; o roteador é quem bloqueia).
      await openUrl(info.routerUrl).catch(() => {})
      return json(res, 200, info)
    } catch (e) {
      return json(res, 400, { error: (e as Error).message })
    }
  }
  json(res, 404, { error: 'rota desconhecida' })
}

// ---------------------------------------------------------------------------
// Meus filmes e torrent
// ---------------------------------------------------------------------------

async function mediaRoute(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const path = url.pathname.replace(/^\/api\/midia\/?/, '')
  const q = (k: string) => url.searchParams.get(k) ?? ''
  try {
    if (path === '' && req.method === 'GET')
      return json(res, 200, { dirs: media.movieDirs(), list: await media.library(q('atualizar') === '1'), torrent: await media.torrentReady() })
    if (path === 'arquivo' && (req.method === 'GET' || req.method === 'HEAD')) return media.streamFile(req, res, q('id'))
    if (path === 'legenda' && req.method === 'GET') {
      const vtt = await media.subtitleVtt(q('id'))
      if (!vtt) return json(res, 404, { error: 'sem legenda' })
      res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8' })
      return void res.end(vtt)
    }
    if (path === 'torrents') {
      if (req.method === 'GET') return json(res, 200, { ready: await media.torrentReady(), list: await media.listTorrents() })
      if (req.method === 'POST') return json(res, 200, await media.addTorrent(String((await readBody(req)).link ?? '')))
      if (req.method === 'DELETE') return json(res, 200, { ok: await media.removeTorrent(q('hash')) })
    }
    if (path === 'torrent' && (req.method === 'GET' || req.method === 'HEAD')) return await media.streamTorrent(req, res, q('hash'), Number(q('arquivo')) || 0)
    if (path === 'tv' && req.method === 'POST') {
      // Liga o servidor da rede de casa (porta do celular), cria um link temporário e abre na TV.
      const b = await readBody(req)
      await startLan()
      if (!lanServer) return json(res, 500, { error: `não consegui abrir a porta da rede (${lanError})` })
      const ip = lanAddresses().find((a) => a.kind === 'wifi')?.ip
      if (!ip) return json(res, 500, { error: 'o PC não está numa rede de casa (Wi-Fi/cabo)' })
      const token = media.castToken(b.kind === 'torrent' ? 'torrent' : 'arquivo', String(b.id ?? ''), Number(b.arquivo) || 0)
      const link = `http://${ip}:${LAN_PORT}/m/${token}/filme${String(b.ext ?? '.mp4').replace(/[^.\w]/g, '')}`
      await tvCommand('system.launcher/open', { target: link })
      return json(res, 200, { link })
    }
  } catch (e) {
    return json(res, 400, { error: (e as Error).message })
  }
  json(res, 404, { error: 'rota desconhecida' })
}

// ---------------------------------------------------------------------------
// Aba Xeque Mate
// ---------------------------------------------------------------------------

async function xmRoute(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const path = url.pathname.replace(/^\/api\/xm\/?/, '')
  const id = url.searchParams.get('id') ?? ''
  try {
    if (path === '' && req.method === 'GET') return json(res, 200, { ...xm.loadXm(), summary: xm.summary(), statuses: xm.ORDER_STATUS, sizes: xm.SIZES })
    if (path === 'pedido') {
      if (req.method === 'POST') {
        const b = await readBody(req)
        return json(res, 200, xm.addOrder(String(b.cliente ?? ''), String(b.itens ?? ''), b.valor, b.pago === true, String(b.obs ?? '')))
      }
      if (req.method === 'PATCH') {
        const b = await readBody(req)
        return json(res, 200, xm.updateOrder(id, { status: b.status, paid: typeof b.pago === 'boolean' ? b.pago : undefined }))
      }
      if (req.method === 'DELETE') return json(res, 200, { ok: xm.removeOrder(id) })
    }
    if (path === 'estoque') {
      if (req.method === 'POST') {
        const b = await readBody(req)
        return json(res, 200, xm.upsertStock(String(b.modelo ?? ''), String(b.cor ?? ''), b.tamanhos ?? {}, b.preco))
      }
      if (req.method === 'PATCH') {
        const b = await readBody(req)
        return json(res, 200, xm.adjustStock(id, String(b.tamanho ?? ''), Number(b.delta) || 0))
      }
      if (req.method === 'DELETE') return json(res, 200, { ok: xm.removeStock(id) })
    }
    if (path === 'ideias/gerar' && req.method === 'POST') return json(res, 200, await xm.generateIdeas(String((await readBody(req)).tema ?? ''), 5))
    if (path === 'ideias') {
      if (req.method === 'POST') {
        const b = await readBody(req)
        const t = (v: unknown, n: number) => String(v ?? '').slice(0, n)
        return json(res, 200, xm.saveIdea({ title: t(b.title, 80), phrase: t(b.phrase, 160), concept: t(b.concept, 400), colors: t(b.colors, 120), placement: t(b.placement, 80) }))
      }
      if (req.method === 'DELETE') return json(res, 200, { ok: xm.removeIdea(id) })
    }
    if (path === 'legenda' && req.method === 'POST') {
      const b = await readBody(req)
      return json(res, 200, { text: await xm.generateCaption(String(b.produto ?? ''), String(b.tom ?? 'rua'), String(b.rede ?? 'instagram')) })
    }
  } catch (e) {
    return json(res, 400, { error: (e as Error).message })
  }
  json(res, 404, { error: 'rota desconhecida' })
}

// ---------------------------------------------------------------------------
// Rotas
// ---------------------------------------------------------------------------

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

async function readBody(req: IncomingMessage, max = 100_000): Promise<any> {
  let raw = ''
  for await (const chunk of req) {
    raw += chunk
    if (raw.length > max) throw new Error('pedido grande demais')
  }
  return raw ? JSON.parse(raw) : {}
}

function serveFile(res: ServerResponse, name: string): void {
  const path = join(WEB, name)
  if (!path.startsWith(WEB) || !existsSync(path)) return json(res, 404, { error: 'não encontrado' })
  let body: string | Buffer = readFileSync(path)
  // O token vai embutido na página: só ela consegue falar com a API.
  if (name === 'index.html') body = body.toString('utf-8').replace('__KAIROS_TOKEN__', TOKEN)
  res.writeHead(200, { 'Content-Type': TYPES[extname(name)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' })
  res.end(body)
}

async function ask(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // Até ~12 MB: a mensagem pode trazer uma imagem colada (print).
  const { text: rawText, image, tela } = await readBody(req, 12_000_000)
  const hasImage = image && typeof image.b64 === 'string'
  const text = typeof rawText === 'string' && rawText.trim() ? rawText : hasImage ? 'O que tem nessa imagem? Se for um erro, explique como resolver.' : tela ? 'O que tem na minha tela? Se for um erro, explique como resolver.' : ''
  if (!text.trim()) return json(res, 400, { error: 'mensagem vazia' })
  if (hasImage || tela) {
    if (busy) return json(res, 409, { error: 'Ainda estou respondendo o pedido anterior.' })
    busy = true
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' })
    const out = (event: unknown) => res.write(JSON.stringify(event) + '\n')
    try {
      out({ type: 'step', tool: tela ? 'ler_tela' : 'ler_imagem', args: {}, result: tela ? 'print da tela' : 'imagem colada' })
      const answer = tela ? await lookAtScreen(text.trim()) : await readImage(text.trim(), String(image.b64), String(image.type ?? 'image/jpeg'))
      agent.record(`${text.trim()} ${tela ? '[print da tela]' : '[imagem]'}`, answer)
      out({ type: 'answer', text: answer })
    } catch (e) {
      out({ type: 'error', message: (e as Error).message })
    } finally {
      busy = false
      res.end()
    }
    return
  }
  if (busy) return json(res, 409, { error: 'Ainda estou respondendo o pedido anterior.' })
  busy = true
  // Resposta em pedaços (uma linha JSON por evento): a página mostra cada passo na hora.
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' })
  send = (event) => res.write(JSON.stringify(event) + '\n')
  try {
    const answer = await agent.ask(text.trim())
    send({ type: 'answer', text: answer })
  } catch (e) {
    send({ type: 'error', message: (e as Error).message })
  } finally {
    send = null
    busy = false
    // Se a página fechou no meio de uma confirmação, considera "não".
    for (const resolve of pendingConfirms.values()) resolve(false)
    pendingConfirms.clear()
    res.end()
  }
}

/** Aba Notas: listar, abrir, criar, salvar e apagar. */
async function notesRoute(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  try {
    if (req.method === 'GET' && url.pathname === '/api/notas') return json(res, 200, await listNoteFiles())
    const name = url.searchParams.get('nome') ?? ''
    if (req.method === 'GET' && url.pathname === '/api/notas/arquivo') return json(res, 200, { nome: name, texto: await readNoteFile(name) })
    if (req.method === 'PUT' && url.pathname === '/api/notas/arquivo') {
      const { texto } = await readBody(req)
      await writeNoteFile(name, String(texto ?? ''))
      return json(res, 200, { ok: true })
    }
    if (req.method === 'POST' && url.pathname === '/api/notas/nova') {
      const { titulo } = await readBody(req)
      const title = String(titulo ?? '').trim() || 'Nova nota'
      const file = newNoteFile(title)
      await writeNoteFile(file, `# ${title}\n\n`)
      return json(res, 200, { nome: file })
    }
    if (req.method === 'DELETE' && url.pathname === '/api/notas/arquivo') {
      await deleteNoteFile(name)
      return json(res, 200, { ok: true })
    }
    json(res, 404, { error: 'rota desconhecida' })
  } catch (e) {
    json(res, 400, { error: (e as Error).message })
  }
}

/** Repasse do vídeo da TV: só endereços da lista de canais (ou apontados pelas playlists deles). */
async function tvProxy(res: ServerResponse, target: string): Promise<void> {
  if (!proxyAllowed(target)) return json(res, 403, { error: 'endereço fora da lista de canais' })
  let upstream: Response
  try {
    upstream = await fetchForProxy(target)
  } catch (e) {
    return json(res, 502, { error: (e as Error).message })
  }
  if (!upstream.ok || !upstream.body) return json(res, upstream.status || 502, { error: `o canal respondeu ${upstream.status}` })
  const type = upstream.headers.get('content-type') ?? ''
  const finalUrl = upstream.url || target
  if (/mpegurl/i.test(type) || /\.m3u8?(\?|$)/i.test(finalUrl)) {
    const text = await upstream.text()
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' })
    return void res.end(rewritePlaylist(text, finalUrl, TOKEN))
  }
  res.writeHead(200, { 'Content-Type': type || 'application/octet-stream', 'Cache-Control': 'no-store' })
  Readable.fromWeb(upstream.body as any)
    .on('error', () => res.end())
    .pipe(res)
}

/**
 * Atende os dois endereços: o do PC (lan = false, só 127.0.0.1) e o do celular (lan = true,
 * na rede, só com o modo celular ligado e só para aparelhos pareados).
 */
async function handle(req: IncomingMessage, res: ServerResponse, lan: boolean): Promise<void> {
  try {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'x'}`)
    if (lan) {
      // Pareamento pelo link do QR code: guarda a sessão no celular e entra.
      if (url.pathname === '/entrar') {
        // O app do Kairos na TV entra com a chave dele (fixa até "Desconectar celulares").
        const tvKey = url.searchParams.get('tv') ?? ''
        const cookie = tvKey ? (tvApp.isTvKey(tvKey) ? pairTrusted('TV LG') : null) : pair(url.searchParams.get('c') ?? '', req)
        if (!cookie) {
          res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' })
          return void res.end(notPairedPage.replace('ainda não está conectado', 'tentou um código de conexão vencido'))
        }
        // Em vez de redirecionar direto, uma página que entra sozinha: a navegação seguinte já é do
        // próprio Kairos, e o cookie vai junto em qualquer navegador.
        res.writeHead(200, { 'Set-Cookie': cookie, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
        return void res.end(
          '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kairos</title>' +
            '<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#05080f;color:#dbe7f5;font:16px system-ui,sans-serif">' +
            '<p>Conectado! Abrindo o Kairos…</p><script>setTimeout(()=>location.replace("/"),400)</script></body>'
        )
      }
      // Filme mandado para a TV: link temporário (a TV não tem como parear).
      if (url.pathname.startsWith('/m/')) {
        if (await media.serveCast(req, res, url.pathname.slice(3).replace(/\/.*$/, ''))) return
        return json(res, 404, { error: 'link vencido' })
      }
      if (!isPaired(req)) {
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' })
        return void res.end(notPairedPage)
      }
      // Ligar, desligar e parear celulares é só pelo PC.
      if (url.pathname.startsWith('/api/celular') || url.pathname.startsWith('/api/casa/tvapp') || url.pathname.startsWith('/api/atualizacao/') || url.pathname === '/api/sair')
        return json(res, 403, { error: 'só pelo PC' })
    } else if (req.headers.host !== `127.0.0.1:${PORT}` && req.headers.host !== `localhost:${PORT}`) {
      // Só aceita o próprio endereço (evita sites que se passam por "localhost").
      return json(res, 403, { error: 'host recusado' })
    }

    if (req.method === 'GET' && !url.pathname.startsWith('/api/')) return serveFile(res, url.pathname === '/' ? 'index.html' : url.pathname.slice(1))

    const token = req.headers['x-kairos-token'] ?? url.searchParams.get('token')
    if (token !== TOKEN) return json(res, 401, { error: 'token inválido' })

    if (url.pathname.startsWith('/api/celular')) return await mobileRoute(req, res, url)
    if (req.method === 'POST' && url.pathname === '/api/sair') {
      // Fecha o Kairos de vez (sem terminal, não tem Ctrl+C).
      json(res, 200, { ok: true })
      console.log('Fechando o Kairos (pedido pela janela).')
      setTimeout(() => process.exit(0), 300)
      return
    }
    if (req.method === 'GET' && url.pathname === '/api/state') {
      return json(res, 200, { history: loadHistory().slice(-60), facts: loadFacts(), busy })
    }
    if (req.method === 'POST' && url.pathname === '/api/ask') return await ask(req, res)
    if (req.method === 'GET' && url.pathname === '/api/painel') {
      // Cada parte vem por conta própria: se uma falhar, as outras aparecem.
      const city = process.env.KAIROS_CITY?.trim()
      const [w, q, n, pc] = await Promise.allSettled([city ? weather(city) : Promise.resolve(null), quotes(), news(url.searchParams.get('assunto') ?? ''), pcDetails()])
      const value = <T>(r: PromiseSettledResult<T>) => (r.status === 'fulfilled' ? r.value : null)
      const error = (r: PromiseSettledResult<unknown>) => (r.status === 'rejected' ? (r.reason as Error).message : null)
      return json(res, 200, {
        user: process.env.KAIROS_USER?.trim() || '',
        city: city || '',
        weather: value(w),
        quotes: value(q),
        news: value(n),
        pc: value(pc),
        errors: { weather: error(w), quotes: error(q), news: error(n) }
      })
    }
    if (req.method === 'GET' && url.pathname === '/api/pc') return json(res, 200, await pcDetails())
    if (url.pathname === '/api/favoritos') {
      try {
        if (req.method === 'GET') return json(res, 200, listFavorites())
        if (req.method === 'POST') {
          const { kind, id, name, data } = await readBody(req)
          return json(res, 200, addFavorite(kind as FavKind, String(id ?? ''), String(name ?? ''), data && typeof data === 'object' ? data : {}))
        }
        if (req.method === 'DELETE') return json(res, 200, { ok: removeFavorite(url.searchParams.get('kind') ?? '', url.searchParams.get('id') ?? '') })
      } catch (e) {
        return json(res, 400, { error: (e as Error).message })
      }
    }
    if (req.method === 'GET' && url.pathname === '/api/tv/repasse') return await tvProxy(res, url.searchParams.get('u') ?? '')
    if (req.method === 'GET' && url.pathname === '/api/tv/canais') {
      try {
        const p = url.searchParams
        return json(res, 200, await searchChannels({ country: p.get('pais') ?? '', category: p.get('categoria') ?? '', q: p.get('q') ?? '' }))
      } catch (e) {
        return json(res, 502, { error: (e as Error).message })
      }
    }
    if (req.method === 'GET' && url.pathname === '/api/tv/status') {
      const ids = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean).slice(0, 400)
      return json(res, 200, await channelsStatus(ids))
    }
    if (req.method === 'GET' && url.pathname === '/api/tv/canal') {
      const c = await channelById(url.searchParams.get('id') ?? '').catch(() => null)
      return c ? json(res, 200, c) : json(res, 404, { error: 'canal não encontrado' })
    }
    if (req.method === 'GET' && url.pathname === '/api/tv/filtros') {
      try {
        return json(res, 200, { countries: await channelCountries(), categories: CATEGORIES, genres: Object.keys(GENRES) })
      } catch (e) {
        return json(res, 502, { error: (e as Error).message })
      }
    }
    if (req.method === 'GET' && url.pathname === '/api/tv/filmes') {
      try {
        const p = url.searchParams
        return json(res, 200, await searchMovies({ q: p.get('q') ?? '', genre: p.get('genero') ?? '', page: Number(p.get('pagina')) || 1, portuguese: p.get('pt') === '1', newest: p.get('ordem') === 'novos' }))
      } catch (e) {
        return json(res, 502, { error: (e as Error).message })
      }
    }
    if (req.method === 'GET' && url.pathname === '/api/radios') {
      try {
        return json(res, 200, await radiosCompact())
      } catch (e) {
        return json(res, 502, { error: (e as Error).message })
      }
    }
    if (req.method === 'GET' && url.pathname === '/api/radios/uma') {
      const r = await radioById(url.searchParams.get('id') ?? '').catch(() => null)
      return r ? json(res, 200, r) : json(res, 404, { error: 'rádio não encontrada' })
    }
    if (req.method === 'GET' && url.pathname === '/api/radios/busca') {
      return json(res, 200, await searchRadios(url.searchParams.get('q') ?? '', url.searchParams.get('pais') ?? '').catch(() => []))
    }
    if (req.method === 'POST' && url.pathname === '/api/radios/tocar') {
      const { id } = await readBody(req)
      return json(res, 200, { url: await clickRadio(String(id ?? '')) })
    }
    if (req.method === 'GET' && url.pathname === '/api/cameras/mundo') {
      // ?lugar=Paris | ?lat=..&lng=..&raio=.. | nada = as mais vistas
      try {
        const place = url.searchParams.get('lugar')?.trim()
        const lat = Number(url.searchParams.get('lat'))
        const lng = Number(url.searchParams.get('lng'))
        const byPoint = !place && url.searchParams.has('lat') && Number.isFinite(lat) && Number.isFinite(lng)
        // Fotos (Windy) e vídeo ao vivo (YouTube) em paralelo; se um falhar, o outro aparece.
        const [photos, live] = await Promise.allSettled([
          place ? camsForPlace(place) : byPoint ? camsNear(lat, lng, Number(url.searchParams.get('raio')) || 150, 'perto do centro da tela') : popularCams(),
          byPoint || !youtubeKey() ? Promise.resolve(null) : liveCams(place ?? '')
        ])
        const p = photos.status === 'fulfilled' ? photos.value : { cameras: [], total: 0, where: place ?? '' }
        return json(res, 200, {
          ...p,
          error: photos.status === 'rejected' ? (photos.reason as Error).message : undefined,
          live: live.status === 'fulfilled' ? (live.value ?? []) : [],
          liveError: live.status === 'rejected' ? (live.reason as Error).message : !youtubeKey() && !byPoint ? 'sem YOUTUBE_KEY' : undefined
        })
      } catch (e) {
        return json(res, 200, { cameras: [], total: 0, where: '', error: (e as Error).message, live: [] })
      }
    }
    if (req.method === 'GET' && url.pathname === '/api/cameras') return json(res, 200, await allCameras(url.searchParams.has('atualizar')))
    if (req.method === 'POST' && url.pathname === '/api/cameras') {
      const { nome, link, cidade } = await readBody(req)
      try {
        return json(res, 200, addUserCamera(String(nome ?? ''), String(link ?? ''), String(cidade ?? '')))
      } catch (e) {
        return json(res, 400, { error: (e as Error).message })
      }
    }
    if (req.method === 'DELETE' && url.pathname === '/api/cameras') return json(res, 200, { ok: removeUserCamera(url.searchParams.get('id') ?? '') })
    if (url.pathname.startsWith('/api/notas')) return await notesRoute(req, res, url)
    if (url.pathname === '/api/lembretes') {
      if (req.method === 'GET') return json(res, 200, { items: listReminders(), briefingTime: briefingTime(), ntfy: Boolean(process.env.KAIROS_NTFY?.trim()) })
      if (req.method === 'POST') {
        const { texto, quando, repetir, alarme } = await readBody(req)
        const at = parseWhen(String(quando ?? ''))
        if (!at) return json(res, 400, { error: 'Horário inválido.' })
        try {
          return json(res, 200, addReminder(String(texto ?? ''), at, (String(repetir ?? 'nao') as Repeat), alarme === true))
        } catch (e) {
          return json(res, 400, { error: (e as Error).message })
        }
      }
      if (req.method === 'DELETE') return json(res, 200, { removed: removeReminders(url.searchParams.get('id') ?? '').length })
    }
    if (req.method === 'POST' && url.pathname === '/api/lembretes/adiar') {
      const { id, minutos } = await readBody(req)
      const r = snooze(String(id ?? ''), Number(minutos) || 10)
      return r ? json(res, 200, r) : json(res, 404, { error: 'lembrete não encontrado' })
    }
    if (req.method === 'POST' && url.pathname === '/api/lembretes/briefing') {
      const { horario } = await readBody(req)
      return json(res, 200, { briefingTime: setBriefingTime(String(horario ?? '')) })
    }
    if (url.pathname === '/api/agenda') {
      if (req.method === 'GET') return json(res, 200, calendarState())
      if (req.method === 'POST') {
        try {
          await addCalendarUrl(String((await readBody(req)).url ?? ''))
          await syncCalendars()
          return json(res, 200, calendarState())
        } catch (e) {
          return json(res, 400, { error: (e as Error).message })
        }
      }
      if (req.method === 'DELETE') {
        removeCalendarUrls()
        return json(res, 200, calendarState())
      }
    }
    if (req.method === 'POST' && url.pathname === '/api/agenda/atualizar') {
      await syncCalendars().catch(() => {})
      return json(res, 200, calendarState())
    }
    if (url.pathname.startsWith('/api/midia')) return await mediaRoute(req, res, url)
    if (url.pathname.startsWith('/api/casa/')) return await casaRoute(req, res, url)
    if (url.pathname.startsWith('/api/xm')) return await xmRoute(req, res, url)
    if (url.pathname.startsWith('/api/conteudo')) {
      const path = url.pathname.replace(/^\/api\/conteudo\/?/, '')
      try {
        if (path === '' && req.method === 'GET') return json(res, 200, { ...content.loadContent(), tags: content.hashtagsFor(content.loadContent()), apify: Boolean(content.apifyToken()), youtubeKey: Boolean(process.env.YOUTUBE_KEY?.trim()) })
        if (path === 'temas' && req.method === 'POST') {
          const b = await readBody(req)
          return json(res, 200, content.setTopics(Array.isArray(b.temas) ? b.temas : [], typeof b.sobre === 'string' ? b.sobre : undefined, Array.isArray(b.hashtags) ? b.hashtags : undefined))
        }
        if (path === 'buscar' && req.method === 'POST') {
          const b = await readBody(req)
          const platforms = (Array.isArray(b.plataformas) ? b.plataformas : ['youtube']).filter((p: string) => ['youtube', 'tiktok', 'instagram'].includes(p))
          const r = await content.fetchContent(Number(b.dias) || 30, platforms)
          return json(res, 200, { ...r, items: r.items.slice(0, 200) })
        }
        if (path === 'analisar' && req.method === 'POST') {
          const b = await readBody(req)
          const items = (Array.isArray(b.itens) ? b.itens : []).slice(0, 45)
          return json(res, 200, await content.analyze(items, content.loadContent().about, String(b.foco ?? '')))
        }
        if (path === 'ideias' && req.method === 'POST') {
          const b = await readBody(req)
          return json(res, 200, content.saveIdeaC({ kind: String(b.kind ?? ''), title: String(b.title ?? '').slice(0, 120), hook: String(b.hook ?? '').slice(0, 300), script: (Array.isArray(b.script) ? b.script : []).slice(0, 8).map(String), caption: String(b.caption ?? '').slice(0, 600), platform: String(b.platform ?? '').slice(0, 80), basedOn: String(b.basedOn ?? '').slice(0, 80), why: b.why ? String(b.why).slice(0, 400) : undefined }))
        }
        if (path === 'ideias' && req.method === 'DELETE') return json(res, 200, { ok: content.removeIdeaC(url.searchParams.get('id') ?? '') })
      } catch (e) {
        return json(res, 502, { error: (e as Error).message })
      }
      return json(res, 404, { error: 'rota desconhecida' })
    }
    if (url.pathname === '/api/rotinas' && req.method === 'GET') return json(res, 200, listRoutines().map((r) => ({ ...r, text: describeRoutine(r) })))
    if (url.pathname === '/api/rotinas' && req.method === 'DELETE') {
      const r = listRoutines().find((x) => x.id === url.searchParams.get('id'))
      if (r) removeRoutine(r.name)
      return json(res, 200, { ok: Boolean(r) })
    }
    if (url.pathname === '/api/rotinas/rodar' && req.method === 'POST') {
      const { id } = await readBody(req)
      const r = listRoutines().find((x) => x.id === String(id))
      if (!r) return json(res, 404, { error: 'rotina não encontrada' })
      return json(res, 200, { lines: await runRoutine(r) })
    }
    if (url.pathname === '/api/timer') {
      if (req.method === 'GET') return json(res, 200, timerStatus())
      if (req.method === 'DELETE') return json(res, 200, { cancelled: cancelTimer() })
      if (req.method === 'POST') {
        const { minutos, alvos, pc } = await readBody(req)
        try {
          return json(res, 200, startTimer(Number(minutos), (Array.isArray(alvos) ? alvos : []) as Target[], pc === 'desligar' ? 'desligar' : 'suspender'))
        } catch (e) {
          return json(res, 400, { error: (e as Error).message })
        }
      }
    }
    if (req.method === 'GET' && url.pathname === '/api/briefing') return json(res, 200, { text: await briefing() })
    // Raios e nuvens: a imagem da NOAA, passada adiante (a tela lê os pixels).
    if (req.method === 'GET' && (url.pathname === '/api/geo/raios.png' || url.pathname === '/api/geo/nuvens.png')) {
      try {
        const img = url.pathname.endsWith('raios.png') ? await earth.lightningImage() : await earth.cloudsImage()
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'X-Kairos-At': String(img.at) })
        return void res.end(img.png)
      } catch (e) {
        return json(res, 502, { error: (e as Error).message })
      }
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/geo/')) {
      try {
        return json(res, 200, await geoRoute(url))
      } catch (e) {
        return json(res, 502, { error: (e as Error).message })
      }
    }
    if (url.pathname.startsWith('/api/contas')) {
      try {
        if (req.method === 'GET' && url.pathname === '/api/contas') {
          const all = bills.loadContas()
          const open = bills.openContas()
          const paid = all.filter((c) => c.status === 'paga').sort((a, b) => (b.pagaEm ?? '').localeCompare(a.pagaEm ?? '')).slice(0, 8)
          return json(res, 200, { open: open.map((c) => ({ ...c, text: bills.describeConta(c) })), paid: paid.map((c) => ({ ...c, text: bills.describeConta(c) })) })
        }
        if (req.method === 'POST' && url.pathname === '/api/contas/ler') {
          const { b64, linha, nome } = await readBody(req, 16_000_000)
          const r = b64 ? await bills.readDocument(Buffer.from(String(b64), 'base64')) : bills.readLine(String(linha ?? ''), String(nome ?? ''))
          return json(res, 200, r)
        }
        if (req.method === 'POST' && url.pathname === '/api/contas/salvar') {
          const { id, beneficiario, vencimento } = await readBody(req)
          return json(res, 200, bills.saveReading(String(id ?? ''), { beneficiario: String(beneficiario ?? ''), vencimento: String(vencimento ?? '') }))
        }
        if (req.method === 'POST' && url.pathname === '/api/contas/pagar') {
          const { id, paga } = await readBody(req)
          return json(res, 200, bills.markPaid(String(id ?? ''), paga !== false))
        }
        if (req.method === 'DELETE' && url.pathname === '/api/contas') return json(res, 200, { ok: bills.removeConta(String(url.searchParams.get('id') ?? '')) })
      } catch (e) {
        return json(res, 400, { error: (e as Error).message })
      }
    }
    if (url.pathname.startsWith('/api/atualizacao')) {
      if (req.method === 'GET') return json(res, 200, updateInfo())
      if (req.method === 'POST' && url.pathname === '/api/atualizacao/conferir') return json(res, 200, await checkUpdates())
      if (req.method === 'POST' && url.pathname === '/api/atualizacao/aplicar') return json(res, 200, await applyUpdate())
    }
    if (url.pathname === '/api/avisos') {
      if (req.method === 'GET')
        return json(res, 200, listWatchers().map((w) => ({ id: w.id, label: w.label, text: describeWatcher(w), lastAnswer: w.lastAnswer ?? '', lastAlert: w.lastAlert ?? '', lastCheck: w.lastCheck ?? 0, error: w.lastError ?? '' })))
      if (req.method === 'DELETE') {
        stopWatcher(String(url.searchParams.get('id') ?? ''))
        return json(res, 200, { ok: true })
      }
    }
    if (req.method === 'POST' && url.pathname === '/api/confirm') {
      const { id, approved } = await readBody(req)
      const resolve = pendingConfirms.get(String(id))
      if (!resolve) return json(res, 404, { error: 'confirmação não encontrada' })
      pendingConfirms.delete(String(id))
      resolve(approved === true)
      return json(res, 200, { ok: true })
    }
    if (req.method === 'POST' && url.pathname === '/api/clear') {
      if (busy) return json(res, 409, { error: 'Espere a resposta terminar.' })
      agent.clear()
      return json(res, 200, { ok: true })
    }
    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' })
      res.write(': conectado\n\n')
      listeners.add(res)
      req.on('close', () => listeners.delete(res))
      return
    }
    json(res, 404, { error: 'rota desconhecida' })
  } catch (e) {
    if (!res.headersSent) json(res, 500, { error: (e as Error).message })
    else res.end()
  }
}

const server = createServer((req, res) => handle(req, res, false))
// Relógio dos lembretes, alarmes e briefing automático.
startReminders()
// Encomendas: confere de 2 em 2 horas (só com a chave do 17TRACK).
startPackages()
// Rotinas com horário.
startRoutines()
// Agenda do Google (iCal): baixa de 15 em 15 min e avisa antes de cada compromisso.
startCalendar()
// "Me avisa quando…": volta a acompanhar o que estava ativo.
startWatchers()
// Contas a pagar: aviso na véspera, no dia e no atraso.
bills.startBills()
// Atualizações: confere o GitHub a cada 30 min.
startUpdates()

// ---------------------------------------------------------------------------
// Modo celular
// ---------------------------------------------------------------------------

let lanServer: Server | null = null
let lanError = ''

function startLan(): Promise<void> {
  if (lanServer) return Promise.resolve()
  return new Promise((resolve) => {
    const s = createServer((req, res) => handle(req, res, true))
    s.on('error', (e: NodeJS.ErrnoException) => {
      lanError = e.code === 'EADDRINUSE' ? `a porta ${LAN_PORT} já está em uso` : e.message
      lanServer = null
      resolve()
    })
    s.listen(LAN_PORT, '0.0.0.0', () => {
      lanServer = s
      lanError = ''
      console.log(`Modo celular ligado na porta ${LAN_PORT}.`)
      resolve()
    })
  })
}

function stopLan(): void {
  lanServer?.close()
  lanServer?.closeAllConnections?.()
  lanServer = null
}

function mobileStatus() {
  const addresses = lanAddresses().map((a) => ({ ...a, url: `http://${a.ip}:${LAN_PORT}/entrar?c=${currentCode()}` }))
  return { enabled: Boolean(lanServer), port: LAN_PORT, error: lanError, addresses, devices: devices() }
}

async function mobileRoute(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (req.method === 'GET' && url.pathname === '/api/celular') return json(res, 200, mobileStatus())
  if (req.method === 'POST' && url.pathname === '/api/celular') {
    const { ligar } = await readBody(req)
    if (ligar) await startLan()
    else stopLan()
    return json(res, 200, mobileStatus())
  }
  if (req.method === 'POST' && url.pathname === '/api/celular/desconectar') {
    disconnectAll()
    tvApp.rotateTvKey()
    return json(res, 200, mobileStatus())
  }
  json(res, 404, { error: 'rota desconhecida' })
}

// KAIROS_CELULAR=1 no .env: já abre com o modo celular ligado.
// Com o app da TV instalado, o endereço de rede também já abre ligado (senão a TV não entra).
if (process.env.KAIROS_CELULAR?.trim() === '1' || tvApp.tvAppInstalled()) setTimeout(() => void startLan(), process.env.KAIROS_RESTART ? 3000 : 0)

// ---------------------------------------------------------------------------
// Abrir a janela
// ---------------------------------------------------------------------------

/** No Windows, abre no Edge (ou Chrome) em modo app: janela própria, sem barra de endereço. */
function openWindow(url: string): void {
  if (process.env.KAIROS_NO_WINDOW) return
  const local = process.env.LOCALAPPDATA ?? ''
  const candidates = isWindows
    ? [
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        join(local, 'Google\\Chrome\\Application\\chrome.exe')
      ]
    : []
  const browser = candidates.find((p) => existsSync(p))
  if (browser) {
    spawn(browser, [`--app=${url}`, '--window-size=1200,800'], { detached: true, stdio: 'ignore' }).unref()
  } else {
    openUrl(url).catch(() => console.log(`Abra no navegador: ${url}`))
  }
}

server.listen(PORT, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${PORT}/`
  console.log(`Kairos rodando em ${url}  (Ctrl+C para fechar)`)
  openWindow(url)
})

let restartTries = 0
server.on('error', async (e: NodeJS.ErrnoException) => {
  // Reabrindo depois de atualizar: o Kairos antigo ainda está fechando, espera a porta liberar.
  if (e.code === 'EADDRINUSE' && process.env.KAIROS_RESTART && restartTries++ < 40) {
    setTimeout(() => server.listen(PORT, '127.0.0.1'), 500)
    return
  }
  if (e.code === 'EADDRINUSE') {
    // Clicou no ícone com o Kairos já aberto (ou rodando em segundo plano): só abre a janela.
    const url = `http://127.0.0.1:${PORT}/`
    const page = await fetch(url, { signal: AbortSignal.timeout(3000) })
      .then((r) => r.text())
      .catch(() => '')
    if (page.includes('kairos-token')) {
      console.log('O Kairos já está rodando: abrindo a janela.')
      openWindow(url)
      setTimeout(() => process.exit(0), 1500)
      return
    }
    console.log(`A porta ${PORT} está em uso por outro programa. Mude KAIROS_PORT no .env.`)
  } else console.log(e.message)
  process.exit(1)
})

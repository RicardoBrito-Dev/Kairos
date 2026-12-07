// Meus filmes: os vídeos que estão nas suas pastas (KAIROS_FILMES no .env), tocando no PC, no
// celular e na TV LG, com legenda .srt quando tiver. E torrent: cola um link magnet (ou .torrent)
// e o filme começa a tocar enquanto baixa (pacote opcional "webtorrent": npm install webtorrent).
// O que baixa vai para a pasta Torrents dentro da primeira pasta de filmes, e depois aparece na
// biblioteca. Use só conteúdo legal: domínio público, Creative Commons ou arquivos seus.

import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, extname, join, relative, resolve, sep } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Readable } from 'node:stream'
import { dataDir } from './memory.ts'

const VIDEO_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.ts': 'video/mp2t'
}

export interface Movie {
  id: string
  title: string
  year?: string
  file: string
  folder: string
  size: number
  ext: string
  subtitle: boolean
  added: number
  /** O navegador consegue tocar direto (mp4/webm); mkv e avi podem não ir. */
  playable: boolean
}

export const movieDirs = (): string[] => {
  const dirs = (process.env.KAIROS_FILMES ?? '')
    .split(/[;|]/)
    .map((d) => d.trim())
    .filter(Boolean)
    .map((d) => resolve(d))
  return dirs.length ? dirs : []
}

export const torrentDir = (): string => {
  const first = movieDirs()[0]
  const dir = first ? join(first, 'Torrents') : join(dataDir(), 'torrents')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

/** "Nosferatu.1922.1080p.BluRay.x264-GRP.mp4" → título "Nosferatu", ano "1922". */
export function cleanTitle(file: string): { title: string; year?: string } {
  let name = basename(file, extname(file)).replace(/[._]+/g, ' ')
  const year = name.match(/\b(19[2-9]\d|20[0-4]\d)\b/)?.[1]
  name = name
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\b(19[2-9]\d|20[0-4]\d)\b.*$/, '')
    .replace(/\b(2160p|1080p|720p|480p|4k|uhd|hdr|x264|x265|h264|h265|hevc|bluray|brrip|bdrip|web ?dl|webrip|hdtv|dvdrip|aac|ac3|dts|dual|dublado|legendado|nacional|remux|proper|repack)\b.*$/i, '')
    .replace(/\s+-\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return { title: name || basename(file), year }
}

const idOf = (dirIndex: number, rel: string) => Buffer.from(`${dirIndex}:${rel}`).toString('base64url')

function pathOf(id: string): string | null {
  try {
    const raw = Buffer.from(id, 'base64url').toString()
    const i = raw.indexOf(':')
    const dir = movieDirs()[Number(raw.slice(0, i))]
    if (!dir) return null
    const full = resolve(dir, raw.slice(i + 1))
    // Nunca sai da pasta de filmes.
    if (full !== dir && !full.startsWith(dir + sep)) return null
    return full
  } catch {
    return null
  }
}

let cache: { at: number; list: Movie[] } | null = null

export async function library(refresh = false): Promise<Movie[]> {
  if (cache && !refresh && Date.now() - cache.at < 5 * 60_000) return cache.list
  const list: Movie[] = []
  const dirs = movieDirs()
  for (let d = 0; d < dirs.length; d++) {
    const stack = [dirs[d]]
    while (stack.length && list.length < 5000) {
      const dir = stack.pop()!
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        continue
      }
      for (const e of entries) {
        if (e.name.startsWith('.')) continue
        const full = join(dir, e.name)
        if (e.isDirectory()) stack.push(full)
        else if (e.isFile() && VIDEO_EXT[extname(e.name).toLowerCase()]) {
          const st = await stat(full).catch(() => null)
          // Amostras e trailers pequenos ficam de fora.
          if (!st || st.size < 30 * 1024 * 1024 || /\bsample\b/i.test(e.name)) continue
          const ext = extname(e.name).toLowerCase()
          const { title, year } = cleanTitle(e.name)
          list.push({
            id: idOf(d, relative(dirs[d], full)),
            title,
            year,
            file: e.name,
            folder: relative(dirs[d], dir) || basename(dirs[d]),
            size: st.size,
            ext,
            subtitle: existsSync(full.slice(0, -ext.length) + '.srt') || existsSync(full.slice(0, -ext.length) + '.pt-BR.srt') || existsSync(full.slice(0, -ext.length) + '.pt.srt'),
            added: st.mtimeMs,
            playable: ['.mp4', '.m4v', '.webm', '.mov'].includes(ext)
          })
        }
      }
    }
  }
  list.sort((a, b) => b.added - a.added)
  cache = { at: Date.now(), list }
  return list
}

// ---------------------------------------------------------------------------
// Tocar (com "Range": o player pula para qualquer ponto do filme)
// ---------------------------------------------------------------------------

export function sendRange(req: IncomingMessage, res: ServerResponse, size: number, type: string, open: (start: number, end: number) => Readable): void {
  const range = /bytes=(\d*)-(\d*)/.exec(String(req.headers.range ?? ''))
  let start = 0
  let end = size - 1
  if (range) {
    if (range[1]) start = Number(range[1])
    if (range[2]) end = Math.min(size - 1, Number(range[2]))
    if (!range[1] && range[2]) start = Math.max(0, size - Number(range[2]))
  }
  if (start >= size || start > end) {
    res.writeHead(416, { 'Content-Range': `bytes */${size}` })
    return void res.end()
  }
  res.writeHead(range ? 206 : 200, {
    'Content-Type': type,
    'Content-Length': end - start + 1,
    'Accept-Ranges': 'bytes',
    ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
    'Cache-Control': 'no-store'
  })
  if (req.method === 'HEAD') return void res.end()
  const stream = open(start, end)
  stream.on('error', () => res.destroy())
  res.on('close', () => stream.destroy())
  stream.pipe(res)
}

export function streamFile(req: IncomingMessage, res: ServerResponse, id: string): void {
  const full = pathOf(id)
  if (!full || !existsSync(full)) {
    res.writeHead(404)
    return void res.end()
  }
  const size = statSync(full).size
  sendRange(req, res, size, VIDEO_EXT[extname(full).toLowerCase()] ?? 'application/octet-stream', (start, end) => createReadStream(full, { start, end }))
}

/** Legenda .srt ao lado do filme, convertida para o formato do navegador (WebVTT). */
export async function subtitleVtt(id: string): Promise<string | null> {
  const full = pathOf(id)
  if (!full) return null
  const base = full.slice(0, -extname(full).length)
  for (const cand of [`${base}.pt-BR.srt`, `${base}.pt.srt`, `${base}.srt`]) {
    if (!existsSync(cand)) continue
    let text = await readFile(cand, 'utf-8')
    // Legenda antiga em Latin-1 aparece com "�": relê nesse formato.
    if (text.includes('�')) text = (await readFile(cand)).toString('latin1')
    return srtToVtt(text)
  }
  return null
}

export function srtToVtt(srt: string): string {
  return (
    'WEBVTT\n\n' +
    srt
      .replace(/\r/g, '')
      .replace(/^﻿/, '')
      .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
      .replace(/^\d+\n(?=\d{2}:\d{2}:\d{2}\.\d{3} -->)/gm, '')
      .trim() +
    '\n'
  )
}

// ---------------------------------------------------------------------------
// Torrent (opcional: precisa do pacote webtorrent)
// ---------------------------------------------------------------------------

let client: any = null
let loadError = ''

async function torrentClient(): Promise<any> {
  if (client) return client
  try {
    // Pacote opcional: só é carregado se a pessoa instalar (npm install webtorrent).
    const mod: any = await import('webtorrent' as string)
    const WebTorrent = mod.default ?? mod
    client = new WebTorrent({ maxConns: 80 })
    client.on('error', (e: Error) => (loadError = e.message))
    return client
  } catch {
    throw new Error('para tocar torrent, instale o pacote uma vez: na pasta do Kairos rode "npm install webtorrent" e reinicie')
  }
}

export const torrentReady = async (): Promise<boolean> => {
  try {
    await import('webtorrent' as string)
    return true
  } catch {
    return false
  }
}

export interface TorrentInfo {
  hash: string
  name: string
  progress: number
  downloadSpeed: number
  uploadSpeed: number
  peers: number
  ready: boolean
  size: number
  timeRemaining: number
  files: { index: number; name: string; size: number; playable: boolean; video: boolean }[]
  error?: string
}

const info = (t: any): TorrentInfo => ({
  hash: String(t.infoHash),
  name: String(t.name ?? 'carregando…'),
  progress: Math.round((t.progress ?? 0) * 1000) / 10,
  downloadSpeed: Math.round(t.downloadSpeed ?? 0),
  uploadSpeed: Math.round(t.uploadSpeed ?? 0),
  peers: Number(t.numPeers ?? 0),
  ready: Boolean(t.ready),
  size: Number(t.length ?? 0),
  timeRemaining: Number.isFinite(t.timeRemaining) ? Math.round(t.timeRemaining / 1000) : -1,
  files: (t.files ?? []).map((f: any, index: number) => {
    const ext = extname(String(f.name)).toLowerCase()
    return { index, name: String(f.name), size: Number(f.length), video: Boolean(VIDEO_EXT[ext]), playable: ['.mp4', '.m4v', '.webm', '.mov'].includes(ext) }
  }),
  error: loadError || undefined
})

/** Link magnet, endereço de um .torrent ou o código (hash) do torrent. */
export function validTorrentRef(ref: string): string {
  const r = ref.trim()
  if (/^magnet:\?xt=urn:btih:[a-z0-9]{32,40}/i.test(r)) return r
  if (/^[a-f0-9]{40}$/i.test(r)) return `magnet:?xt=urn:btih:${r}`
  if (/^https?:\/\/\S+\.torrent(\?\S*)?$/i.test(r)) return r
  throw new Error('isso não parece um link magnet nem um .torrent')
}

export async function addTorrent(ref: string): Promise<TorrentInfo> {
  const c = await torrentClient()
  const magnet = validTorrentRef(ref)
  const existing = await c.get(magnet)
  if (existing) return info(existing)
  return new Promise((resolveP, reject) => {
    const t = c.add(magnet, { path: torrentDir() })
    const fail = (e: Error) => reject(new Error(`o torrent não abriu: ${e.message}`))
    t.once('error', fail)
    // Já devolve, mesmo antes de achar as pessoas (a tela vai mostrando o progresso).
    t.once('infoHash', () => {
      t.off?.('error', fail)
      resolveP(info(t))
    })
    t.on('ready', () => {
      // Baixa só o maior vídeo (o filme), não os extras.
      const videos = t.files.filter((f: any) => VIDEO_EXT[extname(f.name).toLowerCase()])
      const main = videos.sort((a: any, b: any) => b.length - a.length)[0]
      if (main) for (const f of t.files) if (f !== main && !/\.srt$/i.test(f.name)) f.deselect?.()
    })
  })
}

export async function listTorrents(): Promise<TorrentInfo[]> {
  if (!client) return []
  return client.torrents.map(info)
}

export async function removeTorrent(hash: string): Promise<boolean> {
  if (!client) return false
  const t = await client.get(hash)
  if (!t) return false
  // O que já baixou fica na pasta (vira filme da biblioteca quando terminar).
  await new Promise<void>((r) => client.remove(hash, { destroyStore: false }, () => r()))
  return true
}

export async function streamTorrent(req: IncomingMessage, res: ServerResponse, hash: string, index: number): Promise<void> {
  const t = client ? await client.get(hash) : null
  const file = t?.files?.[index]
  if (!file) {
    res.writeHead(404)
    return void res.end()
  }
  const ext = extname(String(file.name)).toLowerCase()
  sendRange(req, res, Number(file.length), VIDEO_EXT[ext] ?? 'application/octet-stream', (start, end) => file.createReadStream({ start, end }))
}

// ---------------------------------------------------------------------------
// Links curtos para a TV (a TV não tem a chave do Kairos: ganha um link temporário)
// ---------------------------------------------------------------------------

const casts = new Map<string, { kind: 'arquivo' | 'torrent'; id: string; index: number; until: number }>()

export function castToken(kind: 'arquivo' | 'torrent', id: string, index = 0): string {
  const token = randomBytes(12).toString('base64url')
  casts.set(token, { kind, id, index, until: Date.now() + 8 * 3_600_000 })
  for (const [k, v] of casts) if (v.until < Date.now()) casts.delete(k)
  return token
}

export async function serveCast(req: IncomingMessage, res: ServerResponse, token: string): Promise<boolean> {
  const c = casts.get(token)
  if (!c || c.until < Date.now()) return false
  if (c.kind === 'arquivo') streamFile(req, res, c.id)
  else await streamTorrent(req, res, c.id, c.index)
  return true
}

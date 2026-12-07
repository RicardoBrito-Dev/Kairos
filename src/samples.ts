// Organizador de samples: varre as pastas de samples e drumkits, separa por tipo (kick, snare,
// 808, loop…) e descobre BPM e tom. Primeiro pelo nome do arquivo ("Dark Keys 90bpm Am.wav");
// nos .wav sem essa informação, ouvindo o áudio aqui mesmo, sem programas extras:
//   - BPM de loop: pela duração (loops têm um número exato de compassos)
//   - tom de loop/melodia: pelas notas que mais aparecem (cromagrama + perfis de Krumhansl)
//   - nota de 808 e baixo: pela frequência mais forte no grave
// O índice fica em samples.json (pasta de dados do Kairos). Nada é movido nem apagado:
// "organizar" só COPIA para uma pasta nova, separada por tipo.

import { copyFile, mkdir, open, readdir, stat } from 'node:fs/promises'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, relative } from 'node:path'
import { dataDir } from './memory.ts'

export const AUDIO_EXT = new Set(['.wav', '.aif', '.aiff', '.mp3', '.flac', '.ogg', '.m4a'])

export interface Sample {
  /** Caminho relativo à pasta escaneada. */
  path: string
  type: string
  bpm?: number
  key?: string
  /** Nota de 808/baixo ("F1"). */
  note?: string
  dur?: number
  /** De onde veio o BPM/tom: nome do arquivo ou análise do áudio. */
  from?: 'nome' | 'audio'
  size: number
}

export interface SampleIndex {
  root: string
  at: number
  files: Sample[]
  analyzed: number
}

// ---------------------------------------------------------------------------
// Tipo, BPM e tom pelo nome
// ---------------------------------------------------------------------------

const TYPES: [RegExp, string][] = [
  [/\b808s?\b/, '808'],
  [/drum ?loop|drums? loops?|\bbreaks?\b|breakbeat|top ?loop|perc ?loop/, 'Loop de bateria'],
  [/\bkicks?\b|\bkik\b|\bbd\b|bass ?drum/, 'Kick'],
  [/\bsnares?\b|\bsnr\b|\bsd\b|\brims?(hot)?\b/, 'Snare'],
  [/\bclaps?\b|\bclp\b|\bsnap\b/, 'Clap'],
  [/hi ?-?hats?|\bhats?\b|\bhh\b|\boh\b|\bch\b|open ?hat|closed ?hat/, 'Hi-hat'],
  [/\bcrash|\bride\b|cymbal|prato/, 'Prato'],
  [/\bperc|shaker|tamb|conga|bongo|cowbell|\btoms?\b|clave|block/, 'Percussão'],
  [/\bvox\b|vocal|\bvoz\b|acapella|a cappella|chant|ad ?libs?|phrase/, 'Vocal'],
  [/\bfx\b|\bsfx\b|riser|sweep|impact|uplifter|downlifter|transition|noise|vinyl|crackle|foley|scratch/, 'FX'],
  [/\bbass\b|\bbaixo\b|sub ?bass/, 'Baixo'],
  [/loop|melod|chord|keys|piano|guitar|guitarra|violao|synth|\bpad\b|\blead\b|strings|brass|flute|bell|pluck|rhodes|organ|sample/, 'Loop/Melodia']
]

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[_\-.()[\]]+/g, ' ')
    .replace(/\s+/g, ' ')

export function typeOf(relPath: string): string {
  const name = norm(basename(relPath, extname(relPath)))
  const folders = norm(dirname(relPath))
  return TYPES.find(([re]) => re.test(name))?.[1] ?? TYPES.find(([re]) => re.test(folders))?.[1] ?? 'Outro'
}

export function bpmFromName(name: string): number | undefined {
  const s = norm(name)
  const m = s.match(/(\d{2,3}(?:[.,]\d)?) ?bpm/) ?? s.match(/bpm ?(\d{2,3})/) ?? s.match(/(?:^| )(\d{2,3})(?= |$)/)
  const n = m ? Number(m[1].replace(',', '.')) : NaN
  return n >= 55 && n <= 200 ? Math.round(n) : undefined
}

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const FLATS: Record<string, string> = { DB: 'C#', EB: 'D#', GB: 'F#', AB: 'G#', BB: 'A#', CB: 'B', FB: 'E' }
const PT_NOTES: Record<string, string> = { do: 'C', re: 'D', mi: 'E', fa: 'F', sol: 'G', la: 'A', si: 'B' }

/** Tom no nome: "Am", "F#min", "C# minor", "Eb maj", "Gm"... Devolve "Am" ou "C". */
export function keyFromName(name: string): string | undefined {
  const s = ` ${basename(name, extname(name)).replace(/[_\-.()[\]]+/g, ' ')} `
  const m = s.match(/[\s]([A-G])\s?(#|b|♯|♭|sharp|flat)?\s?(minor|min|maj(?:or)?|m(?![a-z]))?(?=\s)/)
  if (!m) return undefined
  let note = m[1].toUpperCase()
  const acc = m[2]
  if (acc === '#' || acc === '♯' || acc === 'sharp') note += '#'
  else if (acc === 'b' || acc === '♭' || acc === 'flat') note = FLATS[`${note}B`] ?? note
  const minor = m[3] ? /^(m|min|minor)$/i.test(m[3]) : false
  // Uma letra sozinha (ex.: "Kick A") quase sempre não é tom.
  if (!acc && !m[3]) return undefined
  return `${note}${minor ? 'm' : ''}`
}

// ---------------------------------------------------------------------------
// Ouvir o .wav
// ---------------------------------------------------------------------------

interface Wav {
  rate: number
  channels: number
  bits: number
  float: boolean
  dataOffset: number
  dataSize: number
}

function parseWavHeader(b: Buffer): Wav | null {
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') return null
  let off = 12
  let fmt: Omit<Wav, 'dataOffset' | 'dataSize'> | null = null
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4)
    const size = b.readUInt32LE(off + 4)
    if (id === 'fmt ') {
      const format = b.readUInt16LE(off + 8)
      const bits = b.readUInt16LE(off + 22)
      const sub = format === 0xfffe && off + 32 <= b.length ? b.readUInt16LE(off + 32) : format
      fmt = { channels: b.readUInt16LE(off + 10), rate: b.readUInt32LE(off + 12), bits, float: sub === 3 }
    } else if (id === 'data') {
      return fmt ? { ...fmt, dataOffset: off + 8, dataSize: size } : null
    }
    off += 8 + size + (size % 2)
  }
  return null
}

async function readWav(file: string, maxSeconds: number): Promise<{ wav: Wav; mono: Float32Array } | null> {
  const fh = await open(file, 'r')
  try {
    const head = Buffer.alloc(65536)
    const { bytesRead } = await fh.read(head, 0, head.length, 0)
    const wav = parseWavHeader(head.subarray(0, bytesRead))
    if (!wav || ![16, 24, 32].includes(wav.bits) || wav.channels < 1 || wav.rate < 8000) return null
    const bytes = wav.bits / 8
    const frame = bytes * wav.channels
    const want = Math.min(wav.dataSize, Math.floor(maxSeconds * wav.rate) * frame)
    const data = Buffer.alloc(want)
    await fh.read(data, 0, want, wav.dataOffset)
    const n = Math.floor(want / frame)
    const mono = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      let sum = 0
      for (let c = 0; c < wav.channels; c++) {
        const o = i * frame + c * bytes
        sum +=
          wav.bits === 16 ? data.readInt16LE(o) / 32768 : wav.bits === 24 ? data.readIntLE(o, 3) / 8388608 : wav.float ? data.readFloatLE(o) : data.readInt32LE(o) / 2147483648
      }
      mono[i] = sum / wav.channels
    }
    return { wav, mono }
  } finally {
    await fh.close()
  }
}

/** FFT de raiz 2 (em-place). Devolve as magnitudes da metade positiva. */
function fftMag(input: Float32Array, start: number, size: number): Float64Array {
  const re = new Float64Array(size)
  const im = new Float64Array(size)
  for (let i = 0; i < size; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1)) // janela de Hann
    re[i] = (input[start + i] ?? 0) * w
  }
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= size; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < size; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k
        const b = a + len / 2
        const tr = re[b] * cr - im[b] * ci
        const ti = re[b] * ci + im[b] * cr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
        const ncr = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = ncr
      }
    }
  }
  const mag = new Float64Array(size / 2)
  for (let i = 0; i < size / 2; i++) mag[i] = Math.hypot(re[i], im[i])
  return mag
}

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]

function correlation(a: number[], b: number[]): number {
  const ma = a.reduce((x, y) => x + y, 0) / a.length
  const mb = b.reduce((x, y) => x + y, 0) / b.length
  let num = 0
  let da = 0
  let db = 0
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb)
    da += (a[i] - ma) ** 2
    db += (b[i] - mb) ** 2
  }
  return num / Math.sqrt(da * db || 1)
}

/** Tom pelo cromagrama. Devolve null se ficar ambíguo (bateria, ruído). */
export function detectKey(mono: Float32Array, rate: number): { key: string; confidence: number } | null {
  const size = 8192
  const chroma = new Array(12).fill(0)
  const frames = Math.min(48, Math.floor(mono.length / size))
  if (frames < 2) return null
  for (let f = 0; f < frames; f++) {
    const mag = fftMag(mono, f * size, size)
    for (let k = 1; k < mag.length; k++) {
      const freq = (k * rate) / size
      if (freq < 55 || freq > 2000) continue
      const pc = ((Math.round(69 + 12 * Math.log2(freq / 440)) % 12) + 12) % 12
      chroma[pc] += mag[k]
    }
  }
  let best = { key: '', r: -2 }
  let second = -2
  for (let i = 0; i < 12; i++) {
    for (const [profile, suffix] of [[MAJOR, ''], [MINOR, 'm']] as const) {
      const rotated = profile.map((_, j) => profile[(j - i + 12) % 12])
      const r = correlation(chroma, rotated)
      if (r > best.r) {
        second = best.r
        best = { key: `${NOTES[i]}${suffix}`, r }
      } else if (r > second) second = r
    }
  }
  if (best.r < 0.55) return null
  return { key: best.key, confidence: Math.round(best.r * 100) / 100 }
}

/** Nota do grave (808, baixo): o pico mais forte entre 30 e 300 Hz, logo depois do ataque. */
export function detectNote(mono: Float32Array, rate: number): string | null {
  const size = 32768
  if (mono.length < size / 2) return null
  const start = Math.min(Math.floor(rate * 0.03), Math.max(0, mono.length - size))
  const mag = fftMag(mono, start, size)
  let bestK = 0
  for (let k = Math.ceil((30 * size) / rate); k < (300 * size) / rate; k++) if (mag[k] > (mag[bestK] ?? 0)) bestK = k
  if (!bestK) return null
  // Interpolação parabólica para achar a frequência entre duas faixas.
  const [a, b, c] = [mag[bestK - 1], mag[bestK], mag[bestK + 1]]
  const shift = (a - c) / (2 * (a - 2 * b + c) || 1)
  const freq = ((bestK + shift) * rate) / size
  const midi = Math.round(69 + 12 * Math.log2(freq / 440))
  return `${NOTES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`
}

/** BPM de um loop pela duração: o número de compassos (1, 2, 4, 8, 16) que dá um BPM redondo entre 80 e 160. */
export function bpmFromDuration(seconds: number): number | undefined {
  if (seconds < 1.4 || seconds > 70) return undefined
  const options = [1, 2, 4, 8, 16]
    .map((bars) => (bars * 4 * 60) / seconds)
    .filter((b) => b >= 79.5 && b <= 160.5)
    .map((b) => ({ b, off: Math.abs(b - Math.round(b)) }))
    .filter((o) => o.off < 0.12)
    .sort((x, y) => x.off - y.off)
  return options[0] ? Math.round(options[0].b) : undefined
}

// ---------------------------------------------------------------------------
// Varredura
// ---------------------------------------------------------------------------

const FILE = () => join(dataDir(), 'samples.json')

export function loadIndex(): SampleIndex | null {
  try {
    return JSON.parse(readFileSync(FILE(), 'utf-8'))
  } catch {
    return null
  }
}

async function walk(root: string, max = 30_000): Promise<string[]> {
  const out: string[] = []
  const stack = [root]
  while (stack.length && out.length < max) {
    const dir = stack.pop()!
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === '__MACOSX') continue
      const full = join(dir, e.name)
      if (e.isDirectory()) stack.push(full)
      else if (e.isFile() && AUDIO_EXT.has(extname(e.name).toLowerCase())) out.push(full)
    }
  }
  return out
}

const MELODIC = new Set(['Loop/Melodia', 'Vocal', 'Baixo'])
const PITCHED_ONESHOT = new Set(['808', 'Baixo'])

/** Analisa um arquivo (nome primeiro, áudio se precisar). */
export async function analyzeFile(full: string, rel: string, listen: boolean): Promise<Sample> {
  const st = await stat(full)
  const s: Sample = { path: rel, type: typeOf(rel), size: st.size }
  const name = basename(rel)
  const bpm = bpmFromName(name)
  const key = keyFromName(name)
  if (bpm && (s.type.startsWith('Loop') || s.type === 'Vocal' || /loop|bpm/i.test(name))) s.bpm = bpm
  if (key) s.key = key
  if (s.bpm || s.key) s.from = 'nome'
  if (!listen || extname(full).toLowerCase() !== '.wav') return s
  const isLoop = s.type.startsWith('Loop') || /loop/i.test(name)
  const needsKey = !s.key && (MELODIC.has(s.type) || isLoop) && s.type !== 'Loop de bateria'
  const needsNote = PITCHED_ONESHOT.has(s.type) && !s.key
  const needsBpm = !s.bpm && isLoop
  if (!needsKey && !needsNote && !needsBpm) return s
  try {
    const r = await readWav(full, 12)
    if (!r) return s
    const total = r.wav.dataSize / ((r.wav.bits / 8) * r.wav.channels) / r.wav.rate
    s.dur = Math.round(total * 100) / 100
    if (needsBpm) {
      const b = bpmFromDuration(total)
      if (b) {
        s.bpm = b
        s.from = 'audio'
      }
    }
    if (needsNote && total < 6) {
      const n = detectNote(r.mono, r.wav.rate)
      if (n) {
        s.note = n
        s.from = s.from ?? 'audio'
      }
    } else if (needsKey) {
      const k = detectKey(r.mono, r.wav.rate)
      if (k) {
        s.key = k.key
        s.from = 'audio'
      }
    }
  } catch {
    /* arquivo estranho: fica só com o nome */
  }
  return s
}

export async function scanSamples(root: string, onProgress?: (done: number, total: number) => void): Promise<SampleIndex> {
  if (!root || !existsSync(root)) throw new Error(`a pasta "${root}" não existe`)
  if (!(await stat(root)).isDirectory()) throw new Error('isso não é uma pasta')
  const files = await walk(root)
  const out: Sample[] = []
  const t0 = Date.now()
  let analyzed = 0
  for (let i = 0; i < files.length; i++) {
    // Ouvir é o caro: no máximo ~4 min de análise por varredura (o resto fica só com o nome).
    const listen = Date.now() - t0 < 240_000
    const s = await analyzeFile(files[i], relative(root, files[i]), listen)
    if (s.from === 'audio') analyzed++
    out.push(s)
    if (i % 25 === 0) {
      onProgress?.(i, files.length)
      await new Promise((r) => setImmediate(r))
    }
  }
  const index: SampleIndex = { root, at: Date.now(), files: out, analyzed }
  if (!existsSync(dataDir())) mkdirSync(dataDir(), { recursive: true })
  writeFileSync(FILE(), JSON.stringify(index), 'utf-8')
  return index
}

export function summarize(index: SampleIndex): string {
  const byType = new Map<string, number>()
  for (const f of index.files) byType.set(f.type, (byType.get(f.type) ?? 0) + 1)
  const withBpm = index.files.filter((f) => f.bpm).length
  const withKey = index.files.filter((f) => f.key || f.note).length
  const bpms = index.files.filter((f) => f.bpm).map((f) => f.bpm!)
  const common = [...bpms.reduce((m, b) => m.set(b, (m.get(b) ?? 0) + 1), new Map<number, number>())].sort((a, b) => b[1] - a[1]).slice(0, 4)
  return [
    `${index.files.length.toLocaleString('pt-BR')} samples em ${index.root}:`,
    [...byType].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t}: ${n}`).join(', ') + '.',
    `${withBpm} com BPM e ${withKey} com tom ou nota (${index.analyzed} descobertos ouvindo o áudio; o resto pelo nome).`,
    common.length ? `BPMs mais comuns: ${common.map(([b, n]) => `${b} (${n})`).join(', ')}.` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

// ---------------------------------------------------------------------------
// Busca
// ---------------------------------------------------------------------------

function keyFromQuery(q: string): string | undefined {
  const s = norm(q)
  const pt = s.match(/\b(do|re|mi|fa|sol|la|si)( sustenido| bemol)?( menor| maior)?\b/)
  if (pt) {
    let note = PT_NOTES[pt[1]]
    if (pt[2]?.includes('sustenido')) note += '#'
    if (pt[2]?.includes('bemol')) note = FLATS[`${note}B`] ?? note
    return `${note}${pt[3]?.includes('menor') ? 'm' : ''}`
  }
  const m = ` ${q} `.match(/\s(?:em |in )?([A-Ga-g])(#|b)?(m|min|minor|maj|major| menor| maior)?\s/)
  if (!m || (m[1] === m[1].toLowerCase() && !m[2] && !m[3] && !/\b(em|in) [a-g]\b/i.test(q))) return undefined
  let note = m[1].toUpperCase()
  if (m[2] === '#') note += '#'
  if (m[2] === 'b') note = FLATS[`${note}B`] ?? note
  return `${note}${m[3] && /m|min|minor|menor/i.test(m[3].trim()) && !/maj|maior/i.test(m[3]) ? 'm' : ''}`
}

export function searchSamples(query: string, limit = 20): { total: number; hits: Sample[]; root: string } | null {
  const index = loadIndex()
  if (!index) return null
  const q = norm(query)
  const wantType = TYPES.find(([re]) => re.test(q))?.[1]
  const bpm = q.match(/(\d{2,3}) ?(bpm)?/)?.[1]
  const wantBpm = bpm && Number(bpm) >= 55 && Number(bpm) <= 200 ? Number(bpm) : undefined
  const wantKey = keyFromQuery(query)
  const words = q
    .replace(/\d{2,3} ?bpm|\b\d{2,3}\b/g, ' ')
    .split(' ')
    .filter((w) => w.length > 2 && !['com', 'para', 'pra', 'uma', 'um', 'the', 'menor', 'maior', 'loop', 'loops', 'tom', 'nota', 'sample', 'samples'].includes(w))
    .filter((w) => !TYPES.some(([re]) => re.test(w)))
  const scored = index.files
    .map((f) => {
      let score = 0
      if (wantType) {
        if (f.type !== wantType) return null
        score += 2
      }
      if (wantBpm) {
        if (!f.bpm) return null
        const d = Math.min(Math.abs(f.bpm - wantBpm), Math.abs(f.bpm * 2 - wantBpm), Math.abs(f.bpm / 2 - wantBpm))
        if (d > 3) return null
        score += 3 - d
      }
      if (wantKey) {
        const k = f.key ?? (f.note ? f.note.replace(/\d+$/, '') : '')
        if (!k) return null
        if (k === wantKey) score += 3
        else if (k.replace('m', '') === wantKey.replace('m', '')) score += 1
        else return null
      }
      const name = norm(f.path)
      for (const w of words) if (name.includes(w)) score += 1
      if (words.length && !wantType && !wantBpm && !wantKey && score === 0) return null
      return { f, score }
    })
    .filter((x): x is { f: Sample; score: number } => !!x)
    .sort((a, b) => b.score - a.score)
  return { total: scored.length, hits: scored.slice(0, limit).map((x) => x.f), root: index.root }
}

export function describeSample(s: Sample): string {
  const tags = [s.type, s.bpm && `${s.bpm} BPM`, s.key, s.note && `nota ${s.note}`].filter(Boolean).join(' · ')
  return `${s.path} (${tags})`
}

// ---------------------------------------------------------------------------
// Organizar (copiando)
// ---------------------------------------------------------------------------

export function organizePlan(dest: string): { count: number; bytes: number; root: string } {
  const index = loadIndex()
  if (!index) throw new Error('escaneie a pasta de samples primeiro')
  return { count: index.files.length, bytes: index.files.reduce((n, f) => n + f.size, 0), root: index.root }
}

const safe = (s: string) => s.replace(/[<>:"/\\|?*]+/g, ' ').trim()

/** Copia para dest/<Tipo>/<BPM ou tom>/arquivo. Nunca sobrescreve nem apaga nada. */
export async function organizeCopy(dest: string): Promise<{ copied: number; skipped: number }> {
  const index = loadIndex()
  if (!index) throw new Error('escaneie a pasta de samples primeiro')
  if (!dest.trim()) throw new Error('falta a pasta de destino')
  if (relative(index.root, dest) === '' ) throw new Error('o destino não pode ser a própria pasta de samples')
  let copied = 0
  let skipped = 0
  for (const f of index.files) {
    const sub = f.type.startsWith('Loop') && f.bpm ? join(safe(f.type), `${f.bpm} BPM`) : f.key ? join(safe(f.type), safe(f.key)) : safe(f.type)
    const dir = join(dest, sub)
    await mkdir(dir, { recursive: true })
    const base = basename(f.path)
    let target = join(dir, base)
    for (let n = 2; existsSync(target) && n < 100; n++) target = join(dir, `${basename(base, extname(base))} (${n})${extname(base)}`)
    if (existsSync(target)) {
      skipped++
      continue
    }
    try {
      await copyFile(join(index.root, f.path), target)
      copied++
    } catch {
      skipped++
    }
  }
  return { copied, skipped }
}

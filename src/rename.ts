// Renomear arquivos em lote, sempre com prévia antes e "desfazer" depois.
// Só mexe nos arquivos de uma pasta (não entra nas subpastas), nunca sobrescreve um arquivo
// existente e recusa pastas do sistema. A última leva fica em renomeacoes.json para desfazer.

import { readdir, rename, stat } from 'node:fs/promises'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { dataDir } from './memory.ts'
import { analyzeFile, AUDIO_EXT } from './samples.ts'

export type Mode = 'limpar' | 'samples' | 'numerar' | 'data' | 'substituir' | 'prefixo' | 'minusculas'

export interface Rename {
  from: string
  to: string
}

export interface Plan {
  dir: string
  mode: Mode
  items: Rename[]
  unchanged: number
  conflicts: string[]
}

const BLOCKED = /^[a-z]:\\(windows|program files|program files \(x86\)|programdata)(\\|$)|\\appdata\\/

export function checkDir(dirIn: string): string {
  const dir = resolve(dirIn.trim().replace(/^~(?=$|[\\/])/, homedir()).replace(/^"|"$/g, ''))
  if (!dirIn.trim() || !existsSync(dir)) throw new Error(`a pasta "${dirIn}" não existe`)
  const low = dir.toLowerCase().replace(/\//g, '\\')
  if (BLOCKED.test(low) || /^\/(bin|etc|usr|sys|proc|boot|lib)(\/|$)/.test(dir)) throw new Error('não mexo em pastas do sistema')
  if (resolve(dir) === resolve(homedir()) || /^[a-z]:\\?$/i.test(dir)) throw new Error('escolha uma pasta específica (não a pasta do usuário inteira nem o disco)')
  return dir
}

/** Tira lixo comum do nome: "(1)", " - Cópia", "_final_final", espaços e separadores repetidos. */
export function cleanName(name: string): string {
  const ext = extname(name)
  let base = basename(name, ext)
  base = base
    .replace(/\s*-\s*(c[oó]pia|copy)(\s*\(\d+\))?$/i, '')
    .replace(/\s*\(\d+\)$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s*-\s*-+\s*/g, ' - ')
    .replace(/\s{2,}/g, ' ')
    .replace(/(final[\s_-]*){2,}/i, 'final ')
    .trim()
  return `${base || basename(name, ext)}${ext.toLowerCase()}`
}

const safe = (s: string) => s.replace(/[<>:"/\\|?*]+/g, ' ').replace(/\s{2,}/g, ' ').trim()

export async function planRename(dirIn: string, mode: Mode, opts: { de?: string; para?: string; texto?: string } = {}): Promise<Plan> {
  const dir = checkDir(dirIn)
  const entries = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => e.name)
  if (entries.length > 2000) throw new Error(`a pasta tem ${entries.length} arquivos; o limite é 2.000 por vez`)
  entries.sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }))
  const items: Rename[] = []
  const pad = String(entries.length).length < 2 ? 2 : String(entries.length).length
  for (let i = 0; i < entries.length; i++) {
    const name = entries[i]
    const ext = extname(name)
    let to = name
    if (mode === 'limpar') to = cleanName(name)
    else if (mode === 'minusculas') to = name.toLowerCase()
    else if (mode === 'numerar') to = `${String(i + 1).padStart(pad, '0')} - ${cleanName(name).replace(/^\d+\s*[-.)]\s*/, '')}`
    else if (mode === 'data') {
      const st = await stat(join(dir, name))
      const d = st.mtime
      const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      to = name.startsWith(day) ? name : `${day} - ${cleanName(name)}`
    } else if (mode === 'prefixo') {
      const p = safe(opts.texto ?? '')
      if (!p) throw new Error('falta o texto do prefixo')
      to = name.startsWith(p) ? name : `${p} ${name}`
    } else if (mode === 'substituir') {
      if (!opts.de) throw new Error('falta o texto a substituir')
      to = safe(basename(name, ext).split(opts.de).join(opts.para ?? '')) + ext
    } else if (mode === 'samples') {
      if (!AUDIO_EXT.has(ext.toLowerCase())) continue
      // Com o nome da pasta junto: "Loops/soul chops.wav" já diz que é loop.
      const s = await analyzeFile(join(dir, name), join(basename(dir), name), true)
      const base = basename(cleanName(name), ext.toLowerCase())
        .replace(/\b\d{2,3}\s?bpm\b/gi, '')
        .replace(/\b[A-G](#|b)?\s?(min|minor|maj|major|m)\b/g, '')
        .replace(/\s*-\s*$/, '')
        .replace(/\s{2,}/g, ' ')
        .trim()
      const tags = [s.bpm && `${s.bpm} BPM`, s.key ?? s.note].filter(Boolean)
      const label = s.type === 'Loop/Melodia' ? 'Loop' : s.type
      const typed = base.toLowerCase().includes(label.toLowerCase()) || s.type === 'Outro' ? base : `${label} - ${base}`
      to = `${safe(typed)}${tags.length ? ` - ${tags.join(' - ')}` : ''}${ext.toLowerCase()}`
    }
    to = safe(to)
    if (to && to !== name) items.push({ from: name, to })
  }
  // Dois arquivos indo para o mesmo nome, ou nome que já existe: fica de fora.
  const conflicts: string[] = []
  const taken = new Set(entries.map((e) => e.toLowerCase()))
  const leaving = new Set(items.map((i) => i.from.toLowerCase()))
  const seen = new Set<string>()
  const ok = items.filter((i) => {
    const t = i.to.toLowerCase()
    if (seen.has(t) || (taken.has(t) && !leaving.has(t) && t !== i.from.toLowerCase())) {
      conflicts.push(i.from)
      return false
    }
    seen.add(t)
    return true
  })
  return { dir, mode, items: ok, unchanged: entries.length - ok.length - conflicts.length, conflicts }
}

const LOG = () => join(dataDir(), 'renomeacoes.json')

export async function applyPlan(plan: Plan): Promise<{ done: number; failed: string[] }> {
  const done: Rename[] = []
  const failed: string[] = []
  // Em duas etapas (nome temporário) para trocas como a→b e b→a não se atropelarem.
  const temp = plan.items.map((i, n) => ({ ...i, tmp: `.kairos-tmp-${Date.now()}-${n}${extname(i.from)}` }))
  for (const t of temp) {
    try {
      await rename(join(plan.dir, t.from), join(plan.dir, t.tmp))
    } catch {
      failed.push(t.from)
      t.tmp = ''
    }
  }
  for (const t of temp) {
    if (!t.tmp) continue
    try {
      if (existsSync(join(plan.dir, t.to)) && t.to.toLowerCase() !== t.from.toLowerCase()) throw new Error('já existe')
      await rename(join(plan.dir, t.tmp), join(plan.dir, t.to))
      done.push({ from: t.from, to: t.to })
    } catch {
      await rename(join(plan.dir, t.tmp), join(plan.dir, t.from)).catch(() => {})
      failed.push(t.from)
    }
  }
  if (!existsSync(dataDir())) mkdirSync(dataDir(), { recursive: true })
  writeFileSync(LOG(), JSON.stringify({ dir: plan.dir, at: Date.now(), items: done }, null, 2), 'utf-8')
  return { done: done.length, failed }
}

export async function undoLast(): Promise<string> {
  let log: { dir: string; at: number; items: Rename[] }
  try {
    log = JSON.parse(readFileSync(LOG(), 'utf-8'))
  } catch {
    return 'Não tem nenhuma renomeação para desfazer.'
  }
  if (!log.items?.length) return 'Não tem nenhuma renomeação para desfazer.'
  const back = await applyPlan({ dir: log.dir, mode: 'limpar', items: log.items.map((i) => ({ from: i.to, to: i.from })), unchanged: 0, conflicts: [] })
  writeFileSync(LOG(), JSON.stringify({ dir: log.dir, at: Date.now(), items: [] }), 'utf-8')
  return `Desfeito: ${back.done} arquivos voltaram ao nome antigo${back.failed.length ? ` (${back.failed.length} não deu: ${back.failed.slice(0, 5).join(', ')})` : ''}.`
}

export function previewText(plan: Plan, max = 15): string {
  if (!plan.items.length) return `Nada para renomear em ${plan.dir}${plan.conflicts.length ? ` (${plan.conflicts.length} ficariam com nome repetido)` : ''}.`
  return [
    `${plan.items.length} ${plan.items.length === 1 ? "arquivo" : "arquivos"} em ${plan.dir}:`,
    ...plan.items.slice(0, max).map((i) => `- ${i.from} → ${i.to}`),
    plan.items.length > max ? `… e mais ${plan.items.length - max}.` : '',
    plan.conflicts.length ? `${plan.conflicts.length} ficam de fora (o nome novo já existe ou se repete).` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

// Rotinas: vários comandos de uma vez, com um nome ("modo estúdio") e, se quiser, num horário.
// Cada passo é uma ferramenta do Kairos com os argumentos dela (ex.: abrir_aplicativo Ableton,
// radio tocar jazz, tv_lg youtube lofi). Ficam em rotinas.json.
// Segurança: passo que pediria confirmação (desligar o PC, PowerShell, renomear, copiar samples)
// não roda dentro de rotina; é pulado e avisado.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { dataDir } from './memory.ts'
import { localDay, notify } from './reminders.ts'
import { emitUi } from './ui.ts'

export interface Step {
  ferramenta: string
  argumentos: Record<string, unknown>
}

export type Days = 'todos' | 'dias_uteis' | 'fim_de_semana' | string

export interface Routine {
  id: string
  name: string
  steps: Step[]
  /** "07:30" ou vazio (só quando pedir). */
  time: string
  days: Days
  lastRun?: string
  created: number
}

/** Ferramentas que nunca entram numa rotina. */
const BLOCKED = new Set(['executar_powershell', 'rotinas', 'renomear_arquivos'])

const FILE = () => join(dataDir(), 'rotinas.json')
export function listRoutines(): Routine[] {
  try {
    const l = JSON.parse(readFileSync(FILE(), 'utf-8'))
    return Array.isArray(l) ? l : []
  } catch {
    return []
  }
}
function save(list: Routine[]): void {
  if (!existsSync(dataDir())) mkdirSync(dataDir(), { recursive: true })
  writeFileSync(FILE(), JSON.stringify(list, null, 2), 'utf-8')
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()

export function findRoutine(name: string): Routine | undefined {
  const n = norm(name).replace(/^(modo|rotina)\s+/, '')
  const list = listRoutines()
  return list.find((r) => norm(r.name) === norm(name)) ?? list.find((r) => norm(r.name).replace(/^(modo|rotina)\s+/, '') === n) ?? list.find((r) => norm(r.name).includes(n))
}

/** Confere os passos: ferramenta existe, não é bloqueada, argumentos são um objeto. */
export async function validateSteps(raw: unknown): Promise<Step[]> {
  let steps = raw
  if (typeof steps === 'string') {
    try {
      steps = JSON.parse(steps)
    } catch {
      throw new Error('os passos precisam vir como uma lista JSON: [{"ferramenta": "...", "argumentos": {...}}]')
    }
  }
  if (!Array.isArray(steps) || !steps.length) throw new Error('a rotina precisa de pelo menos um passo')
  if (steps.length > 12) throw new Error('no máximo 12 passos por rotina')
  const { findTool } = await import('./tools/index.ts')
  return steps.map((s: any, i) => {
    const name = String(s?.ferramenta ?? s?.tool ?? s?.name ?? '')
    const args = s?.argumentos ?? s?.args ?? s?.arguments ?? {}
    if (!findTool(name)) throw new Error(`passo ${i + 1}: não existe a ferramenta "${name}"`)
    if (BLOCKED.has(name)) throw new Error(`passo ${i + 1}: "${name}" não pode ir numa rotina`)
    if (typeof args !== 'object' || Array.isArray(args)) throw new Error(`passo ${i + 1}: argumentos precisam ser um objeto`)
    return { ferramenta: name, argumentos: args }
  })
}

export async function saveRoutine(name: string, stepsRaw: unknown, time = '', days: Days = 'todos'): Promise<Routine> {
  const n = name.trim().slice(0, 40)
  if (!n) throw new Error('falta o nome da rotina')
  const steps = await validateSteps(stepsRaw)
  const t = time.trim()
  const m = t.match(/^(\d{1,2})(?::|h)?(\d{2})?$/)
  const hhmm = m ? `${String(Math.min(23, Number(m[1]))).padStart(2, '0')}:${String(Math.min(59, Number(m[2] ?? 0))).padStart(2, '0')}` : ''
  const list = listRoutines()
  const old = list.find((r) => norm(r.name) === norm(n))
  const r: Routine = { id: old?.id ?? randomUUID().slice(0, 8), name: n, steps, time: hhmm, days: days || 'todos', created: old?.created ?? Date.now(), lastRun: old?.lastRun }
  // Criou com horário que já passou hoje: começa amanhã.
  if (hhmm && !old) {
    const [h, mi] = hhmm.split(':').map(Number)
    if (new Date().setHours(h, mi, 0, 0) < Date.now()) r.lastRun = localDay()
  }
  save([...list.filter((x) => x !== old), r])
  emitUi({ tab: '', routines: 'changed' })
  return r
}

export function removeRoutine(name: string): Routine | undefined {
  const r = findRoutine(name)
  if (!r) return undefined
  save(listRoutines().filter((x) => x.id !== r.id))
  emitUi({ tab: '', routines: 'changed' })
  return r
}

const DAY_NAMES = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab']

export function runsToday(days: Days, d = new Date()): boolean {
  const wd = d.getDay()
  if (!days || days === 'todos') return true
  if (days === 'dias_uteis') return wd >= 1 && wd <= 5
  if (days === 'fim_de_semana') return wd === 0 || wd === 6
  return norm(days)
    .split(/[\s,;]+/)
    .some((x) => x.slice(0, 3) === DAY_NAMES[wd])
}

export function describeRoutine(r: Routine): string {
  const when = r.time ? ` · ${r.time} ${r.days === 'todos' ? 'todo dia' : r.days === 'dias_uteis' ? 'seg a sex' : r.days === 'fim_de_semana' ? 'fim de semana' : r.days}` : ''
  return `${r.name}${when}: ${r.steps.map((s) => `${s.ferramenta}${Object.keys(s.argumentos).length ? ` (${Object.values(s.argumentos).filter((v) => v !== '').join(', ')})` : ''}`).join(' → ')}`
}

/** Roda os passos em ordem. Passo que pediria "sim" é pulado. */
export async function runRoutine(r: Routine): Promise<string[]> {
  const { findTool } = await import('./tools/index.ts')
  const out: string[] = []
  for (const s of r.steps) {
    const t = findTool(s.ferramenta)
    if (!t) {
      out.push(`${s.ferramenta}: ferramenta não existe mais`)
      continue
    }
    if (t.confirm?.(s.argumentos)) {
      out.push(`${s.ferramenta}: pulei (pede confirmação, não roda sozinho)`)
      continue
    }
    try {
      const text = await t.run(s.argumentos)
      out.push(`${s.ferramenta}: ${text.split('\n')[0].slice(0, 160)}`)
    } catch (e) {
      out.push(`${s.ferramenta}: erro (${(e as Error).message})`)
    }
    // Um respiro entre passos (abrir app, TV acordando).
    await new Promise((res) => setTimeout(res, 700))
  }
  const list = listRoutines()
  const saved = list.find((x) => x.id === r.id)
  if (saved) {
    saved.lastRun = localDay()
    save(list)
  }
  return out
}

let clock: NodeJS.Timeout | null = null
export function startRoutines(): void {
  if (clock) return
  const tick = async () => {
    const now = new Date()
    for (const r of listRoutines()) {
      if (!r.time || r.lastRun === localDay() || !runsToday(r.days, now)) continue
      const [h, mi] = r.time.split(':').map(Number)
      const due = new Date(now).setHours(h, mi, 0, 0)
      // Na hora, ou até 30 min depois (PC ligado um pouco mais tarde).
      if (now.getTime() < due || now.getTime() - due > 30 * 60_000) continue
      const result = await runRoutine(r)
      notify(`▶ Rotina ${r.name}`, result.join('\n'), { kind: 'rotina' })
    }
  }
  clock = setInterval(() => void tick().catch(() => {}), 30_000)
  clock.unref?.()
}

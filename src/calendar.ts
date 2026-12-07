// Agenda do Google (ou Outlook/iCloud) pelo "endereço secreto no formato iCal": só leitura,
// sem login nem chave. Os compromissos entram no resumo do dia, na aba Painel e no chat, e o
// Kairos avisa antes de cada um (pelo lembrete do próprio evento ou KAIROS_AGENDA_AVISO minutos).
//
// O endereço é pessoal (quem tiver ele lê a agenda): fica só em agenda.json, na pasta de dados
// do Kairos, nunca no GitHub. Baixa de 15 em 15 min e guarda uma cópia para funcionar offline.
// Obs.: o Google atualiza esse endereço com algum atraso (às vezes algumas horas).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir } from './memory.ts'
import { notify } from './reminders.ts'
import { emitUi } from './ui.ts'

export interface CalEvent {
  /** Chave única desta ocorrência (uid + início). */
  key: string
  title: string
  /** Início em ms (dia inteiro: meia-noite local). */
  start: number
  end: number
  allDay: boolean
  place: string
  /** Minutos antes para avisar (do lembrete do evento ou o padrão). */
  remind: number
  calendar: string
}

interface Store {
  urls: string[]
  events: CalEvent[]
  fetched: number
  errors: string[]
  /** Avisos já dados (chave do evento), para não repetir depois de reiniciar. */
  notified: string[]
}

const FILE = () => join(dataDir(), 'agenda.json')
function load(): Store {
  try {
    const s = JSON.parse(readFileSync(FILE(), 'utf-8'))
    return { urls: s.urls ?? [], events: s.events ?? [], fetched: s.fetched ?? 0, errors: s.errors ?? [], notified: s.notified ?? [] }
  } catch {
    return { urls: [], events: [], fetched: 0, errors: [], notified: [] }
  }
}
function save(s: Store): void {
  if (!existsSync(dataDir())) mkdirSync(dataDir(), { recursive: true })
  writeFileSync(FILE(), JSON.stringify(s), 'utf-8')
}

/** Endereços: os do .env (KAIROS_AGENDA, separados por espaço ou ;) e os colados na tela. */
export function calendarUrls(): string[] {
  const env = (process.env.KAIROS_AGENDA ?? '').split(/[\s;]+/).filter(Boolean)
  return [...new Set([...env, ...load().urls])]
}

export function normalizeUrl(u: string): string {
  const url = u.trim().replace(/^webcals?:\/\//i, 'https://')
  if (!/^https?:\/\/\S+$/i.test(url)) throw new Error('isso não parece um endereço de agenda (começa com https:// e costuma terminar em .ics)')
  return url
}

/** Confere se o endereço abre e é mesmo uma agenda, antes de guardar. */
async function testUrl(url: string): Promise<void> {
  let res: Response
  try {
    res = await fetch(url, { headers: { 'User-Agent': 'Kairos/0.24 (assistente pessoal)' }, signal: AbortSignal.timeout(30_000) })
  } catch {
    throw new Error('não consegui abrir esse endereço (sem internet ou endereço errado)')
  }
  if (res.status === 404 || res.status === 403) throw new Error('o Google não abriu esse endereço: confira se copiou o "Endereço secreto no formato iCal" inteiro')
  if (!res.ok) throw new Error(`o endereço respondeu ${res.status}`)
  if (!(await res.text()).includes('BEGIN:VCALENDAR')) throw new Error('isso não é um endereço de agenda (.ics)')
}

export async function addCalendarUrl(u: string): Promise<string[]> {
  const url = normalizeUrl(u)
  await testUrl(url)
  const s = load()
  if (!s.urls.includes(url)) s.urls.push(url)
  save(s)
  return calendarUrls()
}

export function removeCalendarUrls(): void {
  const s = load()
  s.urls = []
  s.events = []
  save(s)
}

/** Esconde o endereço secreto na tela: só o começo. */
export const maskUrl = (u: string) => u.replace(/(private-)[^/]+/, '$1••••').replace(/^(https?:\/\/[^/]+\/).{20,}$/, (m, host) => `${host}…${m.slice(-14)}`)

// ---------------------------------------------------------------------------
// Ler o formato iCal (.ics)
// ---------------------------------------------------------------------------

interface Prop {
  value: string
  params: Record<string, string>
}

/** Junta as linhas dobradas (continuação começa com espaço) e separa nome;params:valor. */
function parseLines(text: string): { name: string; prop: Prop }[] {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n')
  return lines
    .filter((l) => l.includes(':'))
    .map((l) => {
      // O ":" do valor pode aparecer depois (em URLs): o separador é o primeiro ":" fora de aspas.
      let i = 0
      let quoted = false
      for (; i < l.length; i++) {
        if (l[i] === '"') quoted = !quoted
        else if (l[i] === ':' && !quoted) break
      }
      const head = l.slice(0, i)
      const value = l.slice(i + 1)
      const [name, ...rest] = head.split(';')
      const params: Record<string, string> = {}
      for (const p of rest) {
        const [k, v] = p.split('=')
        if (k) params[k.toUpperCase()] = (v ?? '').replace(/^"|"$/g, '')
      }
      return { name: name.toUpperCase(), prop: { value, params } }
    })
}

const unescape = (s: string) => s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim()

/** Diferença (ms) entre o relógio de um fuso e o UTC num instante. */
function tzOffset(utcMs: number, tz: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utcMs))
    const n = (t: string) => Number(parts.find((p) => p.type === t)?.value)
    return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - Math.floor(utcMs / 1000) * 1000
  } catch {
    return -new Date(utcMs).getTimezoneOffset() * 60_000
  }
}

/** Hora "de parede" num fuso (ex.: 09:00 em America/Sao_Paulo) → instante em ms. */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, tz?: string): number {
  if (!tz) return new Date(y, mo, d, h, mi, s).getTime()
  const guess = Date.UTC(y, mo, d, h, mi, s)
  let t = guess - tzOffset(guess, tz)
  t = guess - tzOffset(t, tz)
  return t
}

interface Wall {
  y: number
  mo: number
  d: number
  h: number
  mi: number
  s: number
  utc: boolean
  date: boolean
  tz?: string
}

function parseDate(p: Prop | undefined): Wall | null {
  if (!p) return null
  const m = p.value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/)
  if (!m) return null
  const date = !m[4] || p.params.VALUE === 'DATE'
  return { y: +m[1], mo: +m[2] - 1, d: +m[3], h: +(m[4] ?? 0), mi: +(m[5] ?? 0), s: +(m[6] ?? 0), utc: Boolean(m[7]), date, tz: p.params.TZID }
}

function toMs(w: Wall): number {
  if (w.date) return new Date(w.y, w.mo, w.d).getTime()
  if (w.utc) return Date.UTC(w.y, w.mo, w.d, w.h, w.mi, w.s)
  // Fuso do evento (o Google usa nomes como America/Sao_Paulo); nome desconhecido: hora local do PC.
  let tz = w.tz
  if (tz) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz })
    } catch {
      tz = undefined
    }
  }
  return zonedToUtc(w.y, w.mo, w.d, w.h, w.mi, w.s, tz)
}

/** "-PT15M", "-P1D", "-P0DT0H30M0S" → minutos antes. */
function triggerMinutes(v: string): number | null {
  const m = v.match(/^-?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/)
  if (!m) return null
  return (+(m[1] ?? 0) * 7 + +(m[2] ?? 0)) * 1440 + +(m[3] ?? 0) * 60 + +(m[4] ?? 0) + Math.round(+(m[5] ?? 0) / 60)
}

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

/** Datas (ano, mês, dia) em que uma regra de repetição cai, dentro da janela. Só as formas comuns. */
function expand(start: Wall, rule: string, until: number, windowStart: number, windowEnd: number, startMs: number): Wall[] {
  const r: Record<string, string> = Object.fromEntries(rule.split(';').map((kv) => kv.split('=') as [string, string]))
  const freq = r.FREQ
  const interval = Math.max(1, Number(r.INTERVAL) || 1)
  const count = r.COUNT ? Number(r.COUNT) : Infinity
  const ruleUntil = r.UNTIL ? toMs(parseDate({ value: r.UNTIL, params: {} })!) : Infinity
  const end = Math.min(until, ruleUntil, windowEnd)
  const byDay = (r.BYDAY ?? '').split(',').filter(Boolean)
  const byMonthDay = (r.BYMONTHDAY ?? '').split(',').filter(Boolean).map(Number)
  const out: Wall[] = []
  let n = 0
  const at = (y: number, mo: number, d: number): Wall => ({ ...start, y, mo, d })
  const push = (w: Wall) => {
    const t = toMs(w)
    if (t < startMs) return true
    if (t > end) return false
    n++
    if (n > count) return false
    if (t >= windowStart) out.push(w)
    return true
  }
  const base = new Date(start.y, start.mo, start.d)
  // Sem COUNT, pula direto para perto da janela (evento repetido desde anos atrás).
  let i0 = 0
  if (count === Infinity && windowStart > startMs) {
    const w = new Date(windowStart)
    const days = Math.floor((windowStart - base.getTime()) / 86_400_000)
    const months = (w.getFullYear() - base.getFullYear()) * 12 + (w.getMonth() - base.getMonth())
    i0 =
      freq === 'DAILY' ? Math.floor(days / interval) : freq === 'WEEKLY' ? Math.floor(days / (7 * interval)) : freq === 'MONTHLY' ? Math.floor(months / interval) : freq === 'YEARLY' ? Math.floor((w.getFullYear() - base.getFullYear()) / interval) : 0
    i0 = Math.max(0, i0 - 1)
  }
  for (let i = i0; i < i0 + 2000; i++) {
    if (freq === 'DAILY') {
      const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i * interval)
      if (!push(at(d.getFullYear(), d.getMonth(), d.getDate()))) break
    } else if (freq === 'WEEKLY') {
      const weekStart = new Date(base.getFullYear(), base.getMonth(), base.getDate() - base.getDay() + i * 7 * interval)
      const days = byDay.length ? byDay.map((b) => DAYS.indexOf(b.slice(-2))).filter((x) => x >= 0).sort() : [base.getDay()]
      let stop = false
      for (const wd of days) {
        const d = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + wd)
        if (!push(at(d.getFullYear(), d.getMonth(), d.getDate()))) {
          stop = true
          break
        }
      }
      if (stop) break
    } else if (freq === 'MONTHLY') {
      const first = new Date(base.getFullYear(), base.getMonth() + i * interval, 1)
      const y = first.getFullYear()
      const mo = first.getMonth()
      const len = new Date(y, mo + 1, 0).getDate()
      let days: number[] = []
      if (byDay.length) {
        // "2MO" = segunda segunda-feira; "-1FR" = última sexta.
        for (const b of byDay) {
          const m = b.match(/^(-?\d)?([A-Z]{2})$/)
          if (!m) continue
          const wd = DAYS.indexOf(m[2])
          const all = Array.from({ length: len }, (_, k) => k + 1).filter((dd) => new Date(y, mo, dd).getDay() === wd)
          const k = m[1] ? Number(m[1]) : 0
          if (!k) days.push(...all)
          else days.push(k > 0 ? all[k - 1] : all[all.length + k])
        }
      } else days = byMonthDay.length ? byMonthDay.map((x) => (x < 0 ? len + 1 + x : x)) : [start.d]
      let stop = false
      for (const dd of days.filter((x) => x && x <= len).sort((a, b) => a - b))
        if (!push(at(y, mo, dd))) {
          stop = true
          break
        }
      if (stop) break
    } else if (freq === 'YEARLY') {
      const y = start.y + i * interval
      const len = new Date(y, start.mo + 1, 0).getDate()
      if (start.d > len) continue // 29/02 em ano que não é bissexto
      if (!push(at(y, start.mo, start.d))) break
    } else break
  }
  return out
}

export function parseIcs(text: string, windowStart: number, windowEnd: number, defaultRemind = 15, calendarName = ''): CalEvent[] {
  const lines = parseLines(text)
  const calName = lines.find((l) => l.name === 'X-WR-CALNAME')?.prop.value ?? calendarName
  const events: CalEvent[] = []
  /** Ocorrências alteradas uma a uma (RECURRENCE-ID): substituem a da regra. */
  const overrides = new Set<string>()
  type Raw = Map<string, Prop[]>
  const raws: { props: Raw; alarms: number[] }[] = []
  let cur: Raw | null = null
  let alarms: number[] = []
  let inAlarm = false
  for (const { name, prop } of lines) {
    if (name === 'BEGIN' && prop.value === 'VEVENT') {
      cur = new Map()
      alarms = []
    } else if (name === 'BEGIN' && prop.value === 'VALARM') inAlarm = true
    else if (name === 'END' && prop.value === 'VALARM') inAlarm = false
    else if (name === 'END' && prop.value === 'VEVENT' && cur) {
      raws.push({ props: cur, alarms })
      cur = null
    } else if (cur && inAlarm && name === 'TRIGGER') {
      const m = triggerMinutes(prop.value)
      if (m != null && !prop.params.RELATED) alarms.push(m)
    } else if (cur && !inAlarm) {
      const list = cur.get(name) ?? []
      list.push(prop)
      cur.set(name, list)
    }
  }
  for (const { props } of raws) {
    const rid = props.get('RECURRENCE-ID')?.[0]
    const uid = props.get('UID')?.[0]?.value ?? ''
    if (rid) {
      const w = parseDate(rid)
      if (w) overrides.add(`${uid}|${toMs(w)}`)
    }
  }
  for (const { props, alarms } of raws) {
    if ((props.get('STATUS')?.[0]?.value ?? '').toUpperCase() === 'CANCELLED') continue
    const startW = parseDate(props.get('DTSTART')?.[0])
    if (!startW) continue
    const uid = props.get('UID')?.[0]?.value ?? Math.random().toString(36)
    const title = unescape(props.get('SUMMARY')?.[0]?.value ?? '(sem título)')
    const place = unescape(props.get('LOCATION')?.[0]?.value ?? '')
    const startMs = toMs(startW)
    const endW = parseDate(props.get('DTEND')?.[0])
    const duration = endW ? Math.max(0, toMs(endW) - startMs) : startW.date ? 86_400_000 : 3_600_000
    const remind = alarms.length ? Math.min(...alarms) : startW.date ? -1 : defaultRemind
    const exdates = new Set<number>()
    for (const ex of props.get('EXDATE') ?? [])
      for (const v of ex.value.split(',')) {
        const w = parseDate({ value: v, params: ex.params })
        if (w) exdates.add(toMs(w))
      }
    const rrule = props.get('RRULE')?.[0]?.value
    const isOverride = Boolean(props.get('RECURRENCE-ID'))
    const occurrences = rrule && !isOverride ? expand(startW, rrule, Infinity, windowStart - duration, windowEnd, startMs) : [startW]
    for (const w of occurrences) {
      const s = toMs(w)
      if (exdates.has(s)) continue
      if (!isOverride && rrule && overrides.has(`${uid}|${s}`)) continue
      if (s + duration < windowStart || s > windowEnd) continue
      events.push({ key: `${uid}|${s}`, title, start: s, end: s + duration, allDay: startW.date, place, remind, calendar: calName })
    }
  }
  return events.sort((a, b) => a.start - b.start)
}

// ---------------------------------------------------------------------------
// Sincronizar, avisar e consultar
// ---------------------------------------------------------------------------

const defaultRemind = () => {
  const n = Number(process.env.KAIROS_AGENDA_AVISO)
  return Number.isFinite(n) && n >= 0 ? n : 15
}

let syncing: Promise<void> | null = null

export function syncCalendars(): Promise<void> {
  syncing ??= (async () => {
    const urls = calendarUrls()
    const s = load()
    if (!urls.length) {
      s.events = []
      save(s)
      return
    }
    const from = Date.now() - 86_400_000
    const to = Date.now() + 60 * 86_400_000
    const all: CalEvent[] = []
    const errors: string[] = []
    let anyOk = false
    for (const url of urls) {
      try {
        const res = await fetch(url, { headers: { 'User-Agent': 'Kairos/0.24 (assistente pessoal)' }, signal: AbortSignal.timeout(30_000) })
        if (res.status === 404 || res.status === 403) throw new Error('o endereço não abriu (foi trocado ou está errado?)')
        if (!res.ok) throw new Error(`respondeu ${res.status}`)
        const text = await res.text()
        if (!text.includes('BEGIN:VCALENDAR')) throw new Error('isso não é um arquivo de agenda (.ics)')
        all.push(...parseIcs(text, from, to, defaultRemind()))
        anyOk = true
      } catch (e) {
        errors.push(`${maskUrl(url)}: ${(e as Error).message}`)
      }
    }
    // Sem internet: mantém o que já tinha.
    if (anyOk) {
      const seen = new Set<string>()
      s.events = all.filter((e) => !seen.has(e.key) && seen.add(e.key)).sort((a, b) => a.start - b.start)
      s.fetched = Date.now()
    }
    s.errors = errors
    // Esquece avisos de eventos que já passaram.
    const keep = new Set(s.events.filter((e) => e.end > Date.now() - 86_400_000).map((e) => e.key))
    s.notified = s.notified.filter((k) => keep.has(k))
    save(s)
    emitUi({ tab: '', agenda: 'changed' })
  })().finally(() => (syncing = null))
  return syncing
}

export function calendarState() {
  const s = load()
  return { configured: calendarUrls().length > 0, urls: calendarUrls().map(maskUrl), fetched: s.fetched, errors: s.errors, events: s.events.filter((e) => e.end >= Date.now() - 3_600_000) }
}

const hm = (t: number) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

export function describeEvent(e: CalEvent, withDay = false): string {
  const day = withDay ? `${new Date(e.start).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })} ` : ''
  return `${day}${e.allDay ? 'o dia todo' : `${hm(e.start)}–${hm(e.end)}`}: ${e.title}${e.place ? ` (${e.place})` : ''}`
}

export function eventsBetween(from: number, to: number): CalEvent[] {
  return load().events.filter((e) => e.end > from && e.start < to)
}

/** Para o resumo do dia. */
export async function agendaToday(): Promise<string> {
  if (!calendarUrls().length) return ''
  if (Date.now() - load().fetched > 15 * 60_000) await syncCalendars().catch(() => {})
  const start = new Date().setHours(0, 0, 0, 0)
  const today = eventsBetween(start, start + 86_400_000).filter((e) => e.allDay || e.end > Date.now())
  return today.length ? `Agenda de hoje: ${today.map((e) => describeEvent(e)).join('; ')}.` : 'Nada na agenda hoje.'
}

function checkReminders(): void {
  const s = load()
  const now = Date.now()
  let changed = false
  for (const e of s.events) {
    if (e.allDay || e.remind < 0 || s.notified.includes(e.key)) continue
    const at = e.start - e.remind * 60_000
    // Na hora do aviso (ou atrasado até o evento começar, se o PC estava desligado).
    if (now >= at && now < e.start + 60_000) {
      const mins = Math.max(0, Math.round((e.start - now) / 60_000))
      notify('📅 Agenda', `${e.title} ${mins ? `em ${mins} min` : 'agora'} (${hm(e.start)})${e.place ? ` · ${e.place}` : ''}`, { kind: 'agenda' })
      s.notified.push(e.key)
      changed = true
    }
  }
  if (changed) save(s)
}

let clock: NodeJS.Timeout | null = null
export function startCalendar(): void {
  if (clock) return
  void syncCalendars().catch(() => {})
  let ticks = 0
  clock = setInterval(() => {
    ticks++
    try {
      checkReminders()
    } catch {
      /* agenda estragada: tenta de novo no próximo */
    }
    // Baixa de novo a cada 15 min.
    if (ticks % 30 === 0) void syncCalendars().catch(() => {})
  }, 30_000)
  clock.unref?.()
}


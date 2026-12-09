// Lembretes, alarmes e o briefing da manhã.
//
// Ficam em lembretes.json, na pasta de dados do Kairos (nunca no GitHub). Um relógio confere a
// cada 10 s o que venceu e avisa em todo lugar que der:
//   - na janela do Kairos (PC e celular com a página aberta): aviso na tela, com som se for alarme
//   - no Windows: notificação no canto da tela, mesmo com a janela fechada
//   - no celular, mesmo com o Kairos fechado: pelo app grátis ntfy (opcional, KAIROS_NTFY no .env)
// Se o PC estava desligado na hora, avisa assim que o Kairos abrir (até 12 h de atraso).

import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { dataDir } from './memory.ts'
import { isWindows } from './os.ts'
import { emitUi } from './ui.ts'
import { news, quotes, weather } from './painel.ts'

export type Repeat = 'nao' | 'diario' | 'dias_uteis' | 'semanal'

export interface Reminder {
  id: string
  text: string
  /** Quando avisa (ms). */
  at: number
  repeat: Repeat
  /** Alarme: toca som até alguém dispensar. */
  alarm: boolean
  created: number
}

interface Store {
  items: Reminder[]
  /** Briefing automático: "07:30" ou vazio (desligado). */
  briefingTime: string
  /** Último dia (AAAA-MM-DD) em que o briefing automático saiu. */
  briefingDay: string
}

const FILE = () => join(dataDir(), 'lembretes.json')

function load(): Store {
  try {
    const s = JSON.parse(readFileSync(FILE(), 'utf-8'))
    return { items: Array.isArray(s.items) ? s.items : [], briefingTime: String(s.briefingTime ?? ''), briefingDay: String(s.briefingDay ?? '') }
  } catch {
    return { items: [], briefingTime: '', briefingDay: '' }
  }
}

function save(s: Store): void {
  if (!existsSync(dataDir())) mkdirSync(dataDir(), { recursive: true })
  writeFileSync(FILE(), JSON.stringify(s, null, 2), 'utf-8')
}

const pad = (n: number) => String(n).padStart(2, '0')
export const localDay = (t = Date.now()) => {
  const d = new Date(t)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function describeWhen(at: number): string {
  const d = new Date(at)
  const today = localDay()
  const tomorrow = localDay(Date.now() + 86_400_000)
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const day = localDay(at)
  if (day === today) return `hoje às ${hm}`
  if (day === tomorrow) return `amanhã às ${hm}`
  return `${d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' })} às ${hm}`
}

const REPEAT_TEXT: Record<Repeat, string> = { nao: '', diario: 'todo dia', dias_uteis: 'de segunda a sexta', semanal: 'toda semana' }

export const describeReminder = (r: Reminder) =>
  `${r.alarm ? '⏰ ' : ''}${r.text} — ${describeWhen(r.at)}${r.repeat !== 'nao' ? ` (${REPEAT_TEXT[r.repeat]})` : ''}`

// ---------------------------------------------------------------------------
// Entender "quando"
// ---------------------------------------------------------------------------

/**
 * Aceita "em 20 minutos", "daqui 2 horas", "18:30" (hoje, ou amanhã se já passou),
 * "amanhã 7:00", "2026-12-08 18:00" e "08/12 18:00". Devolve o horário em ms ou null.
 */
export function parseWhen(input: string, now = Date.now()): number | null {
  const s = input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
  // Relativo: "em 20 minutos", "daqui 2 horas", "20 min". Só "7h" sozinho é horário (7:00), não "daqui 7 horas".
  const rel =
    s.match(/^(?:em|daqui(?: a)?|dentro de)\s*(\d+(?:[.,]\d+)?)\s*(s|seg|segundos?|min|mins|minutos?|h|hs|horas?|d|dias?)\b/) ??
    s.match(/^(\d+(?:[.,]\d+)?)\s*(segundos?|min|mins|minutos?|horas|dias?)\b/)
  if (rel) {
    const n = Number(rel[1].replace(',', '.'))
    const unit = rel[2][0]
    const ms = unit === 's' ? 1000 : unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 86_400_000
    return now + n * ms
  }
  const time = s.match(/(\d{1,2})(?::|h)(\d{2})?/)
  const iso = s.match(/(\d{4})-(\d{2})-(\d{2})/)
  const br = s.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/)
  const base = new Date(now)
  let y = base.getFullYear()
  let mo = base.getMonth()
  let d = base.getDate()
  let explicitDay = false
  if (iso) {
    ;[y, mo, d] = [Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])]
    explicitDay = true
  } else if (br) {
    d = Number(br[1])
    mo = Number(br[2]) - 1
    if (br[3]) y = Number(br[3].length === 2 ? `20${br[3]}` : br[3])
    explicitDay = true
  } else if (/depois de amanha/.test(s)) {
    d += 2
    explicitDay = true
  } else if (/amanha/.test(s)) {
    d += 1
    explicitDay = true
  }
  // A hora: depois de tirar a data do texto (senão "08/12" vira 8h).
  const rest = s.replace(/\d{4}-\d{2}-\d{2}/, ' ').replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?/, ' ')
  const t = rest.match(/(\d{1,2})(?::|h)(\d{2})?/) ?? (time && !iso && !br ? time : null)
  if (!t && !explicitDay) return null
  const h = t ? Number(t[1]) : 9
  const mi = t?.[2] ? Number(t[2]) : 0
  if (h > 23 || mi > 59) return null
  let at = new Date(y, mo, d, h, mi).getTime()
  // Só a hora, e ela já passou hoje: é amanhã.
  if (!explicitDay && at <= now) at += 86_400_000
  return at
}

function nextOccurrence(r: Reminder, after = Date.now()): number {
  let at = r.at
  const step = r.repeat === 'semanal' ? 7 : 1
  while (at <= after) {
    const d = new Date(at)
    d.setDate(d.getDate() + step)
    at = d.getTime()
    if (r.repeat === 'dias_uteis') while ([0, 6].includes(new Date(at).getDay())) at = new Date(new Date(at).setDate(new Date(at).getDate() + 1)).getTime()
  }
  return at
}

// ---------------------------------------------------------------------------
// Criar, listar, apagar
// ---------------------------------------------------------------------------

export function listReminders(): Reminder[] {
  return load().items.sort((a, b) => a.at - b.at)
}

export function addReminder(text: string, at: number, repeat: Repeat = 'nao', alarm = false): Reminder {
  const t = text.trim().slice(0, 200)
  if (!t) throw new Error('Falta o texto do lembrete.')
  if (!Number.isFinite(at)) throw new Error('Horário inválido.')
  if (at < Date.now() - 60_000) throw new Error('Esse horário já passou.')
  const r: Reminder = { id: randomUUID().slice(0, 8), text: t, at, repeat: REPEAT_TEXT[repeat] !== undefined ? repeat : 'nao', alarm, created: Date.now() }
  if (r.repeat === 'dias_uteis' && [0, 6].includes(new Date(r.at).getDay())) r.at = nextOccurrence({ ...r, at: r.at }, r.at)
  const s = load()
  s.items.push(r)
  save(s)
  emitUi({ tab: '', reminders: 'changed' })
  return r
}

/** Apaga pelo id ou por um trecho do texto. Devolve os apagados. */
export function removeReminders(query: string): Reminder[] {
  const s = load()
  const q = query.trim().toLowerCase()
  const gone = s.items.filter((r) => r.id === q || (q.length >= 3 && r.text.toLowerCase().includes(q)))
  s.items = s.items.filter((r) => !gone.includes(r))
  save(s)
  if (gone.length) emitUi({ tab: '', reminders: 'changed' })
  return gone
}

export function snooze(id: string, minutes: number): Reminder | null {
  const r = load().items.find((x) => x.id === id) ?? fired.get(id)
  if (!r) return null
  return addReminder(r.text, Date.now() + Math.max(1, Math.min(240, minutes)) * 60_000, 'nao', r.alarm)
}

export function setBriefingTime(time: string): string {
  const s = load()
  const m = time.match(/^(\d{1,2})(?::|h)?(\d{2})?$/)
  s.briefingTime = m ? `${pad(Math.min(23, Number(m[1])))}:${pad(Math.min(59, Number(m[2] ?? 0)))}` : ''
  // Ligou depois do horário de hoje: começa amanhã.
  if (s.briefingTime) {
    const [h, mi] = s.briefingTime.split(':').map(Number)
    if (new Date().setHours(h, mi, 0, 0) < Date.now()) s.briefingDay = localDay()
  }
  save(s)
  return s.briefingTime
}

export const briefingTime = () => load().briefingTime

// ---------------------------------------------------------------------------
// Avisar
// ---------------------------------------------------------------------------

/** Os que já tocaram há pouco (para o "adiar" achar o texto). */
const fired = new Map<string, Reminder>()

export function windowsToast(title: string, body: string): void {
  if (!isWindows) return
  // O texto vai por variável de ambiente e entra no XML escapado: nada dele vira comando.
  const script = `
$t = [Security.SecurityElement]::Escape($env:KAIROS_TOAST_TITLE); $b = [Security.SecurityElement]::Escape($env:KAIROS_TOAST_BODY)
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml("<toast scenario='reminder'><visual><binding template='ToastGeneric'><text>$t</text><text>$b</text></binding></visual><actions><action content='OK' arguments='ok' activationType='foreground'/></actions><audio src='ms-winsoundevent:Notification.Reminder'/></toast>")
$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show((New-Object Windows.UI.Notifications.ToastNotification $xml))`
  execFile(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, timeout: 20_000, env: { ...process.env, KAIROS_TOAST_TITLE: title.slice(0, 120), KAIROS_TOAST_BODY: body.slice(0, 400) } },
    () => {}
  )
}

/** Celular, mesmo com o Kairos fechado: app ntfy inscrito no tópico do .env (KAIROS_NTFY). */
async function phonePush(title: string, body: string, urgent: boolean): Promise<void> {
  const topic = process.env.KAIROS_NTFY?.trim()
  if (!topic || !/^[\w-]{6,64}$/.test(topic)) return
  try {
    // Título e prioridade pela URL (cabeçalho HTTP não aceita acentos).
    const q = new URLSearchParams({ title, priority: urgent ? '5' : '3', tags: urgent ? 'alarm_clock' : 'bell' })
    await fetch(`https://ntfy.sh/${topic}?${q}`, { method: 'POST', body: body.slice(0, 3000), signal: AbortSignal.timeout(10_000) })
  } catch {
    /* sem internet: fica só no PC */
  }
}

export function notify(title: string, body: string, opts: { id?: string; alarm?: boolean; kind?: string; late?: boolean } = {}): void {
  emitUi({ tab: '', reminder: { id: opts.id ?? '', title, text: body, alarm: Boolean(opts.alarm), kind: opts.kind ?? 'lembrete', late: Boolean(opts.late) } })
  windowsToast(title, body)
  void phonePush(title, body, Boolean(opts.alarm))
}

function fire(r: Reminder, late: boolean): void {
  fired.set(r.id, r)
  const title = r.alarm ? '⏰ Alarme' : '🔔 Lembrete'
  notify(title, late ? `${r.text} (era ${describeWhen(r.at).replace('hoje ', '')}; o Kairos estava fechado)` : r.text, { id: r.id, alarm: r.alarm, late })
}

let ticking = false

export async function tick(now = Date.now()): Promise<void> {
  if (ticking) return
  ticking = true
  try {
    const s = load()
    let changed = false
    for (const r of [...s.items]) {
      if (r.at > now) continue
      const lateMs = now - r.at
      // Muito atrasado (PC desligado a noite toda): não toca o que já não serve, só passa pra frente.
      if (lateMs <= 12 * 3_600_000) fire(r, lateMs > 90_000)
      if (r.repeat === 'nao') s.items = s.items.filter((x) => x !== r)
      else r.at = nextOccurrence(r, now)
      changed = true
    }
    if (s.briefingTime && s.briefingDay !== localDay(now)) {
      const [h, mi] = s.briefingTime.split(':').map(Number)
      const due = new Date(now).setHours(h, mi, 0, 0)
      // Na hora, ou até 3 h depois (PC ligado mais tarde).
      if (now >= due && now - due < 3 * 3_600_000) {
        s.briefingDay = localDay(now)
        changed = true
        const text = await briefing().catch((e) => `Não consegui montar o briefing (${(e as Error).message}).`)
        notify('☀️ Bom dia!', text, { kind: 'briefing' })
      }
    }
    if (changed) {
      save(s)
      emitUi({ tab: '', reminders: 'changed' })
    }
  } finally {
    ticking = false
  }
}

let clock: NodeJS.Timeout | null = null
export function startReminders(): void {
  if (clock) return
  void tick()
  clock = setInterval(() => void tick(), 10_000)
  clock.unref?.()
}

// ---------------------------------------------------------------------------
// Briefing
// ---------------------------------------------------------------------------

/** Partes extras do resumo (agenda, jogo do time…), registradas por quem cuida delas. */
const extras: (() => Promise<string>)[] = []
export function addBriefingExtra(fn: () => Promise<string>): void {
  if (!extras.includes(fn)) extras.push(fn)
}

/** Resumo do dia em texto, montado sem IA (rápido e sem gastar a cota do Groq). */
export async function briefing(extra?: () => Promise<string>): Promise<string> {
  const user = process.env.KAIROS_USER?.trim()
  const city = process.env.KAIROS_CITY?.trim()
  const h = new Date().getHours()
  const hello = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'
  const today = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })
  const [w, q, n] = await Promise.allSettled([city ? weather(city) : Promise.resolve(null), quotes(), news()])
  const lines = [`${hello}${user ? `, ${user}` : ''}! Hoje é ${today}.`]
  if (w.status === 'fulfilled' && w.value) {
    const v = w.value
    const d = v.days[0]
    lines.push(`Tempo em ${v.city.split(',')[0]}: ${v.now.temp}°C agora, ${v.now.desc}. Hoje: máxima ${d.max}°, mínima ${d.min}°, ${d.rain}% de chance de chuva.${d.rain >= 60 ? ' Leve guarda-chuva.' : ''}`)
  }
  if (q.status === 'fulfilled' && q.value.length) {
    const fmt = (code: string) => q.value.find((x) => x.code === code)
    const usd = fmt('USD')
    const eur = fmt('EUR')
    const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
    if (usd) lines.push(`Dólar ${brl(usd.value)} (${usd.changePct >= 0 ? '+' : ''}${usd.changePct.toFixed(2).replace('.', ',')}%)${eur ? `, euro ${brl(eur.value)}` : ''}.`)
  }
  const todays = listReminders().filter((r) => localDay(r.at) === localDay())
  lines.push(
    todays.length
      ? `Seus lembretes de hoje: ${todays.map((r) => `${new Date(r.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} ${r.text}`).join('; ')}.`
      : 'Nenhum lembrete pra hoje.'
  )
  for (const fn of extra ? [...extras, extra] : extras) {
    const e = await fn().catch(() => '')
    if (e) lines.push(e)
  }
  if (n.status === 'fulfilled' && n.value.length) lines.push(`Manchetes: ${n.value.slice(0, 3).map((x) => x.title).join(' · ')}.`)
  return lines.join('\n')
}

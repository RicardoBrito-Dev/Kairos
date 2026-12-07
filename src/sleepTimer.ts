// Timer de dormir: "desliga a TV e o PC em 40 minutos", "para a rádio em meia hora".
// Um minuto antes avisa na tela (com botão para cancelar). Fica só na memória: se o Kairos
// fechar, o timer some junto.

import { execFile } from 'node:child_process'
import { isWindows } from './os.ts'
import { notify } from './reminders.ts'
import { emitUi } from './ui.ts'

export type Target = 'tv' | 'pc' | 'radio'

export interface SleepTimer {
  at: number
  targets: Target[]
  pcMode: 'desligar' | 'suspender'
}

let current: SleepTimer | null = null
let warnTimer: NodeJS.Timeout | null = null
let endTimer: NodeJS.Timeout | null = null

export const timerStatus = (): SleepTimer | null => current

const NAMES: Record<Target, string> = { tv: 'a TV', pc: 'o PC', radio: 'a rádio e a TV do Kairos' }
export const describeTargets = (t: Target[]) => t.map((x) => NAMES[x]).join(', ').replace(/, ([^,]*)$/, ' e $1')

export function startTimer(minutes: number, targets: Target[], pcMode: 'desligar' | 'suspender' = 'suspender'): SleepTimer {
  const m = Math.max(1, Math.min(600, Math.round(minutes)))
  const t = [...new Set(targets)].filter((x) => x in NAMES) as Target[]
  if (!t.length) throw new Error('diga o que desligar: TV, PC ou rádio')
  cancelTimer(true)
  current = { at: Date.now() + m * 60_000, targets: t, pcMode }
  const what = describeTargets(t).replace('o PC', pcMode === 'desligar' ? 'o PC (desligar)' : 'o PC (suspender)')
  if (m > 1)
    warnTimer = setTimeout(() => notify('🌙 Timer de dormir', `Em 1 minuto vou desligar ${what}.`, { id: 'timer', kind: 'timer' }), (m - 1) * 60_000)
  endTimer = setTimeout(() => void finish(), m * 60_000)
  emitUi({ tab: '', timer: current })
  return current
}

export function cancelTimer(silent = false): boolean {
  const had = Boolean(current)
  if (warnTimer) clearTimeout(warnTimer)
  if (endTimer) clearTimeout(endTimer)
  warnTimer = endTimer = null
  current = null
  if (had && !silent) emitUi({ tab: '', timer: null })
  return had
}

async function finish(): Promise<void> {
  const t = current
  cancelTimer(true)
  emitUi({ tab: '', timer: null })
  if (!t) return
  if (t.targets.includes('radio')) {
    emitUi({ tab: '', player: 'stop' })
    emitUi({ tab: '', tv: 'stop' })
  }
  if (t.targets.includes('tv')) {
    try {
      const { command } = await import('./lgtv.ts')
      await command('system/turnOff')
    } catch {
      /* TV já desligada ou fora da rede */
    }
  }
  if (t.targets.includes('pc') && isWindows) {
    // Dá 30 s para cancelar no próprio Windows ("shutdown /a") se for desligar.
    if (t.pcMode === 'desligar') execFile('shutdown.exe', ['/s', '/t', '30', '/c', 'Kairos: timer de dormir'], { windowsHide: true }, () => {})
    else execFile('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0'], { windowsHide: true }, () => {})
  }
}

export function parseTargets(text: string): Target[] {
  const s = text.toLowerCase()
  const out: Target[] = []
  if (/\btv\b|televis/.test(s)) out.push('tv')
  if (/\bpc\b|computador|notebook/.test(s)) out.push('pc')
  if (/r[aá]dio|m[uú]sica|som|player|canal|filme/.test(s)) out.push('radio')
  return out
}

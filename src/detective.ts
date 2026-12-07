// Detetive do PC: "o que aconteceu no PC hoje?", "por que o PC reiniciou?", "o PC travou ontem?".
//
// Lê os registros do Windows (Visualizador de Eventos) só quando perguntado, com filtro por fonte,
// número do evento e período (nunca varre tudo): no máximo 400 eventos em até 25 s. Monta uma
// linha do tempo em português e um palpite do que causou o problema.
//
// Segurança: nada do que o usuário fala entra no comando. O período vem de uma lista fixa, vira
// duas datas calculadas aqui, passa por variável de ambiente e é conferido de novo no PowerShell.

import { execFile } from 'node:child_process'
import { isWindows } from './os.ts'

const SOURCES: { log: 'System' | 'Application'; source: string; ids: number[] }[] = [
  { log: 'System', source: 'EventLog', ids: [6005, 6006, 6008] },
  { log: 'System', source: 'User32', ids: [1074] },
  { log: 'System', source: 'Microsoft-Windows-Kernel-Power', ids: [41, 42, 107] },
  { log: 'System', source: 'Microsoft-Windows-Power-Troubleshooter', ids: [1] },
  { log: 'System', source: 'Microsoft-Windows-WER-SystemErrorReporting', ids: [1001] },
  { log: 'System', source: 'BugCheck', ids: [1001] },
  { log: 'System', source: 'Microsoft-Windows-WindowsUpdateClient', ids: [19, 20] },
  { log: 'Application', source: 'Application Error', ids: [1000] },
  { log: 'Application', source: 'Application Hang', ids: [1002] }
]

const QUERY = [
  '<QueryList>',
  ...SOURCES.map(
    (s, k) =>
      `<Query Id="${k}" Path="${s.log}"><Select Path="${s.log}">*[System[Provider[@Name='${s.source}'] and (${s.ids.map((i) => `EventID=${i}`).join(' or ')}) and __T__]]</Select></Query>`
  ),
  '</QueryList>'
].join('\n')

const SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$iso = '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$'
$de = [string]$env:KAIROS_DE; $ate = [string]$env:KAIROS_ATE
if ($de -notmatch $iso -or $ate -notmatch $iso) { throw 'periodo invalido' }
$modelo = @'
${QUERY}
'@
$xml = $modelo.Replace('__T__', "TimeCreated[@SystemTime&gt;='$de' and @SystemTime&lt;'$ate']")
$ev = @(Get-WinEvent -FilterXml ([xml]$xml) -MaxEvents 400 -ErrorAction SilentlyContinue)
$out = foreach ($e in $ev) {
  $v = @($e.Properties | Select-Object -First 8 | ForEach-Object { $s = [string]$_.Value; if ($s.Length -gt 160) { $s.Substring(0, 160) } else { $s } })
  $x = $null
  if ($e.ProviderName -eq 'Microsoft-Windows-Power-Troubleshooter') { try { $d = ([xml]$e.ToXml()).Event.EventData.Data | Where-Object { $_.Name -eq 'WakeSourceText' }; if ($d) { $x = [string]$d.'#text' } } catch { $x = $null } }
  [pscustomobject]@{ t = $e.TimeCreated.ToUniversalTime().ToString('o'); p = $e.ProviderName; i = $e.Id; v = $v; x = $x }
}
ConvertTo-Json -InputObject @($out) -Compress -Depth 3
`

export interface RawEvent {
  t: string
  p: string
  i: number
  v?: string[] | string | null
  x?: string | null
}

export type Period = 'hoje' | 'ontem' | '24h' | '3d' | '7d'

export function periodRange(period: Period, now = Date.now()): { from: number; to: number; label: string } {
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  if (period === 'hoje') return { from: midnight, to: now, label: 'hoje' }
  if (period === 'ontem') return { from: midnight - 86_400_000, to: midnight, label: 'ontem' }
  if (period === '3d') return { from: now - 3 * 86_400_000, to: now, label: 'nos últimos 3 dias' }
  if (period === '7d') return { from: now - 7 * 86_400_000, to: now, label: 'nos últimos 7 dias' }
  return { from: now - 86_400_000, to: now, label: 'nas últimas 24 horas' }
}

function readEvents(from: number, to: number): Promise<RawEvent[]> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', SCRIPT],
      { windowsHide: true, timeout: 25_000, maxBuffer: 5 * 1024 * 1024, env: { ...process.env, KAIROS_DE: new Date(from).toISOString(), KAIROS_ATE: new Date(to).toISOString() } },
      (err, stdout, stderr) => {
        if (err && !stdout.trim()) return reject(new Error(stderr.trim().split('\n')[0] || err.message))
        try {
          const parsed = JSON.parse(stdout.trim() || '[]')
          resolve(Array.isArray(parsed) ? parsed : [parsed])
        } catch {
          reject(new Error('não consegui ler a resposta do Windows'))
        }
      }
    )
  })
}

// ---------------------------------------------------------------------------
// Entender os eventos
// ---------------------------------------------------------------------------

type Kind = 'ligou' | 'desligou' | 'pedido' | 'inesperado' | 'tela_azul' | 'suspendeu' | 'acordou' | 'atualizou' | 'falha_atualizacao' | 'app_parou' | 'app_travou'

export interface Line {
  at: number
  kind: Kind
  text: string
  times: number
  key?: string
}

const vals = (e: RawEvent): string[] => (Array.isArray(e.v) ? e.v : e.v ? [String(e.v)] : []).map((s) => String(s ?? '').trim())
const base = (path: string) => path.split(/[\\/]/).pop()?.replace(/\s*\(.*$/, '') || path

/** Programas do Windows que reiniciam o PC para instalar atualização. */
const UPDATE_PROCS = /trustedinstaller|wuauclt|musnotification|mousocoreworker|usoclient|sihclient|updateorchestrator/i

function interpret(e: RawEvent): Line | null {
  const at = Date.parse(e.t)
  const v = vals(e)
  const line = (kind: Kind, text: string, key?: string): Line => ({ at, kind, text, times: 1, key })
  switch (`${e.p}:${e.i}`) {
    case 'EventLog:6005':
      return line('ligou', 'O Windows ligou')
    case 'EventLog:6006':
      return line('desligou', 'O Windows desligou normalmente')
    case 'EventLog:6008':
      return line('inesperado', 'O desligamento anterior foi inesperado (sem desligar pelo menu)')
    case 'Microsoft-Windows-Kernel-Power:41':
      return line('inesperado', 'Reiniciou sem desligar direito: travou, faltou energia ou o botão foi segurado')
    case 'Microsoft-Windows-Kernel-Power:42':
      return line('suspendeu', 'Entrou em suspensão')
    case 'Microsoft-Windows-Kernel-Power:107':
      return line('acordou', 'Voltou da suspensão')
    case 'Microsoft-Windows-Power-Troubleshooter:1':
      return line('acordou', `Acordou da suspensão${e.x && !/^unknown$/i.test(e.x) ? ` (motivo: ${e.x})` : ''}`)
    case 'User32:1074': {
      const proc = base(v[0] ?? '')
      const type = /restart|reiniciar/i.test(v[4] ?? '') ? 'reiniciar' : /power off|desligar|shutdown/i.test(v[4] ?? '') ? 'desligar' : 'desligar/reiniciar'
      const who = UPDATE_PROCS.test(v[0] ?? '') ? 'O Windows Update' : proc && !/explorer|winlogon|shutdown/i.test(proc) ? `O programa ${proc}` : v[6] ? `Você (${v[6].split('\\').pop()})` : 'Alguém'
      return line('pedido', `${who} mandou ${type}${v[2] && !/sem t[ií]tulo|no title|other \(unplanned\)/i.test(v[2]) ? `: ${v[2]}` : ''}`)
    }
    case 'Microsoft-Windows-WER-SystemErrorReporting:1001':
    case 'BugCheck:1001':
      return line('tela_azul', `Tela azul (erro grave do Windows)${v[0] ? `, código ${v[0].split(' ')[0]}` : ''}`, 'bsod')
    case 'Microsoft-Windows-WindowsUpdateClient:19':
      return line('atualizou', `Atualização instalada: ${v[0] ?? 'Windows Update'}`, `up:${v[0]}`)
    case 'Microsoft-Windows-WindowsUpdateClient:20':
      return line('falha_atualizacao', `Atualização falhou: ${v[0] ?? 'Windows Update'}`, `upfail:${v[0]}`)
    case 'Application Error:1000':
      return line('app_parou', `${v[0] || 'Um programa'} fechou sozinho (erro)`, `crash:${(v[0] ?? '').toLowerCase()}`)
    case 'Application Hang:1002':
      return line('app_travou', `${v[0] || 'Um programa'} travou (parou de responder)`, `hang:${(v[0] ?? '').toLowerCase()}`)
  }
  return null
}

/** Linha do tempo em ordem, juntando repetições do mesmo programa ou atualização. */
export function timeline(events: RawEvent[]): Line[] {
  const lines = events
    .map(interpret)
    .filter((l): l is Line => !!l && Number.isFinite(l.at))
    .sort((a, b) => a.at - b.at)
  const out: Line[] = []
  const byKey = new Map<string, Line>()
  for (const l of lines) {
    const prev = l.key ? byKey.get(l.key) : undefined
    if (prev && l.kind !== 'tela_azul') {
      prev.times++
      continue
    }
    // Evita duas linhas iguais seguidas (Kernel-Power 107 e Power-Troubleshooter 1 contam o mesmo acordar).
    const last = out[out.length - 1]
    if (last && last.kind === l.kind && Math.abs(l.at - last.at) < 90_000) continue
    out.push(l)
    if (l.key) byKey.set(l.key, l)
  }
  return out
}

/** O que provavelmente aconteceu, em uma ou duas frases. */
export function verdict(lines: Line[], focus: 'geral' | 'reinicio' | 'travamento'): string {
  const has = (k: Kind) => lines.some((l) => l.kind === k)
  const parts: string[] = []
  if (has('tela_azul')) parts.push('Houve tela azul: um erro grave do Windows, normalmente driver (placa de vídeo, rede, chipset) ou memória RAM com problema.')
  if (has('inesperado') && !has('tela_azul')) parts.push('O PC desligou sem aviso pelo menos uma vez: as causas mais comuns são queda de energia, o PC travar por completo ou o botão ligar ser segurado. Se não faltou luz, vale olhar a temperatura e a fonte.')
  const upd = lines.find((l) => l.kind === 'pedido' && l.text.startsWith('O Windows Update'))
  if (upd) parts.push(`O reinício das ${new Date(upd.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} foi do Windows Update, para instalar atualização.`)
  const crashes = lines.filter((l) => l.kind === 'app_parou' || l.kind === 'app_travou')
  if (crashes.length) {
    const worst = [...crashes].sort((a, b) => b.times - a.times)[0]
    parts.push(`${crashes.reduce((n, l) => n + l.times, 0)} problemas em programas; o que mais deu problema: ${worst.text.replace(/ (fechou|travou) .*$/, '')} (${worst.times}x).`)
  }
  if (!parts.length) {
    if (focus === 'reinicio') return 'Nenhum reinício estranho: só ligou e desligou normalmente.'
    if (focus === 'travamento') return 'Nenhum travamento registrado pelo Windows nesse período.'
    return 'Nada de errado: nenhum desligamento inesperado, tela azul ou programa travando.'
  }
  return parts.join(' ')
}

export async function investigate(period: Period, focus: 'geral' | 'reinicio' | 'travamento' = 'geral'): Promise<string> {
  if (!isWindows) return 'O detetive lê os registros do Windows: só funciona no PC com Windows.'
  const { from, to, label } = periodRange(period)
  const events = await readEvents(from, to)
  let lines = timeline(events)
  if (focus === 'reinicio') lines = lines.filter((l) => ['ligou', 'desligou', 'pedido', 'inesperado', 'tela_azul', 'atualizou'].includes(l.kind))
  if (focus === 'travamento') lines = lines.filter((l) => ['inesperado', 'tela_azul', 'app_parou', 'app_travou'].includes(l.kind))
  const hm = (t: number) => new Date(t).toLocaleString('pt-BR', period === 'hoje' || period === 'ontem' ? { hour: '2-digit', minute: '2-digit' } : { weekday: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' })
  const shown = lines.slice(-40)
  return [
    `Registros do Windows ${label} (${events.length} eventos lidos):`,
    shown.length ? shown.map((l) => `- ${hm(l.at)}: ${l.text}${l.times > 1 ? ` (${l.times}x)` : ''}`).join('\n') : '- Nada registrado nesse período.',
    lines.length > shown.length ? `(mais ${lines.length - shown.length} antes disso)` : '',
    `Conclusão: ${verdict(lines, focus)}`
  ]
    .filter(Boolean)
    .join('\n')
}

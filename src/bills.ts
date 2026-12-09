// Contas a pagar (trazido do horizonte): foto, print ou PDF do boleto (ou a linha digitável colada)
// → leitura conferida pelos dígitos verificadores → você confirma → a conta fica guardada e o
// Kairos avisa na véspera e no dia (no PC e no celular). Nada é guardado sem o "salvar".
// Fica tudo em %APPDATA%\kairos\contas.json (só neste PC, nunca no GitHub). O arquivo do boleto
// não é guardado: só os campos lidos.

import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lerBoleto, lerLinha, type LeituraBoleto } from './boleto.ts'
import { vision } from './groq.ts'
import { dataDir } from './memory.ts'
import { isWindows } from './os.ts'
import { addBriefingExtra, notify } from './reminders.ts'
import { windowsOcr, windowsPdfOcr } from './screen.ts'
import { emitUi } from './ui.ts'

export interface Conta {
  id: string
  beneficiario: string
  valor?: number
  /** AAAA-MM-DD */
  vencimento?: string
  linha?: string
  linhaFormatada?: string
  tipo: LeituraBoleto['tipo']
  conferido: boolean
  origem?: string
  status: 'aberta' | 'paga'
  pagaEm?: string
  criadaEm: string
  /** Avisos já dados ("vespera", "dia", "atraso"). */
  avisos: string[]
}

const FILE = () => join(dataDir(), 'contas.json')

export function loadContas(): Conta[] {
  try {
    const l = JSON.parse(readFileSync(FILE(), 'utf-8'))
    return Array.isArray(l) ? l : []
  } catch {
    return []
  }
}

function saveContas(cs: Conta[]): void {
  writeFileSync(FILE(), JSON.stringify(cs, null, 2), 'utf-8')
  emitUi({ tab: '', contas: 'changed' })
}

export const fmtReais = (v?: number): string => (v === undefined ? 'valor não lido' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))
export const fmtData = (iso?: string): string => (iso ? iso.split('-').reverse().join('/') : 'sem vencimento')
const today = () => new Date().toLocaleDateString('sv-SE')
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

// ---------------------------------------------------------------------------
// Leitura (fica pendente até o "salvar")
// ---------------------------------------------------------------------------

export interface Leitura extends LeituraBoleto {
  id: string
  /** Já existe uma conta igual salva. */
  repetida?: string
  /** Como foi lido. */
  via: string
}

const pending = new Map<string, { at: number; leitura: Leitura }>()

function keep(l: LeituraBoleto, via: string): Leitura {
  for (const [k, p] of pending) if (Date.now() - p.at > 3_600_000) pending.delete(k)
  const id = randomUUID().slice(0, 8)
  const igual = jaSalva(l)
  const leitura: Leitura = { ...l, id, via, repetida: igual ? `${igual.beneficiario}, ${fmtReais(igual.valor)}, vence ${fmtData(igual.vencimento)}${igual.status === 'paga' ? ' (já paga)' : ''}` : undefined }
  pending.set(id, { at: Date.now(), leitura })
  return leitura
}

function jaSalva(l: LeituraBoleto): Conta | undefined {
  const cs = loadContas()
  if (l.linha && l.conferido) return cs.find((c) => c.linha === l.linha)
  return cs.find((c) => c.valor !== undefined && c.valor === l.valor && c.vencimento === l.vencimento && c.beneficiario === (l.beneficiario ?? ''))
}

/** Linha digitável (ou código de barras) digitada ou colada, com uma descrição opcional. */
export function readLine(digits: string, beneficiario = ''): Leitura {
  const l = lerLinha(digits)
  if (!l) throw new Error('isso não parece uma linha digitável (são 47 ou 48 números; o código de barras tem 44)')
  if (!l.conferido) l.avisos.unshift('A linha não fechou nos dígitos verificadores: algum número foi digitado errado.')
  l.beneficiario = beneficiario.trim() || l.origem || 'Conta'
  if (!l.vencimento && l.tipo === 'arrecadacao') l.avisos.push('Conta de consumo: o vencimento não vem na linha, informe ao salvar.')
  return keep(l, 'linha digitada')
}

type Kind = 'pdf' | 'imagem'
function sniff(buf: Buffer): { ext: string; kind: Kind } | null {
  if (buf.length < 12) return null
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return { ext: '.pdf', kind: 'pdf' }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: '.jpg', kind: 'imagem' }
  if (buf.subarray(1, 4).toString('latin1') === 'PNG') return { ext: '.png', kind: 'imagem' }
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return { ext: '.webp', kind: 'imagem' }
  return null
}

/** Pede à IA de visão só os números da linha digitável (a conferência continua sendo pelos dígitos). */
async function visionDigits(buf: Buffer, ext: string): Promise<string> {
  const type = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
  const r = await vision(
    'Isto é um boleto brasileiro. Transcreva SÓ a linha digitável (a sequência de 47 ou 48 números, geralmente em cima do código de barras), exatamente como está, e na linha de baixo a data de vencimento e o valor. Se não houver, responda "nenhuma".',
    [{ b64: buf.toString('base64'), type }],
    300
  )
  return r
}

/** Foto, print ou PDF do boleto. */
export async function readDocument(buf: Buffer): Promise<Leitura> {
  if (buf.length > 15 * 1024 * 1024) throw new Error('arquivo grande demais (máximo 15 MB)')
  const kind = sniff(buf)
  if (!kind) throw new Error('só leio foto (JPG, PNG, WebP) ou PDF')
  const dir = mkdtempSync(join(tmpdir(), 'kairos-boleto-'))
  const file = join(dir, `boleto${kind.ext}`)
  try {
    writeFileSync(file, buf)
    let text = ''
    let via = ''
    if (isWindows) {
      text = await (kind.kind === 'pdf' ? windowsPdfOcr(file) : windowsOcr(file)).catch(() => '')
      via = 'OCR do Windows'
    }
    let l = text.trim() ? lerBoleto(text) : null
    // Sem linha conferida pelo OCR: a IA de visão transcreve os números (só foto) e a conta confere.
    if ((!l || !l.conferido) && kind.kind === 'imagem') {
      const seen = await visionDigits(buf, kind.ext).catch(() => '')
      if (seen && !/^nenhuma/i.test(seen.trim())) {
        const v = lerBoleto(`${seen}\n${text}`)
        // Quem cobra vem do papel (OCR), nunca da transcrição da IA (que só tem números).
        v.beneficiario = text.trim() ? lerBoleto(text).beneficiario : undefined
        if (v.conferido || !l) {
          l = v
          via = via ? `${via} + IA de visão` : 'IA de visão'
        }
      }
    }
    if (!l) throw new Error(kind.kind === 'pdf' && !isWindows ? 'ler PDF só funciona no PC com Windows; cole a linha digitável' : 'não consegui ler o documento; tente uma foto mais nítida ou cole a linha digitável')
    return keep(l, via || 'texto')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------
// Salvar, pagar, apagar
// ---------------------------------------------------------------------------

export function saveReading(id: string, edits: { beneficiario?: string; vencimento?: string; valor?: number } = {}): Conta {
  const p = pending.get(id)
  if (!p) throw new Error('essa leitura expirou; leia o boleto de novo')
  const l = p.leitura
  const venc = edits.vencimento?.trim() || l.vencimento
  if (venc && !/^\d{4}-\d{2}-\d{2}$/.test(venc)) throw new Error('vencimento inválido (use AAAA-MM-DD)')
  const conta: Conta = {
    id: randomUUID().slice(0, 8),
    beneficiario: (edits.beneficiario?.trim() || l.beneficiario || l.origem || 'Conta').slice(0, 80),
    valor: edits.valor ?? l.valor,
    vencimento: venc,
    linha: l.linha,
    linhaFormatada: l.linhaFormatada,
    tipo: l.tipo,
    conferido: l.conferido,
    origem: l.origem,
    status: 'aberta',
    criadaEm: new Date().toISOString(),
    avisos: []
  }
  pending.delete(id)
  saveContas([...loadContas(), conta])
  void checkDue()
  return conta
}

export function pendingReading(id: string): Leitura | undefined {
  return pending.get(id)?.leitura
}

/** Pelo id ou trecho do nome. */
export function findContas(q: string, onlyOpen = true): Conta[] {
  const t = q.trim().toLowerCase()
  return loadContas().filter((c) => (!onlyOpen || c.status === 'aberta') && (!t || c.id === t || c.beneficiario.toLowerCase().includes(t)))
}

export function markPaid(id: string, paid = true): Conta | null {
  const cs = loadContas()
  const c = cs.find((x) => x.id === id)
  if (!c) return null
  c.status = paid ? 'paga' : 'aberta'
  c.pagaEm = paid ? today() : undefined
  saveContas(cs)
  return c
}

export function removeConta(id: string): boolean {
  const cs = loadContas()
  const next = cs.filter((c) => c.id !== id)
  if (next.length === cs.length) return false
  saveContas(next)
  return true
}

export function describeConta(c: Conta): string {
  const t = today()
  const late = c.status === 'aberta' && c.vencimento && c.vencimento < t
  const when = !c.vencimento ? 'sem vencimento' : c.vencimento === t ? 'vence HOJE' : c.vencimento === addDays(t, 1) ? 'vence amanhã' : late ? `venceu em ${fmtData(c.vencimento)}` : `vence ${fmtData(c.vencimento)}`
  return `${c.beneficiario}: ${fmtReais(c.valor)}, ${when}${c.status === 'paga' ? ` (paga em ${fmtData(c.pagaEm)})` : ''}`
}

/** Abertas, da que vence antes para a que vence depois. */
export function openContas(): Conta[] {
  return loadContas()
    .filter((c) => c.status === 'aberta')
    .sort((a, b) => (a.vencimento ?? '9999').localeCompare(b.vencimento ?? '9999'))
}

// ---------------------------------------------------------------------------
// Avisos (véspera, dia e atraso) e o resumo do dia
// ---------------------------------------------------------------------------

/** A partir das 9h: avisa uma vez na véspera, uma no dia e uma no dia seguinte se ficou em aberto. */
export async function checkDue(now = new Date()): Promise<void> {
  if (now.getHours() < 9) return
  const t = now.toLocaleDateString('sv-SE')
  const cs = loadContas()
  let changed = false
  for (const c of cs) {
    if (c.status !== 'aberta' || !c.vencimento) continue
    const stage = c.vencimento === addDays(t, 1) ? 'vespera' : c.vencimento === t ? 'dia' : c.vencimento === addDays(t, -1) ? 'atraso' : ''
    if (!stage || c.avisos.includes(stage)) continue
    c.avisos.push(stage)
    changed = true
    const what = `${c.beneficiario}, ${fmtReais(c.valor)}`
    const msg = stage === 'vespera' ? `Vence amanhã: ${what}.` : stage === 'dia' ? `Vence hoje: ${what}.` : `Venceu ontem e está em aberto: ${what}. Se já pagou, marque como paga.`
    notify('💸 Conta a pagar', c.linhaFormatada ? `${msg} Linha: ${c.linhaFormatada}` : msg, { kind: 'conta' })
  }
  if (changed) saveContas(cs)
}

export function startBills(): void {
  setInterval(() => void checkDue(), 30 * 60_000)
  setTimeout(() => void checkDue(), 20_000)
}

addBriefingExtra(async () => {
  const t = today()
  const soon = openContas().filter((c) => c.vencimento && c.vencimento <= addDays(t, 3))
  if (!soon.length) return ''
  return `Contas: ${soon.map(describeConta).join('; ')}.`
})

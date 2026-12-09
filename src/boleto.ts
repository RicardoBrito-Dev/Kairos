// Leitura de boleto (trazida do horizonte): confere a linha digitável pelos dígitos verificadores
// (regras da Febraban) e tira valor e vencimento dela, sem IA.

/**
 * Leitura de boleto a partir do texto (OCR da foto ou texto do PDF), sem IA.
 *
 * A linha digitável traz a própria conferência: dígitos verificadores calculados a partir dos
 * outros números. Se o OCR trocou um 3 por um 8, a conta não fecha e a leitura sai como suspeita.
 * Quando fecha, valor e vencimento codificados na linha são confiáveis e conferem com o papel.
 *
 * Dois formatos (regras da Febraban):
 *  - Bancário (47 dígitos na linha, 44 no código de barras): banco, valor e fator de vencimento.
 *  - Arrecadação/concessionária (48 dígitos, começa com 8): luz, água, telefone, impostos. Traz o
 *    valor, mas o vencimento não tem posição fixa: vem do texto impresso.
 */

export type BoletoTipo = 'bancario' | 'arrecadacao'

export interface LeituraBoleto {
  tipo: BoletoTipo | null
  /** Só os dígitos da linha digitável (47 ou 48). */
  linha?: string
  /** Como se digita no app do banco, com os separadores. */
  linhaFormatada?: string
  /** A linha fechou nos dígitos verificadores. */
  conferido: boolean
  /** Em reais. */
  valor?: number
  /** AAAA-MM-DD */
  vencimento?: string
  beneficiario?: string
  /** Banco emissor (bancário) ou segmento (arrecadação: energia, saneamento…). */
  origem?: string
  /** O que não bateu ou faltou, para mostrar ao usuário. */
  avisos: string[]
}

// ---------------------------------------------------------------------------
// Dígitos verificadores
// ---------------------------------------------------------------------------

export function mod10(s: string): number {
  let sum = 0
  let w = 2
  for (let i = s.length - 1; i >= 0; i--) {
    const p = Number(s[i]) * w
    sum += Math.floor(p / 10) + (p % 10)
    w = w === 2 ? 1 : 2
  }
  return (10 - (sum % 10)) % 10
}

function weighted11(s: string): number {
  let sum = 0
  let w = 2
  for (let i = s.length - 1; i >= 0; i--) {
    sum += Number(s[i]) * w
    w = w === 9 ? 2 : w + 1
  }
  return sum % 11
}

/** DV geral do código de barras bancário: 0, 10 e 11 viram 1. */
export function mod11Banco(s: string): number {
  const d = 11 - weighted11(s)
  return d === 0 || d === 10 || d === 11 ? 1 : d
}

/** DV de arrecadação no módulo 11: resto 0 ou 1 vira 0. */
export function mod11Arrecadacao(s: string): number {
  const r = weighted11(s)
  return r < 2 ? 0 : 11 - r
}

// ---------------------------------------------------------------------------
// Bancário
// ---------------------------------------------------------------------------

const BANCOS: Record<string, string> = {
  '001': 'Banco do Brasil',
  '033': 'Santander',
  '041': 'Banrisul',
  '070': 'BRB',
  '077': 'Inter',
  '104': 'Caixa',
  '133': 'Cresol',
  '212': 'Banco Original',
  '237': 'Bradesco',
  '260': 'Nubank',
  '290': 'PagBank',
  '323': 'Mercado Pago',
  '336': 'C6 Bank',
  '341': 'Itaú',
  '380': 'PicPay',
  '389': 'Mercantil',
  '422': 'Safra',
  '748': 'Sicredi',
  '756': 'Sicoob'
}

const DAY = 86_400_000
const utc = (y: number, m: number, d: number): number => Date.UTC(y, m - 1, d)
const isoOf = (t: number): string => new Date(t).toISOString().slice(0, 10)

/**
 * Fator de vencimento → data. O fator chegou a 9999 em 21/02/2025 e recomeçou em 1000 no dia
 * seguinte, então o mesmo fator vale para duas datas ~25 anos distantes: fica a mais perto de hoje.
 */
export function fatorParaData(fator: number, hoje = new Date()): string | undefined {
  if (!fator) return undefined
  const antigo = utc(1997, 10, 7) + fator * DAY
  const novo = fator >= 1000 ? utc(2025, 2, 22) + (fator - 1000) * DAY : NaN
  const ref = hoje.getTime()
  const melhor = Number.isNaN(novo) || Math.abs(antigo - ref) < Math.abs(novo - ref) ? antigo : novo
  return isoOf(melhor)
}

/** Linha digitável bancária (47) → código de barras (44). */
export function linhaBancariaParaBarras(l: string): string {
  return l.slice(0, 4) + l[32] + l.slice(33, 47) + l.slice(4, 9) + l.slice(10, 20) + l.slice(21, 31)
}

function lerBancario(l: string, hoje: Date): LeituraBoleto {
  const avisos: string[] = []
  const campos: [string, number][] = [
    [l.slice(0, 9), Number(l[9])],
    [l.slice(10, 20), Number(l[20])],
    [l.slice(21, 31), Number(l[31])]
  ]
  const camposOk = campos.every(([c, dv]) => mod10(c) === dv)
  const barras = linhaBancariaParaBarras(l)
  const geralOk = mod11Banco(barras.slice(0, 4) + barras.slice(5)) === Number(barras[4])
  if (!camposOk || !geralOk) avisos.push('A linha digitável não fechou nos dígitos verificadores: confira a foto.')
  const valorCent = Number(l.slice(37, 47))
  return {
    tipo: 'bancario',
    linha: l,
    linhaFormatada: `${l.slice(0, 5)}.${l.slice(5, 10)} ${l.slice(10, 15)}.${l.slice(15, 21)} ${l.slice(21, 26)}.${l.slice(26, 32)} ${l[32]} ${l.slice(33)}`,
    conferido: camposOk && geralOk,
    valor: valorCent ? valorCent / 100 : undefined,
    vencimento: fatorParaData(Number(l.slice(33, 37)), hoje),
    origem: BANCOS[l.slice(0, 3)] ?? `banco ${l.slice(0, 3)}`,
    avisos
  }
}

// ---------------------------------------------------------------------------
// Arrecadação (concessionárias, tributos)
// ---------------------------------------------------------------------------

const SEGMENTOS: Record<string, string> = {
  '1': 'Prefeitura',
  '2': 'Saneamento',
  '3': 'Energia elétrica e gás',
  '4': 'Telecomunicações',
  '5': 'Órgão do governo',
  '6': 'Carnê ou convênio',
  '7': 'Multa de trânsito',
  '9': 'Uso do banco'
}

function lerArrecadacao(l: string): LeituraBoleto {
  const avisos: string[] = []
  const id = l[2]
  const dv = id === '8' || id === '9' ? mod11Arrecadacao : mod10
  const blocos = [0, 1, 2, 3].map((i) => l.slice(i * 12, i * 12 + 12))
  const blocosOk = blocos.every((b) => dv(b.slice(0, 11)) === Number(b[11]))
  const barras = blocos.map((b) => b.slice(0, 11)).join('')
  const geralOk = dv(barras.slice(0, 3) + barras.slice(4)) === Number(barras[3])
  if (!blocosOk || !geralOk) avisos.push('A linha digitável não fechou nos dígitos verificadores: confira a foto.')
  // 6 e 8: o campo traz o valor em reais; 7 e 9: é só uma referência (moeda/índice).
  const valorCent = id === '6' || id === '8' ? Number(barras.slice(4, 15)) : 0
  return {
    tipo: 'arrecadacao',
    linha: l,
    linhaFormatada: blocos.map((b) => `${b.slice(0, 11)}-${b[11]}`).join(' '),
    conferido: blocosOk && geralOk,
    valor: valorCent ? valorCent / 100 : undefined,
    origem: SEGMENTOS[l[1]],
    avisos
  }
}

/** Confere e decodifica uma linha digitável (47 ou 48 dígitos) ou um código de barras (44). */
export function lerLinha(digitos: string, hoje = new Date()): LeituraBoleto | null {
  const d = digitos.replace(/\D/g, '')
  if (d.length === 48 && d[0] === '8') return lerArrecadacao(d)
  if (d.length === 47) return lerBancario(d, hoje)
  if (d.length === 44) {
    if (d[0] === '8') {
      const id = d[2]
      const dv = id === '8' || id === '9' ? mod11Arrecadacao : mod10
      const linha = [0, 1, 2, 3].map((i) => d.slice(i * 11, i * 11 + 11)).map((b) => b + dv(b)).join('')
      return lerArrecadacao(linha)
    }
    const livre = d.slice(19)
    const c1 = d.slice(0, 4) + livre.slice(0, 5)
    const c2 = livre.slice(5, 15)
    const c3 = livre.slice(15, 25)
    return lerBancario(c1 + mod10(c1) + c2 + mod10(c2) + c3 + mod10(c3) + d[4] + d.slice(5, 19), hoje)
  }
  return null
}

// ---------------------------------------------------------------------------
// Texto do OCR → leitura
// ---------------------------------------------------------------------------

/** Numa linha que é quase só número, o OCR às vezes lê O por 0, l por 1, S por 5. */
const digitLike = (s: string): string => s.replace(/[Oo]/g, '0').replace(/[lI|]/g, '1').replace(/S/g, '5').replace(/B/g, '8')

function candidatas(texto: string): string[] {
  const linhas = texto.split(/\r?\n/)
  const nums = linhas.map((ln) => {
    const limpa = ln.trim()
    // Só trata como número a linha em que dígitos e separadores dominam.
    const dig = (limpa.match(/\d/g) ?? []).length
    return dig >= 10 && dig / Math.max(1, limpa.replace(/\s/g, '').length) > 0.7 ? digitLike(limpa).replace(/\D/g, '') : ''
  })
  const out: string[] = []
  for (let i = 0; i < nums.length; i++) {
    if (!nums[i]) continue
    out.push(nums[i])
    // A linha digitável às vezes quebra em duas ou três linhas do OCR.
    if (nums[i + 1]) out.push(nums[i] + nums[i + 1])
    if (nums[i + 1] && nums[i + 2]) out.push(nums[i] + nums[i + 1] + nums[i + 2])
  }
  // Dentro de um bloco maior (código de barras impresso colado a outros números).
  return out.flatMap((s) => (s.length > 48 ? [s, ...janelas(s)] : [s]))
}

function janelas(s: string): string[] {
  const out: string[] = []
  for (const n of [48, 47, 44]) for (let i = 0; i + n <= s.length; i++) out.push(s.slice(i, i + n))
  return out
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

function dataBr(s: string): string | undefined {
  const m = /(\d{2})[/.-](\d{2})[/.-](\d{4}|\d{2})\b/.exec(s)
  if (!m) return undefined
  const [d, mo] = [Number(m[1]), Number(m[2])]
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return undefined
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

const valorBr = (s: string): number => Number(s.replace(/\./g, '').replace(',', '.'))

/** Vencimento, valor e beneficiário impressos no papel. */
export function camposImpressos(texto: string): { vencimento?: string; valor?: number; beneficiario?: string } {
  const plano = texto.replace(/\r/g, '')
  let vencimento: string | undefined
  const venc = /venc\w*\.?[^\d\n]{0,30}(\d{2}[/.-]\d{2}[/.-]\d{2,4})/i.exec(plano) ?? /venc\w*[^\n]*\n[^\d\n]{0,30}(\d{2}[/.-]\d{2}[/.-]\d{2,4})/i.exec(plano)
  if (venc) vencimento = dataBr(venc[1])
  let valor: number | undefined
  const val =
    /(?:valor\s+(?:do\s+documento|cobrado|a\s+pagar|total)|total\s+a\s+pagar|valor\s*\(?R\$\)?|total)[^\d\n]{0,30}(\d{1,3}(?:\.\d{3})*,\d{2})/i.exec(plano) ??
    /R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2})/.exec(plano)
  if (val) valor = valorBr(val[1])
  let beneficiario: string | undefined
  const ben = /(?:benefici[aá]rio|cedente)(?:\s*final)?\s*[:\-]?\s*([^\n]{3,80})/i.exec(plano)
  if (ben) beneficiario = ben[1]
  else {
    // Sem rótulo (conta de luz, de telefone): o nome da empresa costuma ser a primeira linha com letras.
    const primeira = plano.split('\n').find((l) => /[A-Za-zÀ-ú]{3,}/.test(l) && !/^\s*(pagador|cliente|sacado)/i.test(l))
    if (primeira) beneficiario = primeira
  }
  if (beneficiario) {
    beneficiario = beneficiario
      .replace(/\s*(CNPJ|CPF)[\s:./\-\d]*$/i, '')
      .replace(/\s+-\s*$/, '')
      .replace(/\s{2,}/g, ' ')
      .trim()
      .slice(0, 80)
  }
  return { vencimento, valor, beneficiario }
}

const fmtData = (iso: string): string => iso.split('-').reverse().join('/')
const fmtReais = (v: number): string => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/**
 * Lê um boleto a partir do texto. A linha que fecha nos verificadores ganha; sem nenhuma que
 * feche, fica a primeira com o tamanho certo (marcada como não conferida) para o usuário ver.
 */
export function lerBoleto(texto: string, hoje = new Date()): LeituraBoleto {
  const leituras = candidatas(texto)
    .map((c) => lerLinha(c, hoje))
    .filter((l): l is LeituraBoleto => Boolean(l))
  const linha = leituras.find((l) => l.conferido) ?? leituras[0]
  const impresso = camposImpressos(texto)
  const r: LeituraBoleto = linha ? { ...linha, avisos: [...linha.avisos] } : { tipo: null, conferido: false, avisos: ['Não achei a linha digitável no documento.'] }
  r.beneficiario = impresso.beneficiario
  if (!r.vencimento) r.vencimento = impresso.vencimento
  else if (impresso.vencimento && impresso.vencimento !== r.vencimento)
    r.avisos.push(`O vencimento impresso (${fmtData(impresso.vencimento)}) é diferente do da linha (${fmtData(r.vencimento)}).`)
  if (r.valor === undefined) r.valor = impresso.valor
  else if (impresso.valor !== undefined && Math.abs(impresso.valor - r.valor) > 0.005)
    r.avisos.push(`O valor impresso (${fmtReais(impresso.valor)}) é diferente do da linha (${fmtReais(r.valor)}).`)
  if (!r.vencimento) r.avisos.push('Não achei o vencimento.')
  if (r.valor === undefined) r.avisos.push('Não achei o valor.')
  // Linha não conferida não pode decidir valor nem vencimento: o impresso vale mais.
  if (linha && !r.conferido) {
    if (impresso.valor !== undefined) r.valor = impresso.valor
    if (impresso.vencimento) r.vencimento = impresso.vencimento
  }
  return r
}

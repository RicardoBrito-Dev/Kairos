// Xeque Mate (XM): pedidos, estoque, ideias de estampa e legendas para as redes.
// Tudo fica em xequemate.json, na pasta de dados do Kairos (nunca no GitHub).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { dataDir } from './memory.ts'
import { chat } from './groq.ts'
import { emitUi } from './ui.ts'

export const ORDER_STATUS = ['novo', 'produzindo', 'pronto', 'enviado', 'entregue', 'cancelado'] as const
export type OrderStatus = (typeof ORDER_STATUS)[number]
export const SIZES = ['P', 'M', 'G', 'GG', 'XG'] as const

export interface Order {
  id: string
  client: string
  items: string
  value: number
  paid: boolean
  status: OrderStatus
  note: string
  created: number
}

export interface StockItem {
  id: string
  model: string
  color: string
  sizes: Record<string, number>
  price?: number
}

export interface Idea {
  id: string
  title: string
  phrase: string
  concept: string
  colors: string
  placement: string
  created: number
}

interface Store {
  orders: Order[]
  stock: StockItem[]
  ideas: Idea[]
}

const FILE = () => join(dataDir(), 'xequemate.json')
export function loadXm(): Store {
  try {
    const s = JSON.parse(readFileSync(FILE(), 'utf-8'))
    return { orders: s.orders ?? [], stock: s.stock ?? [], ideas: s.ideas ?? [] }
  } catch {
    return { orders: [], stock: [], ideas: [] }
  }
}
function save(s: Store): void {
  if (!existsSync(dataDir())) mkdirSync(dataDir(), { recursive: true })
  writeFileSync(FILE(), JSON.stringify(s, null, 2), 'utf-8')
  emitUi({ tab: '', xm: 'changed' })
}

const id = () => randomUUID().slice(0, 6)
const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
export const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** "R$ 89,90", "89.90", "89" → 89.9 */
export function money(v: unknown): number {
  if (typeof v === 'number') return Math.max(0, v)
  const s = String(v ?? '').replace(/[^\d,.-]/g, '')
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s)
  return Number.isFinite(n) ? Math.max(0, Math.round(n * 100) / 100) : 0
}

// ---------------------------------------------------------------------------
// Pedidos
// ---------------------------------------------------------------------------

export function addOrder(client: string, items: string, value: unknown, paid = false, note = ''): Order {
  if (!client.trim() || !items.trim()) throw new Error('falta o cliente ou o que foi pedido')
  const s = loadXm()
  const o: Order = { id: id(), client: client.trim().slice(0, 60), items: items.trim().slice(0, 200), value: money(value), paid, status: 'novo', note: note.trim().slice(0, 200), created: Date.now() }
  s.orders.push(o)
  save(s)
  return o
}

export function findOrders(query: string): Order[] {
  const q = norm(query)
  const s = loadXm()
  return s.orders.filter((o) => o.id === query.trim() || norm(o.client).includes(q) || norm(o.items).includes(q))
}

export function updateOrder(orderId: string, patch: Partial<Pick<Order, 'status' | 'paid' | 'value' | 'note' | 'items' | 'client'>>): Order {
  const s = loadXm()
  const o = s.orders.find((x) => x.id === orderId)
  if (!o) throw new Error('pedido não encontrado')
  if (patch.status && !ORDER_STATUS.includes(patch.status)) throw new Error('status inválido')
  Object.assign(o, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)))
  save(s)
  return o
}

export function removeOrder(orderId: string): boolean {
  const s = loadXm()
  const before = s.orders.length
  s.orders = s.orders.filter((o) => o.id !== orderId)
  if (s.orders.length === before) return false
  save(s)
  return true
}

export const describeOrder = (o: Order) =>
  `#${o.id} ${o.client}: ${o.items} — ${brl(o.value)} ${o.paid ? '(pago)' : '(falta pagar)'} · ${o.status}${o.note ? ` · ${o.note}` : ''}`

// ---------------------------------------------------------------------------
// Estoque
// ---------------------------------------------------------------------------

export function findStock(model: string, color = ''): StockItem | undefined {
  const s = loadXm()
  const m = norm(model)
  const c = norm(color)
  return s.stock.find((x) => norm(x.model) === m && (!c || norm(x.color) === c)) ?? s.stock.find((x) => norm(x.model).includes(m) && (!c || norm(x.color).includes(c)))
}

export function upsertStock(model: string, color: string, sizes: Record<string, number>, price?: unknown): StockItem {
  if (!model.trim()) throw new Error('falta o nome do modelo')
  const s = loadXm()
  let item = s.stock.find((x) => norm(x.model) === norm(model) && norm(x.color) === norm(color))
  if (!item) {
    item = { id: id(), model: model.trim().slice(0, 60), color: color.trim().slice(0, 30), sizes: Object.fromEntries(SIZES.map((z) => [z, 0])) }
    s.stock.push(item)
  }
  for (const [k, v] of Object.entries(sizes)) {
    const size = k.toUpperCase()
    if (!(SIZES as readonly string[]).includes(size)) continue
    item.sizes[size] = Math.max(0, Math.round(Number(v) || 0))
  }
  if (price !== undefined && price !== '') item.price = money(price)
  save(s)
  return item
}

/** Soma ou tira peças de um tamanho (vendeu 2 → -2). */
export function adjustStock(stockId: string, size: string, delta: number): StockItem {
  const s = loadXm()
  const item = s.stock.find((x) => x.id === stockId)
  if (!item) throw new Error('modelo não encontrado no estoque')
  const z = size.toUpperCase()
  if (!(SIZES as readonly string[]).includes(z)) throw new Error(`tamanho inválido (use ${SIZES.join(', ')})`)
  item.sizes[z] = Math.max(0, (item.sizes[z] ?? 0) + Math.round(delta))
  save(s)
  return item
}

export function removeStock(stockId: string): boolean {
  const s = loadXm()
  const before = s.stock.length
  s.stock = s.stock.filter((x) => x.id !== stockId)
  if (s.stock.length === before) return false
  save(s)
  return true
}

export const describeStock = (i: StockItem) =>
  `${i.model}${i.color ? ` ${i.color}` : ''}: ${SIZES.map((z) => `${z} ${i.sizes[z] ?? 0}`).join(', ')} (total ${Object.values(i.sizes).reduce((a, b) => a + b, 0)})${i.price ? ` · ${brl(i.price)}` : ''}`

// ---------------------------------------------------------------------------
// Resumo
// ---------------------------------------------------------------------------

export function summary(): { monthRevenue: number; toReceive: number; open: number; lowStock: string[]; monthOrders: number } {
  const s = loadXm()
  const start = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime()
  const valid = s.orders.filter((o) => o.status !== 'cancelado')
  const month = valid.filter((o) => o.created >= start)
  return {
    monthRevenue: month.reduce((n, o) => n + o.value, 0),
    monthOrders: month.length,
    toReceive: valid.filter((o) => !o.paid).reduce((n, o) => n + o.value, 0),
    open: valid.filter((o) => !['entregue'].includes(o.status)).length,
    lowStock: s.stock.flatMap((i) => SIZES.filter((z) => (i.sizes[z] ?? 0) > 0 && (i.sizes[z] ?? 0) <= 2).map((z) => `${i.model}${i.color ? ` ${i.color}` : ''} ${z} (${i.sizes[z]})`))
  }
}

// ---------------------------------------------------------------------------
// Ideias e legendas (Groq)
// ---------------------------------------------------------------------------

// Nada pessoal fica no código: o nome do dono vem do .env (KAIROS_USER) e o resto o usuário conta no chat.
const BRAND =
  'Xeque Mate (XM) é uma marca de roupas streetwear brasileira voltada pro rap. O nome vem do xadrez: dá para brincar com rei, rainha, peões, torre, cavalo, tabuleiro, jogada, estratégia, "xeque", "mate", mas sem ficar preso a isso. Linguagem de rua, autêntica, sem clichê de coach.'

function firstJsonArray(text: string): any[] {
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start < 0 || end < start) return []
  try {
    const v = JSON.parse(text.slice(start, end + 1))
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

export async function generateIdeas(theme: string, count = 5): Promise<Omit<Idea, 'id' | 'created'>[]> {
  const n = Math.max(1, Math.min(8, count))
  const res = await chat(
    [
      {
        role: 'system',
        content: `${BRAND}\nVocê cria ideias de estampa de camiseta. Responda SÓ com um JSON: uma lista de ${n} objetos com as chaves "titulo" (nome curto da estampa), "frase" (o texto que vai na camiseta, curto e marcante, em português; pode ser vazio se a estampa for só imagem), "conceito" (o desenho, em 1 ou 2 frases, concreto o bastante para um designer fazer), "cores" (cor da camiseta e da estampa) e "posicao" (frente, costas, manga, peito pequeno + costas grande…). Ideias variadas entre si e originais: nada de copiar marcas, logos ou letras de música existentes.`
      },
      { role: 'user', content: theme.trim() ? `Tema/pedido: ${theme.trim()}` : 'Ideias livres para a próxima coleção.' }
    ],
    [],
    { model: 'openai/gpt-oss-120b' }
  )
  return firstJsonArray(String(res.content ?? ''))
    .slice(0, n)
    .map((x: any) => ({
      title: String(x.titulo ?? x.title ?? '').slice(0, 80),
      phrase: String(x.frase ?? x.phrase ?? '').slice(0, 160),
      concept: String(x.conceito ?? x.concept ?? '').slice(0, 400),
      colors: String(x.cores ?? x.colors ?? '').slice(0, 120),
      placement: String(x.posicao ?? x.placement ?? '').slice(0, 80)
    }))
    .filter((x) => x.title || x.concept)
}

export function saveIdea(idea: Omit<Idea, 'id' | 'created'>): Idea {
  const s = loadXm()
  const i: Idea = { ...idea, id: id(), created: Date.now() }
  s.ideas.unshift(i)
  s.ideas = s.ideas.slice(0, 200)
  save(s)
  return i
}

export function removeIdea(ideaId: string): boolean {
  const s = loadXm()
  const before = s.ideas.length
  s.ideas = s.ideas.filter((i) => i.id !== ideaId)
  if (before === s.ideas.length) return false
  save(s)
  return true
}

export async function generateCaption(product: string, tone = 'rua', network = 'instagram'): Promise<string> {
  if (!product.trim()) throw new Error('diga o produto ou o assunto do post')
  const res = await chat(
    [
      {
        role: 'system',
        content: `${BRAND}\nVocê escreve legendas para posts da marca no ${network}. Texto puro, sem Markdown. Entregue: a legenda (2 a 5 linhas curtas, tom ${tone}, com uma chamada para ação no fim, como "chama no direct" ou "link na bio"), uma linha em branco e 8 a 12 hashtags relevantes (misture de nicho, rap nacional, streetwear e da marca, como #xequemate #xmwear). Não invente preço nem promoção que não foi dita.`
      },
      { role: 'user', content: product.trim() }
    ],
    [],
    { model: 'openai/gpt-oss-120b' }
  )
  return String(res.content ?? '').trim()
}

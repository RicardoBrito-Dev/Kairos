// Xeque Mate pelo chat: pedidos, estoque, ideias de estampa e legendas.

import {
  addOrder, adjustStock, brl, describeOrder, describeStock, findOrders, findStock, generateCaption, generateIdeas,
  loadXm, ORDER_STATUS, SIZES, summary, updateOrder, upsertStock, type OrderStatus
} from '../xequemate.ts'
import { emitUi } from '../ui.ts'
import { choice, text, tool } from './tool.ts'

export const xequeMate = tool(
  'xeque_mate',
  'A marca de roupas do usuário, Xeque Mate (XM): pedidos (novo, listar, mudar status ou pagamento), estoque de camisetas por modelo/cor/tamanho (ver, cadastrar, somar ou tirar peças), resumo do mês (faturamento, a receber, estoque baixo), ideias de estampa e legenda para post.',
  {
    acao: choice('O que fazer', ['resumo', 'novo_pedido', 'pedidos', 'atualizar_pedido', 'estoque', 'cadastrar_estoque', 'mexer_estoque', 'ideias', 'legenda']),
    cliente: text('novo_pedido: nome do cliente. atualizar_pedido: cliente ou número (#id) do pedido.'),
    itens: text('novo_pedido: o que pediu ("2 camisetas Rei Caído preta G"). legenda: o produto/assunto do post. ideias: o tema.'),
    valor: text('novo_pedido: valor total (R$)'),
    status: choice('atualizar_pedido: novo status', [...ORDER_STATUS]),
    pago: choice('novo_pedido/atualizar_pedido: já pagou?', ['sim', 'nao']),
    modelo: text('estoque: nome do modelo da camiseta'),
    cor: text('estoque: cor'),
    tamanhos: text('cadastrar_estoque: quantidades, ex. "P 3, M 5, G 5, GG 2". mexer_estoque: tamanho e quanto, ex. "G -2" (vendeu 2) ou "M +10".'),
    preco: text('cadastrar_estoque: preço de venda')
  },
  ['acao'],
  async (a) => {
    try {
      switch (a.acao) {
        case 'resumo': {
          const r = summary()
          return `Xeque Mate este mês: ${r.monthOrders} pedidos, ${brl(r.monthRevenue)} vendidos. A receber: ${brl(r.toReceive)}. Pedidos em aberto: ${r.open}.${r.lowStock.length ? ` Acabando: ${r.lowStock.slice(0, 8).join(', ')}.` : ''}`
        }
        case 'novo_pedido': {
          const o = addOrder(String(a.cliente ?? ''), String(a.itens ?? ''), a.valor, a.pago === 'sim')
          return `Pedido anotado: ${describeOrder(o)}.`
        }
        case 'pedidos': {
          const open = loadXm().orders.filter((o) => !['entregue', 'cancelado'].includes(o.status))
          emitUi({ tab: 'xm' })
          return open.length ? `Pedidos em aberto (${open.length}):\n${open.map((o) => `- ${describeOrder(o)}`).join('\n')}` : 'Nenhum pedido em aberto.'
        }
        case 'atualizar_pedido': {
          const q = String(a.cliente ?? '').replace(/^#/, '')
          const hits = findOrders(q).filter((o) => o.status !== 'cancelado')
          if (!hits.length) return `Nenhum pedido de "${a.cliente}".`
          if (hits.length > 1 && !hits.some((o) => o.id === q)) return `Achei ${hits.length} pedidos, qual deles?\n${hits.map((o) => `- ${describeOrder(o)}`).join('\n')}`
          const o = hits.find((x) => x.id === q) ?? hits[0]
          const up = updateOrder(o.id, { status: a.status ? (a.status as OrderStatus) : undefined, paid: a.pago ? a.pago === 'sim' : undefined })
          return `Atualizado: ${describeOrder(up)}.`
        }
        case 'estoque': {
          const list = loadXm().stock
          const m = String(a.modelo ?? '').trim()
          const shown = m ? list.filter((i) => i.model.toLowerCase().includes(m.toLowerCase())) : list
          return shown.length ? `Estoque:\n${shown.map((i) => `- ${describeStock(i)}`).join('\n')}` : m ? `Nada no estoque com "${m}".` : 'Estoque vazio. Cadastre um modelo (ex.: "cadastra a Rei Caído preta: P 3, M 5, G 5").'
        }
        case 'cadastrar_estoque': {
          const sizes: Record<string, number> = {}
          for (const m of String(a.tamanhos ?? '').toUpperCase().matchAll(/\b(XG|GG|P|M|G)\b\s*[:=]?\s*(\d+)/g)) sizes[m[1]] = Number(m[2])
          const item = upsertStock(String(a.modelo ?? ''), String(a.cor ?? ''), sizes, a.preco)
          return `Estoque salvo: ${describeStock(item)}.`
        }
        case 'mexer_estoque': {
          const item = findStock(String(a.modelo ?? ''), String(a.cor ?? ''))
          if (!item) return `Não achei o modelo "${a.modelo}" no estoque.`
          const m = String(a.tamanhos ?? '').toUpperCase().match(/\b(XG|GG|P|M|G)\b\s*([+-]?\s*\d+)/)
          if (!m) return `Diga o tamanho e quanto (ex.: "G -2"). Tamanhos: ${SIZES.join(', ')}.`
          const up = adjustStock(item.id, m[1], Number(m[2].replace(/\s/g, '')))
          return `Estoque atualizado: ${describeStock(up)}.`
        }
        case 'ideias': {
          const ideas = await generateIdeas(String(a.itens ?? ''), 5)
          if (!ideas.length) return 'Não consegui gerar ideias agora.'
          emitUi({ tab: 'xm', ideas })
          return `Ideias de estampa (já estão na aba Xeque Mate, dá pra salvar as boas com a estrela):\n${ideas.map((i) => `- ${i.title}: ${i.phrase ? `"${i.phrase}" · ` : ''}${i.concept} (${i.colors}; ${i.placement})`).join('\n')}`
        }
        case 'legenda': {
          const text = await generateCaption(String(a.itens ?? ''))
          emitUi({ tab: 'xm', caption: text })
          return text
        }
      }
      return `Ação desconhecida: ${a.acao}`
    } catch (e) {
      return `Não deu: ${(e as Error).message}`
    }
  }
)

